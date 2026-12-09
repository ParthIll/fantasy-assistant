// The conversation engine: text in, text out. Shared by SMS and the web app.
//
// Safety rules:
//  * Every pickup, trade offer or lineup change becomes a pending move with a 4-letter code.
//  * Nothing happens until the owner replies "YES <code>" (or taps Confirm in the app)
//    within 10 minutes.
//  * Yahoo moves are submitted through Yahoo's API after that yes, and only when live
//    moves are turned on (YAHOO_LIVE_MOVES=1); otherwise it's a dry run.
//  * Sleeper and ESPN can't take moves from apps, so a confirmed move is handed off to
//    their app with a link (the owner taps it to finish).
import { randomInt } from "node:crypto";
import { AiError } from "../ai/errors.js";
import { describeTx, PENDING_NOTE, formatAvailable, formatLeague, formatMatchups, formatPlayerSearch, formatStandings, formatTeam } from "../assistant/format.js";
import type { LeagueState } from "../ai/tools.js";
import { resolvePlayers, resolveTeam } from "../ai/tools.js";
import { evaluateTrade, findPlayerByName, findTeam, findTrades } from "../trade/finder.js";
import type { Player, Trade } from "../trade/types.js";
import type { Move, Platform, Player as PlatformPlayer } from "../platform/types.js";
import {
  formatLineupPlan,
  formatRankings,
  formatStartSit,
  formatWaiverRecs,
  formatPlayoffs,
  formatRules,
  playoffOutlook,
  replacement,
  bidAdvice,
  weeklyTodo,
  lineupMove,
  optimizeLineup,
  rankings,
  startSit,
  waiverRecs,
  adviceWeek,
} from "../assistant/advice.js";
import { nameGuess, parse, parseLoose, scoreIntents, type Intent } from "./parser.js";

export const CONFIRM_TTL_MS = 10 * 60 * 1000;

export interface Pending {
  code: string;
  kind: "add_drop" | "trade" | "lineup";
  summary: string;
  handoff: string;
  expires: number;
  /** The exact move, for platforms that take moves through their API (Yahoo). */
  move?: Move;
  platform?: Platform;
}

export interface ConfirmedMove {
  at: string;
  kind: Pending["kind"];
  summary: string;
  /** "submitted" = sent to the platform; "handoff" = the owner finishes it in the platform's app; "dry_run" = live moves off. */
  outcome?: "submitted" | "handoff" | "dry_run" | "failed";
  platform?: Platform;
}

/** The leagues the owner has set up, one active (see platform/league.ts LeagueHub). */
export interface LeagueSwitcher {
  list(): { id: Platform; label: string; active: boolean }[];
  select(id: string): boolean;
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
const QUICK = new Set(["standings", "matchup", "my matchup", "my team", "roster", "waivers", "trending", "trades", "trade ideas", "league", "help", "lineup", "my lineup", "leagues"]);
const ALWAYS_RULES = new Set(["help", "cancel", "confirm", "reset", "refresh", "trade_offer", "add_drop", "leagues"]);

export interface EngineDeps {
  league: () => Promise<LeagueState>;
  refresh?: () => Promise<unknown>;
  leagues?: LeagueSwitcher | null;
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
  "pick up Jaylen Warren drop Zay Jones (bid $12)",
  "offer Tee Higgins for Mark Andrews",
  "lineup / set my lineup / start Pacheco or Warren",
  "WR rankings / waiver recs / leagues / switch to yahoo",
  "I always ask for a YES code before any move.",
].join("\n");

export class Engine {
  pending: Pending | null = null;
  readonly confirmed: ConfirmedMove[] = [];
  /** The last thing I suggested that "do it" would stage (a lineup or a claim). Cleared by any other message. */
  private offer: { what: string; run: () => Promise<string> } | null = null;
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
  proposeTrade(give: string[], get: string[], partner: string | null, note?: string): Promise<string> {
    return this.prepareTrade(give, get, partner, note);
  }

  /** Stage the best lineup for the owner to confirm. Used by the AI's propose tool and the app. */
  proposeLineup(week?: number | null): Promise<string> {
    return this.prepareLineup(week ?? null);
  }

  /** Stage an add/drop with an optional FAAB bid (the app's waiver screen). */
  proposeClaim(add: string[], drop: string[], bid?: number | null): Promise<string> {
    return this.prepareAddDrop(add, drop, bid ?? null);
  }

  /** Confirm the pending move (the app's Confirm button). */
  confirmPending(code: string): Promise<string> {
    return this.confirm(code);
  }

  get aiEnabled() {
    return !!this.deps.ai;
  }

  /** Where the last reply came from. */
  lastSource: ReplySource = "rules";

  async handle(text: string): Promise<string> {
    const offer = this.offer;
    this.offer = null;
    // "do it" stages what I just suggested (still behind a YES code). With AI on and no
    // suggestion of mine, the AI gets it, since it may have suggested something itself.
    if (parse(text).kind === "do_it" && (offer || !this.deps.ai)) {
      if (!offer) return "Do what? Ask me for a lineup check or a waiver pickup first, then say \"do it\".";
      return offer.run().catch((e) => `Something went wrong: ${e instanceof Error ? e.message : String(e)}`);
    }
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
      case "leagues":
        return this.leagues(i.select);
      case "lineup":
        return i.apply ? this.prepareLineup(i.week) : this.lineup(i.week);
      case "start_sit":
        return this.startSit(i.names);
      case "rankings": {
        const s = await this.deps.league();
        if (!s.insights) return "Projections aren't loaded right now, so I can't rank players. Try again in a bit.";
        const w = adviceWeek(s, i.week);
        return formatRankings(i.position, rankings(s, i.position, { week: w, limit: 15 }), w);
      }
      case "waiver_recs": {
        const s = await this.deps.league();
        const recs = await waiverRecs(s, { position: i.position, limit: 5 });
        const top = recs.find((r) => r.upgrade > 0.3);
        if (top) this.offer = { what: "claim", run: () => this.prepareAddDrop([top.player.name], top.drop ? [top.drop.name] : [], top.bid) };
        return formatWaiverRecs(recs) + (top ? `\nSay "do it" to line up the claim for ${top.player.name}.` : "");
      }
      case "playoffs": {
        const s = await this.deps.league();
        const o = playoffOutlook(s);
        return o ? formatPlayoffs(o, !!s.insights) : "I couldn't find your team.";
      }
      case "rules":
        return formatRules(await this.deps.league());
      case "todo": {
        const s = await this.deps.league();
        const t = await weeklyTodo(s);
        if (t.plan?.changes.some((c) => c.to !== "BN")) this.offer = { what: "lineup", run: () => this.prepareLineup(t.plan!.week) };
        return t.text;
      }
      case "replace":
        return replacement(await this.deps.league(), i.name);
      case "bid_advice": {
        const s = await this.deps.league();
        const a = await bidAdvice(s, i.name);
        const r = a.rec;
        if (r && r.upgrade > 0.3) this.offer = { what: "claim", run: () => this.prepareAddDrop([r.player.name], r.drop ? [r.drop.name] : [], r.bid) };
        return a.text;
      }
      case "do_it":
        return "Do what? Ask me for a lineup check or a waiver pickup first, then say \"do it\".";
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
        const l = await s.provider.getLeague();
        return formatLeague(l) + (dl && dl !== 99 ? `\nTrade deadline: week ${dl}${l.currentWeek > dl ? " (passed)" : ""}` : "\nNo trade deadline");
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
        return this.prepareAddDrop(i.add, i.drop, i.bid ?? null);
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
    // Two players named side by side ("Hall or Dike?", "deciding between X and Y")
    // is almost always a start/sit question, whatever the wording around them.
    const pair = await this.namedPair(text);
    if (pair) return this.startSit(pair);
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

  /** Finds two real players compared in a message, or null. Each name has to appear in the text. */
  private async namedPair(text: string): Promise<string[] | null> {
    const t = text.replace(/[?!.]+$/, "").trim();
    const m =
      t.match(/\bbetween\s+(.+?)\s+(?:and|&)\s+(.+)$/i) ??
      t.match(/^(.+?)\s+(?:is\s+)?(?:a\s+)?better\s+(?:start|play|option|pick|choice|flex)\s+than\s+(.+)$/i) ??
      t.match(/^(.+?)\s+(?:or|vs\.?|versus|over)\s+(.+)$/i);
    if (!m) return null;
    const EXTRA = new Set("has have better rather would you play start sit flex need help deciding decide choose pick between than option choice or vs versus over lineup spot slot next one".split(" "));
    const words = (x: string) => nameGuess(x).split(" ").filter((w) => w && !EXTRA.has(w));
    const s = await this.deps.league();
    const find = async (ws: string[], fromEnd: boolean): Promise<string | null> => {
      for (let n = Math.min(3, ws.length); n >= 1; n--) {
        const q = (fromEnd ? ws.slice(-n) : ws.slice(0, n)).join(" ");
        if (q.length < 3) continue;
        const [hit] = await s.provider.findPlayers(q, 1);
        const lastName = hit?.name.replace(/\s+(jr\.?|sr\.?|ii|iii|iv|v)$/i, "").split(" ").at(-1)?.toLowerCase();
        if (hit && lastName && t.toLowerCase().includes(lastName)) return hit.name;
      }
      return null;
    };
    const a = await find(words(m[1]), true);
    const b = a ? await find(words(m[2]), false) : null;
    return a && b && a !== b ? [a, b] : null;
  }

  /** Moves staged or confirmed in this app, plus your processed Sleeper moves. */
  async myMoves(): Promise<string> {
    const s = await this.deps.league();
    const lines: string[] = [];
    if (this.pending && this.now() <= this.pending.expires)
      lines.push(`Waiting for your OK here: ${this.pending.summary} (reply YES ${this.pending.code}).`);
    const recent = this.confirmed.slice(-3);
    if (recent.length)
      lines.push(
        "Confirmed here:",
        ...recent.map((m) => `  ${m.summary}${m.outcome === "submitted" ? " (sent)" : m.outcome === "dry_run" ? " (dry run, not sent)" : m.outcome === "failed" ? " (failed)" : " (finish in the app)"}`),
      );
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
    if (names.length >= 2 && s.insights) return formatStartSit(startSit(s, names));
    if (names.length === 2) {
      const found = names.map((n) => findPlayerByName(s.ctx, n)[0]?.player);
      if (found[0] && found[1] && found[0].id !== found[1].id) {
        const [a, b] = [...found].sort((x, y) => y!.value - x!.value) as Player[];
        const tag = (p: Player) => (p.injury ? `, ${p.injury}` : "");
        return [
          `${a.name} (${a.position}${tag(a)}) is valued higher than ${b.name} (${b.position}${tag(b)}): ${a.value} vs ${b.value}.`,
          "Projections aren't loaded right now, so that's rest-of-season trade value, not this week's matchup.",
        ].join("\n");
      }
    }
    if (s.insights) return this.lineup(null);
    const flag = (p: { injuryStatus: string | null }) => (p.injuryStatus ? ` (${p.injuryStatus})` : "");
    const hurt = s.myTeam.starters.filter((p) => p.injuryStatus);
    return [
      "Projections aren't loaded right now, so I can't call start/sit for sure. Here's your lineup:",
      ...s.myTeam.starters.map((p) => `  ${p.position} ${p.name}${flag(p)}`),
      hurt.length ? `Watch: ${hurt.map((p) => p.name).join(", ")} ${hurt.length > 1 ? "have" : "has"} an injury tag.` : "No injury tags among your starters.",
      "Bench: " + (s.myTeam.bench.map((p) => `${p.name}${flag(p)}`).join(", ") || "none"),
    ].join("\n");
  }

  private async lineup(week: number | null): Promise<string> {
    const s = await this.deps.league();
    const plan = optimizeLineup(s, week);
    if (!plan) return this.startSitNoProjections(s);
    const canSet = !!s.provider.capabilities?.writes;
    if (plan.changes.length) this.offer = { what: "lineup", run: () => this.prepareLineup(plan.week) };
    return formatLineupPlan(plan) + (plan.changes.length ? `\nSay "do it" (or "set my lineup") and I'll ${canSet ? "make those moves" : "line them up for you"} after you confirm.` : "");
  }

  private startSitNoProjections(s: LeagueState): string {
    if (!s.myTeam) return "I couldn't find your team.";
    return "Projections aren't loaded right now, so I can't set your lineup. Your starters: " + s.myTeam.starters.map((p) => p.name).join(", ");
  }

  private async leagues(select: string | null): Promise<string> {
    const hub = this.deps.leagues;
    if (!hub) return "Only one league is set up. Add Yahoo or ESPN in the settings to switch between leagues.";
    if (select) {
      if (!hub.select(select)) return `${select} isn't set up yet. Set up: ${hub.list().map((l) => l.label).join(", ")}.`;
      this.pending = null; // a move staged on the other league must not be confirmed here
      this.deps.ai?.reset();
      const s = await this.deps.league();
      return `Switched to ${s.ctx.settings.name}${s.myTeam ? `, team ${s.myTeam.name}` : ""}.`;
    }
    return "Your leagues:\n" + hub.list().map((l) => `${l.active ? "* " : "  "}${l.label}`).join("\n") + '\nText "switch to yahoo" (or espn, sleeper) to change.';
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

  private async prepareTrade(give: string[], get: string[], partnerName: string | null, note?: string): Promise<string> {
    const res = await this.resolveTrade(give, get, partnerName);
    if (typeof res === "string") return res;
    const s = await this.deps.league();
    const t = evaluateTrade(res.ctx, res.myRosterId, res.partnerId, res.give, res.get);
    const summary = `Offer ${names(res.give)} to ${t.partnerName} for ${names(res.get)}`;
    const move: Move = {
      kind: "trade",
      partnerTeamId: String(res.partnerId),
      partnerName: t.partnerName,
      give: res.give.map(toPlatformPlayer),
      get: res.get.map(toPlatformPlayer),
      ...(note ? { note } : {}),
    };
    const p = platformOf(s);
    const handoff =
      `${PLATFORM_NAME[p]} doesn't let apps send trades, so finish it there: open ${t.partnerName}'s team, tap Trade, ` +
      `and pick ${names(res.give)} for ${names(res.get)}. ${urlOf(s, res.ctx.settings.leagueId)}`;
    return this.stage("trade", summary, handoff, `You ${signed(t.myGain)}, them ${signed(t.theirGain)}.`, move, p);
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

  private async prepareAddDrop(add: string[], drop: string[], bid: number | null = null): Promise<string> {
    const s = await this.deps.league();
    if (!s.myTeam) return "I couldn't find your team in this league.";
    const adds: PlatformPlayer[] = [];
    for (const n of add) {
      const hit = (await s.provider.findPlayers(n, 3))[0];
      if (!hit) return `I couldn't find a player named ${n}.`;
      if (hit.ownedBy) {
        return hit.ownedBy.teamId === s.myTeam.id
          ? `${hit.name} is already on your team.`
          : `${hit.name} is on ${hit.ownedBy.teamName}. Text "offer ... for ${hit.name}" to trade for him.`;
      }
      const { ownedBy: _o, ...player } = hit;
      adds.push(player);
    }
    const myPlayers = [...s.myTeam.starters, ...s.myTeam.bench, ...s.myTeam.reserve, ...s.myTeam.taxi];
    const drops: PlatformPlayer[] = [];
    for (const n of drop) {
      const q = n.toLowerCase();
      const hit = myPlayers.find((p) => p.name.toLowerCase() === q) ?? myPlayers.find((p) => p.name.toLowerCase().includes(q));
      if (!hit) return `${n} isn't on your roster.`;
      drops.push(hit);
    }
    if (!adds.length) return "Who do you want to pick up?";
    const faab = s.myTeam.faabRemaining;
    if (bid != null && faab != null && bid > faab) return `You only have $${faab} of FAAB left.`;
    const summary =
      `Add ${adds.map((p) => p.name).join(", ")}${drops.length ? `, drop ${drops.map((p) => p.name).join(", ")}` : ""}` +
      (bid != null ? ` with a $${bid} bid` : "");
    const p = platformOf(s);
    const league = await s.provider.getLeague();
    const handoff =
      `${PLATFORM_NAME[p]} doesn't let apps make claims, so finish it there: search ${adds[0].name}, ` +
      `tap add${drops.length ? `, then drop ${drops[0].name}` : ""}${bid != null ? `, and bid $${bid}` : ""}. ${urlOf(s, league.id)}`;
    const move: Move = { kind: "add_drop", add: adds, drop: drops, ...(bid != null ? { faabBid: bid } : {}) };
    return this.stage("add_drop", summary, handoff, "", move, p);
  }

  // ---------- lineup ----------

  private async prepareLineup(week: number | null): Promise<string> {
    const s = await this.deps.league();
    const plan = optimizeLineup(s, week);
    if (!plan) return this.startSitNoProjections(s);
    const move = lineupMove(plan);
    if (!move) return formatLineupPlan(plan);
    const ins = plan.changes.filter((c) => c.to !== "BN");
    const summary = `Set week ${plan.week} lineup: start ${ins.map((c) => `${c.player.name} at ${c.to}`).join(", ")}`;
    const p = platformOf(s);
    const handoff = `${PLATFORM_NAME[p]} doesn't let apps set lineups, so make the swaps there. ${urlOf(s, s.ctx.settings.leagueId)}`;
    return this.stage("lineup", summary, handoff, `+${(plan.best - plan.current).toFixed(1)} projected pts.`, move, p);
  }

  // ---------- confirm flow ----------

  private stage(kind: Pending["kind"], summary: string, handoff: string, note = "", move?: Move, platform?: Platform): string {
    const A = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // no I or O, they look like 1 and 0
    const code = Array.from({ length: 4 }, () => A[randomInt(A.length)]).join("");
    this.pending = {
      code,
      kind,
      summary,
      handoff,
      expires: this.now() + CONFIRM_TTL_MS,
      ...(move ? { move } : {}),
      ...(platform ? { platform } : {}),
    };
    return `${summary}.${note ? " " + note : ""}\nReply YES ${code} to confirm, or NO to cancel.`;
  }

  private async confirm(code: string | null): Promise<string> {
    const p = this.pending;
    if (!p) return "There's nothing waiting for a yes.";
    if (this.now() > p.expires) {
      this.pending = null;
      return "That request expired. Send it again if you still want it.";
    }
    if (code?.toUpperCase() !== p.code) return `To confirm, reply YES ${p.code}. The code guards against accidental yeses.`;
    this.pending = null;
    const at = new Date(this.now()).toISOString();
    const s = await this.deps.league();
    // Only send a move to the platform it was staged on.
    const prov = s.provider;
    if (p.move && prov.capabilities?.writes && prov.execute && (!p.platform || p.platform === prov.platform)) {
      try {
        const r = await prov.execute(p.move);
        const dry = !r.ok && /dry run/i.test(r.message);
        this.confirmed.push({ at, kind: p.kind, summary: p.summary, outcome: r.ok ? "submitted" : dry ? "dry_run" : "failed", platform: p.platform });
        return r.ok ? `Done: ${p.summary}. ${r.message}` : `${p.summary}: ${r.message}`;
      } catch (e) {
        this.confirmed.push({ at, kind: p.kind, summary: p.summary, outcome: "failed", platform: p.platform });
        return `${PLATFORM_NAME[p.platform ?? "yahoo"]} didn't take it: ${e instanceof Error ? e.message : e}. Nothing changed.`;
      }
    }
    this.confirmed.push({ at, kind: p.kind, summary: p.summary, outcome: "handoff", platform: p.platform });
    return `Confirmed: ${p.summary}. ${p.handoff}`;
  }
}

const PLATFORM_NAME: Record<Platform, string> = { sleeper: "Sleeper", yahoo: "Yahoo", espn: "ESPN" };
const platformOf = (s: LeagueState): Platform => s.provider.platform ?? "sleeper";
const urlOf = (s: LeagueState, id: string) => (typeof s.provider.leagueUrl === "function" ? s.provider.leagueUrl() : leagueLink(id));
const toPlatformPlayer = (p: Player): PlatformPlayer => ({
  id: p.id,
  name: p.name,
  position: p.position,
  team: p.nflTeam,
  injuryStatus: p.injury,
  age: p.age,
  ...(p.key ? { key: p.key } : {}),
});

const names = (ps: Player[]) => ps.map((p) => `${p.name} (${p.position})`).join(" + ");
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

