// The conversation engine: text in, text out. Shared by SMS and the web app.
//
// Safety rules:
//  * Every waiver pickup or trade becomes a pending move with a 4-letter code.
//  * Nothing happens until the owner replies "YES <code>" within 10 minutes.
//  * Sleeper's public API is read-only, so a confirmed move is handed off to the
//    Sleeper app with a link (the owner taps it to finish). Nothing is auto-submitted.
import { randomInt } from "node:crypto";
import { formatAvailable, formatLeague, formatMatchups, formatPlayerSearch, formatStandings, formatTeam } from "../assistant/format.js";
import type { LeagueState } from "../ai/tools.js";
import { resolvePlayers, resolveTeam } from "../ai/tools.js";
import { evaluateTrade, findPlayerByName, findTeam, findTrades } from "../trade/finder.js";
import type { Player, Trade } from "../trade/types.js";
import { parse, type Intent } from "./parser.js";

export const CONFIRM_TTL_MS = 10 * 60 * 1000;

export interface Pending {
  code: string;
  kind: "add_drop" | "trade";
  summary: string;
  handoff: string;
  expires: number;
}

export interface ConfirmedMove {
  at: string;
  kind: Pending["kind"];
  summary: string;
}

export interface AiChat {
  ask(text: string): Promise<string>;
  reset(): void;
}

export interface EngineDeps {
  league: () => Promise<LeagueState>;
  refresh?: () => Promise<unknown>;
  ai?: AiChat | null;
  now?: () => number;
}

export const HELP = [
  "Text me things like:",
  "standings / matchup / roster / roster Mike",
  "waivers WR / trending / player Bijan",
  "trades / trades for WR / trades with Mike",
  "should I trade Chase for Bijan",
  "pick up Jaylen Warren drop Zay Jones",
  "offer Tee Higgins for Mark Andrews",
  "I always ask for a YES code before any move.",
].join("\n");

export class Engine {
  pending: Pending | null = null;
  readonly confirmed: ConfirmedMove[] = [];
  private now: () => number;

  constructor(private deps: EngineDeps) {
    this.now = deps.now ?? Date.now;
  }

  get aiEnabled() {
    return !!this.deps.ai;
  }

  async handle(text: string): Promise<string> {
    const intent = parse(text);
    try {
      return await this.dispatch(intent);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return `Something went wrong: ${msg}`;
    }
  }

  private async dispatch(i: Intent): Promise<string> {
    switch (i.kind) {
      case "help":
        return HELP + (this.aiEnabled ? "\nOr just ask me anything." : "");
      case "cancel": {
        const had = this.pending;
        this.pending = null;
        return had ? `Cancelled: ${had.summary}.` : "Nothing to cancel.";
      }
      case "confirm":
        return this.confirm(i.code);
      case "reset":
        this.deps.ai?.reset();
        return "Fresh start.";
      case "refresh":
        await this.deps.refresh?.();
        return "Reloaded your league.";
      case "standings":
        return formatStandings(await (await this.deps.league()).provider.getStandings());
      case "league":
        return formatLeague(await (await this.deps.league()).provider.getLeague());
      case "trending":
        return "Trending pickups:\n" + formatAvailable(await (await this.deps.league()).provider.getTrendingAvailable(8));
      case "available": {
        const s = await this.deps.league();
        const ps = await s.provider.getAvailablePlayers({ position: i.position ?? undefined, limit: 10 });
        return `Best available${i.position ? ` ${i.position}` : ""}:\n${formatAvailable(ps)}`;
      }
      case "player":
        return formatPlayerSearch(await (await this.deps.league()).provider.findPlayers(i.name));
      case "roster": {
        const s = await this.deps.league();
        const t = i.team === "me" ? s.myTeam : await s.provider.findTeam(i.team);
        if (!t) {
          // Not a team name: maybe it's a player.
          const ps = await s.provider.findPlayers(i.team);
          return ps.length ? formatPlayerSearch(ps) : `No team matched "${i.team}".`;
        }
        return formatTeam(t);
      }
      case "matchups": {
        const s = await this.deps.league();
        const ms = await s.provider.getMatchups(i.week ?? undefined);
        if (i.mine && s.myTeam) {
          const mine = ms.find((m) => m.home.teamId === s.myTeam!.id || m.away?.teamId === s.myTeam!.id);
          if (mine) return formatMatchups([mine], true);
        }
        return formatMatchups(ms);
      }
      case "trade_ideas":
        return this.tradeIdeas(i);
      case "evaluate":
        return this.evaluate(i.give, i.get, i.partner);
      case "trade_offer":
        return this.prepareTrade(i.give, i.get, i.partner);
      case "add_drop":
        return this.prepareAddDrop(i.add, i.drop);
      case "unknown":
        if (this.deps.ai) {
          await this.deps.league(); // make sure tools have fresh data
          return (await this.deps.ai.ask(i.text)) || "I don't have an answer for that.";
        }
        return 'Sorry, I didn\'t get that. Text "help" for what I can do.';
    }
  }

  // ---------- trades ----------

  private async tradeIdeas(i: Extract<Intent, { kind: "trade_ideas" }>): Promise<string> {
    const { ctx, myRosterId } = await this.deps.league();
    const partner = i.partner ? resolveTeam(ctx, i.partner) : undefined;
    if (i.partner && !partner) return `No team matched "${i.partner}".`;
    const target = i.target ? resolvePlayers(ctx, [i.target]) : null;
    if (target?.missing.length) return `I couldn't find ${i.target} on any roster.`;
    const trades = findTrades(ctx, myRosterId, {
      partnerRosterIds: partner ? [partner.rosterId] : undefined,
      wantPositions: i.position && ["QB", "RB", "WR", "TE"].includes(i.position) ? [i.position] : undefined,
      mustGet: target?.ok.map((p) => p.id),
      perPartnerLimit: partner ? 3 : 1, // spread ideas across teams
      limit: 3,
    });
    if (!trades.length) return "I didn't find any trades that help both sides. Try a different position or partner.";
    return trades.map((t, n) => `${n + 1}. ${tradeLine(t)}`).join("\n") + '\nText "offer ... for ..." to send one.';
  }

  private async evaluate(give: string[], get: string[], partnerName: string | null): Promise<string> {
    const res = await this.resolveTrade(give, get, partnerName);
    if (typeof res === "string") return res;
    const t = evaluateTrade(res.ctx, res.myRosterId, res.partnerId, res.give, res.get);
    const verdict =
      t.myGain > 150 && t.fairness >= 0.8
        ? "Good for you, and fair enough that they might say yes."
        : t.myGain > 150
          ? "Good for you, but lopsided by market value, so they'll likely say no."
          : t.myGain < -150
            ? "I'd pass: it makes your lineup weaker."
            : "Roughly a wash for your lineup.";
    return `${tradeLine(t)}\n${verdict}`;
  }

  private async prepareTrade(give: string[], get: string[], partnerName: string | null): Promise<string> {
    const res = await this.resolveTrade(give, get, partnerName);
    if (typeof res === "string") return res;
    const t = evaluateTrade(res.ctx, res.myRosterId, res.partnerId, res.give, res.get);
    const summary = `Offer ${names(res.give)} to ${t.partnerName} for ${names(res.get)}`;
    const handoff =
      `Sleeper doesn't let apps send trades, so finish it in the app: ${leagueLink(res.ctx.settings.leagueId)} ` +
      `(open ${t.partnerName}'s team, tap Trade, pick ${names(res.give)} for ${names(res.get)}).`;
    return this.stage("trade", summary, handoff, `You ${signed(t.myGain)}, them ${signed(t.theirGain)}.`);
  }

  private async resolveTrade(give: string[], get: string[], partnerName: string | null) {
    const { ctx, myRosterId } = await this.deps.league();
    if (!give.length || !get.length) return "Tell me both sides, like: offer Chase for Bijan.";
    const me = findTeam(ctx, myRosterId);
    const g = resolvePlayers(ctx, give, me);
    if (g.missing.length) return `${g.missing.join(", ")} ${g.missing.length > 1 ? "aren't" : "isn't"} on your roster.`;
    let partner = partnerName ? resolveTeam(ctx, partnerName) : undefined;
    if (partnerName && !partner) return `No team matched "${partnerName}".`;
    const getPlayers: Player[] = [];
    const owners = new Set<number>();
    for (const n of get) {
      const hits = findPlayerByName(ctx, n).filter((h) => h.team.rosterId !== myRosterId && (!partner || h.team.rosterId === partner.rosterId));
      if (!hits.length) return `I couldn't find ${n} on ${partner ? partner.name + "'s roster" : "another team"}. If he's a free agent, text "pick up ${n}".`;
      getPlayers.push(hits[0].player);
      owners.add(hits[0].team.rosterId);
    }
    if (owners.size > 1) return "Those players are on different teams. One trade per team for now.";
    const partnerId = [...owners][0];
    partner ??= findTeam(ctx, partnerId);
    return { ctx, myRosterId, partnerId, give: g.ok, get: getPlayers };
  }

  // ---------- waivers ----------

  private async prepareAddDrop(add: string[], drop: string[]): Promise<string> {
    const s = await this.deps.league();
    if (!s.myTeam) return "I couldn't find your team in this league.";
    const adds = [];
    for (const n of add) {
      const hit = (await s.provider.findPlayers(n, 3))[0];
      if (!hit) return `I couldn't find a player named ${n}.`;
      if (hit.ownedBy) {
        return hit.ownedBy.teamId === s.myTeam.id
          ? `${hit.name} is already on your team.`
          : `${hit.name} is on ${hit.ownedBy.teamName}. Text "offer ... for ${hit.name}" to trade for him.`;
      }
      adds.push(hit);
    }
    const myPlayers = [...s.myTeam.starters, ...s.myTeam.bench, ...s.myTeam.reserve, ...s.myTeam.taxi];
    const drops = [];
    for (const n of drop) {
      const q = n.toLowerCase();
      const hit = myPlayers.find((p) => p.name.toLowerCase() === q) ?? myPlayers.find((p) => p.name.toLowerCase().includes(q));
      if (!hit) return `${n} isn't on your roster.`;
      drops.push(hit);
    }
    if (!adds.length) return "Who do you want to pick up?";
    const summary = `Add ${adds.map((p) => p.name).join(", ")}${drops.length ? `, drop ${drops.map((p) => p.name).join(", ")}` : ""}`;
    const league = await s.provider.getLeague();
    const handoff =
      `Sleeper doesn't let apps make claims, so finish it in the app: ${leagueLink(league.id)} ` +
      `(Players tab, search ${adds[0].name}, tap +${drops.length ? `, then drop ${drops[0].name}` : ""}).`;
    return this.stage("add_drop", summary, handoff);
  }

  // ---------- confirm flow ----------

  private stage(kind: Pending["kind"], summary: string, handoff: string, note = ""): string {
    const A = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // no I or O, they look like 1 and 0
    const code = Array.from({ length: 4 }, () => A[randomInt(A.length)]).join("");
    this.pending = { code, kind, summary, handoff, expires: this.now() + CONFIRM_TTL_MS };
    return `${summary}.${note ? " " + note : ""}\nReply YES ${code} to confirm, or NO to cancel.`;
  }

  private confirm(code: string | null): string {
    const p = this.pending;
    if (!p) return "There's nothing waiting for a yes.";
    if (this.now() > p.expires) {
      this.pending = null;
      return "That request expired. Send it again if you still want it.";
    }
    if (code !== p.code) return `To confirm, reply YES ${p.code}. The code guards against accidental yeses.`;
    this.pending = null;
    this.confirmed.push({ at: new Date(this.now()).toISOString(), kind: p.kind, summary: p.summary });
    return `Confirmed: ${p.summary}. ${p.handoff}`;
  }
}

const names = (ps: Player[]) => ps.map((p) => p.name).join(" + ");
const signed = (n: number) => `${n >= 0 ? "+" : ""}${Math.round(n)}`;
const leagueLink = (id: string) => `https://sleeper.com/leagues/${id}`;

function tradeLine(t: Trade): string {
  return `With ${t.partnerName}: give ${names(t.give)}, get ${names(t.get)}. You ${signed(t.myGain)}, them ${signed(t.theirGain)}, ${Math.round(t.fairness * 100)}% fair.`;
}
