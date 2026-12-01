// The conversation engine: text in, text out. Shared by SMS and the web app.
//
// Safety rules:
//  * Every waiver pickup or trade becomes a pending move with a 4-letter code.
//  * Nothing happens until the owner replies "YES <code>" within 10 minutes.
//  * Sleeper's public API is read-only, so a confirmed move is handed off to the
//    Sleeper app with a link (the owner taps it to finish). Nothing is auto-submitted.
import { randomInt } from "node:crypto";
import { AiError } from "../ai/errors.js";
import { describeTx, PENDING_NOTE, formatAvailable, formatLeague, formatMatchups, formatPlayerSearch, formatStandings, formatTeam } from "../assistant/format.js";
import type { LeagueState } from "../ai/tools.js";
import { resolvePlayers, resolveTeam } from "../ai/tools.js";
import { evaluateTrade, findPlayerByName, findTeam, findTrades } from "../trade/finder.js";
import type { Player, Trade } from "../trade/types.js";
import { nameGuess, parse, parseLoose, scoreIntents, type Intent } from "./parser.js";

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
  /** Adds an exchange the rules answered, so follow-up questions have context. */
  remember?(user: string, reply: string): void;
}

/** Where the last reply came from: the AI, the built-in rules, or rules because the AI failed. */
export type ReplySource = "ai" | "rules" | "fallback";

/** Exact taps and commands the rules answer instantly even when the AI is on. */
const QUICK = new Set(["standings", "matchup", "my matchup", "my team", "roster", "waivers", "trending", "trades", "trade ideas", "league", "help"]);
const ALWAYS_RULES = new Set(["help", "cancel", "confirm", "reset", "refresh", "trade_offer", "add_drop"]);

export interface EngineDeps {
  league: () => Promise<LeagueState>;
  refresh?: () => Promise<unknown>;
  ai?: AiChat | null;
  /** Give up on the AI after this long and answer with the rules instead. */
  aiTimeoutMs?: number;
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

  /** League and team names for the app header. */
  /** Which projection/matchup data sources loaded (for the public /health/data check; no league details). */
  async dataStatus(): Promise<Record<string, unknown>> {
    const s = await this.deps.league().catch(() => null);
    if (!s) return { league: false };
    const ins = s.insights;
    if (!ins) return { league: true, insights: false };
    return {
      league: true,
      insights: true,
      sources: ins.sources,
      warnings: ins.warnings,
      week: ins.currentWeek,
      weeks: ins.remainingWeeks,
      playoffWeeks: ins.playoffWeeks,
    };
  }

  async whoami(): Promise<{ league: string; team: string | null }> {
    const s = await this.deps.league();
    return { league: s.ctx.settings.name, team: s.myTeam?.name ?? null };
  }

  /** Plug in (or swap) the AI chat after the engine exists, since AI tools call back into the engine. */
  setAi(ai: AiChat | null) {
    this.deps.ai = ai;
  }

  /** Stage a pickup for the owner to confirm. Used by the AI's propose tool. */
  proposeAddDrop(add: string[], drop: string[]): Promise<string> {
    return this.prepareAddDrop(add, drop);
  }

  /** Stage a trade offer for the owner to confirm. Used by the AI's propose tool. */
  proposeTrade(give: string[], get: string[], partner: string | null): Promise<string> {
    return this.prepareTrade(give, get, partner);
  }

  get aiEnabled() {
    return !!this.deps.ai;
  }

  /** Where the last reply came from. */
  lastSource: ReplySource = "rules";

  async handle(text: string): Promise<string> {
    let intent = parse(text);
    // With AI on, anything typed in plain words goes to the AI so it can use context and explain.
    const quick = QUICK.has(text.trim().toLowerCase().replace(/[?.!]+$/, ""));
    if (this.deps.ai && !quick && !ALWAYS_RULES.has(intent.kind)) intent = { kind: "unknown", text };
    this.lastSource = "rules";
    try {
      const reply = await this.dispatch(intent);
      if ((this.lastSource as ReplySource) !== "ai" && this.deps.ai && intent.kind !== "reset") this.deps.ai.remember?.(text, reply);
      return reply;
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
      case "league": {
        const s = await this.deps.league();
        const dl = s.ctx.settings.tradeDeadlineWeek;
        return formatLeague(await s.provider.getLeague()) + (dl && dl !== 99 ? `\nTrade deadline: week ${dl}` : "\nNo trade deadline");
      }
      case "trending":
        return "Trending pickups:\n" + formatAvailable(await (await this.deps.league()).provider.getTrendingAvailable(8));
      case "available": {
        const s = await this.deps.league();
        const raw = await s.provider.getAvailablePlayers({ position: i.position ?? undefined, limit: 15 });
        // Players ruled out this week go last.
        const out = (p: { injuryStatus: string | null }) => /^(out|doubtful)$/i.test(p.injuryStatus ?? "");
        const ps = [...raw.filter((p) => !out(p)), ...raw.filter(out)].slice(0, 10);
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
          // Questions the rules answer exactly don't need the AI.
          const exact = parseLoose(i.text);
          if (exact?.kind === "my_moves") return this.myMoves();
          if (exact?.kind === "league_moves") return this.leagueMoves();
          await this.deps.league(); // make sure tools have fresh data
          try {
            const ms = this.deps.aiTimeoutMs ?? 45_000;
            let timer: NodeJS.Timeout | undefined;
            const tooSlow = new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new AiError("the AI took too long", 504)), ms);
              timer.unref?.();
            });
            try {
              const reply = (await Promise.race([this.deps.ai.ask(i.text), tooSlow])) || "I don't have an answer for that.";
              this.lastSource = "ai";
              return reply;
            } finally {
              clearTimeout(timer);
            }
          } catch (e) {
            // AI down or out of free quota: fall back to the built-in rules.
            const why = e instanceof AiError ? e.message : "the AI didn't respond";
            console.error("AI chat failed:", e instanceof AiError ? `${e.status} ${e.detail.slice(0, 200)}` : e);
            this.lastSource = "fallback";
            const strict = parse(i.text);
            const basic = strict.kind === "unknown" ? await this.answerLoosely(i.text) : await this.dispatch(strict);
            return `(AI is unavailable: ${why}. Here's my best answer without it.)\n` + basic;
          }
        }
        return this.answerLoosely(i.text);
    }
  }

  // ---------- everyday wording without AI ----------

  private async answerLoosely(text: string): Promise<string> {
    const loose = parseLoose(text);
    if (loose?.kind === "start_sit") return this.startSit(loose.names);
    if (loose?.kind === "injuries") return this.injuries();
    if (loose?.kind === "my_moves") return this.myMoves();
    if (loose?.kind === "league_moves") return this.leagueMoves();
    if (loose) return this.dispatch(loose as Intent);

    // Maybe they just named a team or a player: "Mike?", "how's Bijan doing".
    const guess = nameGuess(text);
    if (guess.length >= 3) {
      const s = await this.deps.league();
      const team = await s.provider.findTeam(guess);
      const exactTeam = team && [team.name, team.ownerName].some((n) => n.toLowerCase() === guess);
      if (team && exactTeam) return formatTeam(team);
      const players = await s.provider.findPlayers(guess, 3);
      if (players.length) return formatPlayerSearch(players);
      if (team) return formatTeam(team);
    }
    const close = scoreIntents(text).slice(0, 2).map((x) => LABELS[x.kind]).filter(Boolean);
    if (close.length)
      return `I'm not sure what you're asking. Did you mean ${close.join(" or ")}? Try asking it that way, or text "help".`;
    return [
      "I'm not sure what you mean. I understand things like:",
      "\"standings\", \"my matchup\", \"waivers RB\", \"trades for WR\",",
      "\"should I trade X for Y\", \"pick up X drop Y\", or a player's name.",
      ...(this.aiEnabled ? [] : ["Add a free Groq or Gemini key to chat about anything."]),
    ].join("\n");
  }

  /** Moves staged or confirmed in this app, plus your processed Sleeper moves. */
  async myMoves(): Promise<string> {
    const s = await this.deps.league();
    const lines: string[] = [];
    if (this.pending && this.now() <= this.pending.expires)
      lines.push(`Waiting for your OK here: ${this.pending.summary} (reply YES ${this.pending.code}).`);
    const recent = this.confirmed.slice(-3);
    if (recent.length) lines.push("Confirmed here, to finish in Sleeper:", ...recent.map((m) => `  ${m.summary}`));
    lines.push(PENDING_NOTE);
    if (s.myTeam) {
      const week = (await s.provider.getLeague()).currentWeek;
      const mine = (await s.provider.getTransactions([week, week - 1]))
        .filter((t) => t.teams.some((x) => x.teamId === s.myTeam!.id))
        .slice(0, 6);
      lines.push(mine.length ? "Your recent processed moves:" : "No processed moves for you in the last two weeks.");
      for (const t of mine) lines.push("  " + describeTx(t, s.myTeam.id));
    }
    return lines.join("\n");
  }

  async leagueMoves(): Promise<string> {
    const s = await this.deps.league();
    const week = (await s.provider.getLeague()).currentWeek;
    const txs = (await s.provider.getTransactions([week, week - 1])).filter((t) => t.status === "complete").slice(0, 10);
    if (!txs.length) return "No league moves in the last two weeks.";
    return "Recent league moves:\n" + txs.map((t) => "  " + describeTx(t)).join("\n");
  }

  private async startSit(names: string[] = []): Promise<string> {
    const s = await this.deps.league();
    if (!s.myTeam) return "I couldn't find your team.";
    if (names.length === 2) {
      const found = names.map((n) => findPlayerByName(s.ctx, n)[0]?.player);
      if (found[0] && found[1] && found[0].id !== found[1].id) {
        const [a, b] = [...found].sort((x, y) => y!.value - x!.value) as Player[];
        const tag = (p: Player) => (p.injury ? `, ${p.injury}` : "");
        return [
          `${a.name} (${a.position}${tag(a)}) is valued higher than ${b.name} (${b.position}${tag(b)}): ${a.value} vs ${b.value}.`,
          "That's rest-of-season trade value, not this week's projection, so check matchups and injury news too.",
        ].join("\n");
      }
    }
    const flag = (p: { injuryStatus: string | null }) => (p.injuryStatus ? ` (${p.injuryStatus})` : "");
    const hurt = s.myTeam.starters.filter((p) => p.injuryStatus);
    return [
      "I don't have weekly projections, so I can't call start/sit for sure. Here's your lineup:",
      ...s.myTeam.starters.map((p) => `  ${p.position} ${p.name}${flag(p)}`),
      hurt.length ? `Watch: ${hurt.map((p) => p.name).join(", ")} ${hurt.length > 1 ? "have" : "has"} an injury tag.` : "No injury tags among your starters.",
      "Bench: " + (s.myTeam.bench.map((p) => `${p.name}${flag(p)}`).join(", ") || "none"),
    ].join("\n");
  }

  private async injuries(): Promise<string> {
    const s = await this.deps.league();
    if (!s.myTeam) return "I couldn't find your team.";
    const all = [...s.myTeam.starters, ...s.myTeam.bench, ...s.myTeam.reserve];
    const hurt = all.filter((p) => p.injuryStatus);
    if (!hurt.length) return "Nobody on your roster has an injury tag right now.";
    return "Injury tags on your roster:\n" + hurt.map((p) => `  ${p.name} (${p.position}): ${p.injuryStatus}`).join("\n");
  }

  // ---------- trades ----------

  private async tradeIdeas(i: Extract<Intent, { kind: "trade_ideas" }>): Promise<string> {
    const { ctx, myRosterId, insights } = await this.deps.league();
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
      insights,
    });
    if (!trades.length) return "I didn't find any trades that help both sides. Try a different position or partner.";
    return trades.map((t, n) => `${n + 1}. ${tradeLine(t)}`).join("\n") + '\nText "offer ... for ..." to send one.';
  }

  private async evaluate(give: string[], get: string[], partnerName: string | null): Promise<string> {
    const res = await this.resolveTrade(give, get, partnerName);
    if (typeof res === "string") return res;
    const t = evaluateTrade(res.ctx, res.myRosterId, res.partnerId, res.give, res.get, res.insights);
    if (t.outlook) {
      const pts = t.outlook.me.perWeek;
      const verdict =
        pts >= 1 && t.fairness >= 0.8
          ? "Good for you, and fair enough that they might say yes."
          : pts >= 1
            ? "Good for your lineup, but lopsided by market value, so they'll likely say no."
            : pts <= -1
              ? "I'd pass: it makes your projected lineup weaker."
              : "Roughly a wash for your projected lineup.";
      return `${tradeLine(t)}\n${verdict}`;
    }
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
      `Sleeper doesn't let apps send trades, so finish it in Sleeper: open ${t.partnerName}'s team, tap Trade, ` +
      `and pick ${names(res.give)} for ${names(res.get)}. ${leagueLink(res.ctx.settings.leagueId)}`;
    return this.stage("trade", summary, handoff, `You ${signed(t.myGain)}, them ${signed(t.theirGain)}.`);
  }

  private async resolveTrade(give: string[], get: string[], partnerName: string | null) {
    const { ctx, myRosterId, insights } = await this.deps.league();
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
    return { ctx, myRosterId, partnerId, give: g.ok, get: getPlayers, insights };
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
      `Sleeper doesn't let apps make claims, so finish it in Sleeper: Players tab, search ${adds[0].name}, ` +
      `tap +${drops.length ? `, then drop ${drops[0].name}` : ""}. ${leagueLink(league.id)}`;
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
  const base = `With ${t.partnerName}: give ${names(t.give)}, get ${names(t.get)}.`;
  if (t.outlook) {
    const pts = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(1)}`;
    const po = t.outlook.me.playoffs ? `, ${pts(t.outlook.me.playoffs)} in playoff weeks` : "";
    return `${base} Your lineup ${pts(t.outlook.me.perWeek)} pts/wk projected${po}; theirs ${pts(t.outlook.them.perWeek)}. ${Math.round(t.fairness * 100)}% fair by value.`;
  }
  return `${base} You ${signed(t.myGain)}, them ${signed(t.theirGain)}, ${Math.round(t.fairness * 100)}% fair.`;
}

const LABELS: Record<string, string> = {
  my_moves: "your recent moves",
  league_moves: "the league's recent moves",
  start_sit: "start/sit help",
  injuries: "your injuries",
  available: "the best free agents",
  trade_ideas: "trade ideas",
  standings: "the standings",
  matchups: "your matchup",
  roster: "your roster",
  trending: "trending pickups",
  league: "league settings",
};

