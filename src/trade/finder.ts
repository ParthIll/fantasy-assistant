import type { Insights } from "../insights/model.js";
import { TradeLens } from "../insights/trade.js";
import { teamStrength, sum } from "./lineup.js";
import type { LeagueContext, Player, Team, Trade } from "./types.js";

export interface FindOptions {
  partnerRosterIds?: number[]; // limit to these teams
  maxPerSide?: 1 | 2 | 3; // players per side (default 2)
  poolSize?: number; // top-N players per team considered (default 12)
  minFairness?: number; // 0..1 market fairness floor (default 0.8)
  mustGet?: string[]; // player ids I want back (any of them)
  mustGive?: string[]; // player ids I'm willing to move (only these)
  untouchable?: string[]; // player ids I won't trade
  wantPositions?: string[]; // only trades where I receive one of these positions
  minGain?: number; // noise floor for both sides' gain (default 150 value points)
  limit?: number; // results to return (default 10)
  perPartnerLimit?: number; // default 3 when searching all partners
  /** Projections, matchups, byes and injuries. When given, trades are ranked on projected
   *  lineup points blended with market value instead of market value alone. */
  insights?: Insights | null;
}

// GUESS: consolidation premium. Package value is a p-norm of player values, so one
// 8,000 player beats two 4,000 players (two 4,000s ≈ one 6,350). p is tunable.
export const CONSOLIDATION_P = 1.5;

export function packageValue(players: Player[]): number {
  if (players.length === 0) return 0;
  return Math.pow(sum(players.map((p) => Math.pow(Math.max(p.value, 0), CONSOLIDATION_P))), 1 / CONSOLIDATION_P);
}

export function fairness(give: Player[], get: Player[]): number {
  const a = packageValue(give);
  const b = packageValue(get);
  if (a === 0 && b === 0) return 1;
  return Math.min(a, b) / Math.max(a, b);
}

const TRADEABLE = new Set(["QB", "RB", "WR", "TE"]);

function pool(team: Team, size: number, restrictTo?: Set<string>, exclude?: Set<string>): Player[] {
  return team.players
    .filter((p) => TRADEABLE.has(p.position) && p.value > 0)
    .filter((p) => !restrictTo || restrictTo.has(p.id))
    .filter((p) => !exclude?.has(p.id))
    .sort((a, b) => b.value - a.value)
    .slice(0, size);
}

function combos<T>(xs: T[], maxK: number): T[][] {
  const out: T[][] = [];
  const rec = (start: number, cur: T[]) => {
    if (cur.length) out.push([...cur]);
    if (cur.length === maxK) return;
    for (let i = start; i < xs.length; i++) {
      cur.push(xs[i]);
      rec(i + 1, cur);
      cur.pop();
    }
  };
  rec(0, []);
  return out;
}

function swap(players: Player[], out: Player[], inc: Player[]): Player[] {
  const outIds = new Set(out.map((p) => p.id));
  return [...players.filter((p) => !outIds.has(p.id)), ...inc];
}

/** Score one specific trade between two teams. */
export function evaluateTrade(
  ctx: LeagueContext,
  myRosterId: number,
  partnerRosterId: number,
  give: Player[],
  get: Player[],
  lens?: TradeLens | Insights | null,
): Trade {
  const me = findTeam(ctx, myRosterId);
  const them = findTeam(ctx, partnerRosterId);
  const myBefore = teamStrength(me, ctx.settings);
  const theirBefore = teamStrength(them, ctx.settings);
  const myAfter = teamStrength({ rosterId: me.rosterId, players: swap(me.players, give, get) }, ctx.settings);
  const theirAfter = teamStrength({ rosterId: them.rosterId, players: swap(them.players, get, give) }, ctx.settings);

  const myGain = myAfter.total - myBefore.total;
  const theirGain = theirAfter.total - theirBefore.total;
  const fair = fairness(give, get);

  const reasons: string[] = [];
  for (const [label, before, after] of [
    ["You", myBefore, myAfter],
    [them.name, theirBefore, theirAfter],
  ] as const) {
    const was = new Set(before.starters.map((p) => p.id));
    const now = new Set(after.starters.map((p) => p.id));
    const inn = after.starters.filter((p) => !was.has(p.id)).map((p) => `${p.name} (${p.position})`);
    const out = before.starters.filter((p) => !now.has(p.id)).map((p) => `${p.name} (${p.position})`);
    const gain = Math.round(after.total - before.total);
    const lineup = inn.length || out.length ? `start ${inn.join(", ") || "nobody new"} instead of ${out.join(", ") || "nobody"}` : "same starters";
    reasons.push(`${label}: ${lineup}; team value ${gain >= 0 ? "+" : ""}${gain}`);
  }
  if (get.length < give.length) reasons.push("You consolidate depth into fewer, better players");
  if (get.length > give.length) reasons.push("You turn one player into more depth");

  const l = lens instanceof TradeLens ? lens : lens ? new TradeLens(ctx, lens) : null;
  const outlook = l ? l.outlook(me, them, give, get, myGain, theirGain) : undefined;
  // With projections: each side's edge blends value gain and projected points.
  const mine = outlook ? outlook.me.edge : myGain;
  const theirs = outlook ? outlook.them.edge : theirGain;

  return {
    myRosterId,
    partnerRosterId,
    partnerName: them.name,
    give,
    get,
    myGain,
    theirGain,
    giveValue: sum(give.map((p) => p.value)),
    getValue: sum(get.map((p) => p.value)),
    fairness: fair,
    // Favor trades that help me, but only ones the other side also benefits from.
    score: mine + 0.75 * Math.min(theirs, mine) + 1000 * (fair - 1),
    reasons,
    ...(outlook ? { outlook } : {}),
  };
}

/** Search for trades that improve both lineups and are close to fair by market value. */
export function findTrades(ctx: LeagueContext, myRosterId: number, opts: FindOptions = {}): Trade[] {
  const maxK = opts.maxPerSide ?? 2;
  const size = opts.poolSize ?? (maxK >= 3 ? 9 : 12);
  const minFair = opts.minFairness ?? 0.8;
  const limit = opts.limit ?? 10;
  const minGain = opts.minGain ?? 150;
  const me = findTeam(ctx, myRosterId);
  const untouchable = new Set(opts.untouchable ?? []);
  const mustGet = opts.mustGet?.length ? new Set(opts.mustGet) : undefined;
  const mustGive = opts.mustGive?.length ? new Set(opts.mustGive) : undefined;
  const wantPos = opts.wantPositions?.length ? new Set(opts.wantPositions) : undefined;

  const partners = ctx.teams.filter(
    (t) =>
      t.rosterId !== myRosterId &&
      (!opts.partnerRosterIds?.length || opts.partnerRosterIds.includes(t.rosterId)) &&
      (!mustGet || t.players.some((p) => mustGet.has(p.id))),
  );

  const lens = opts.insights && opts.insights.remainingWeeks.length ? new TradeLens(ctx, opts.insights) : null;
  const myBefore = teamStrength(me, ctx.settings).total;
  const myGives = combos(pool(me, size, mustGive, untouchable), maxK);
  const results: Trade[] = [];

  for (const them of partners) {
    const theirBefore = teamStrength(them, ctx.settings).total;
    // Always include must-get players in the pool even if outside the top N.
    let theirPool = pool(them, size);
    if (mustGet) {
      const extra = them.players.filter((p) => mustGet.has(p.id) && !theirPool.includes(p));
      theirPool = [...extra, ...theirPool].slice(0, Math.max(size, extra.length));
    }
    let myGets = combos(theirPool, maxK);
    if (mustGet) myGets = myGets.filter((g) => g.some((p) => mustGet.has(p.id)));
    if (wantPos) myGets = myGets.filter((g) => g.some((p) => wantPos.has(p.position)));

    for (const get of myGets) {
      for (const give of myGives) {
        if (Math.abs(give.length - get.length) > 1) continue;
        const fair = fairness(give, get);
        if (fair < minFair) continue;
        const myGain =
          teamStrength({ rosterId: me.rosterId, players: swap(me.players, give, get) }, ctx.settings).total - myBefore;
        if (!lens && myGain < minGain) continue;
        const theirGain =
          teamStrength({ rosterId: them.rosterId, players: swap(them.players, get, give) }, ctx.settings).total -
          theirBefore;
        if (!lens && theirGain < minGain) continue;
        if (lens) {
          // Cheap pre-check on my side first, then the partner's.
          const mine = lens.side(me, give, get, myGain).pts;
          if (mine.edge < minGain) continue;
          // In redraft a trade has to make the user's lineup better, not just win on value.
          if (!ctx.settings.dynasty && mine.perWeek < 0.5) continue;
          const theirs = lens.side(them, get, give, theirGain).pts;
          if (theirs.edge < minGain / 2) continue;
          // In redraft, don't pitch deals that clearly make their lineup worse: they won't bite.
          if (!ctx.settings.dynasty && theirs.perWeek < -1) continue;
        }
        results.push(evaluateTrade(ctx, myRosterId, them.rosterId, give, get, lens));
      }
    }
  }

  return diversify(results.sort((a, b) => b.score - a.score), limit, opts.partnerRosterIds?.length ? limit : (opts.perPartnerLimit ?? 3));
}

/** Avoid ten variations of the same deal: cap repeats of a player and of a partner. */
function diversify(sorted: Trade[], limit: number, perPartner: number): Trade[] {
  const out: Trade[] = [];
  const playerUses = new Map<string, number>();
  const partnerUses = new Map<number, number>();
  const seen = new Set<string>();
  for (const t of sorted) {
    if (out.length >= limit) break;
    const ids = [...t.give, ...t.get].map((p) => p.id);
    // Skip a trade that is a strict superset of one already chosen (a throw-in added).
    const key = ids.slice().sort().join(",");
    if (seen.has(key)) continue;
    if (out.some((o) => [...o.give, ...o.get].every((p) => ids.includes(p.id)))) continue;
    if ((partnerUses.get(t.partnerRosterId) ?? 0) >= perPartner) continue;
    if (ids.some((id) => (playerUses.get(id) ?? 0) >= 2)) continue;
    out.push(t);
    seen.add(key);
    partnerUses.set(t.partnerRosterId, (partnerUses.get(t.partnerRosterId) ?? 0) + 1);
    for (const id of ids) playerUses.set(id, (playerUses.get(id) ?? 0) + 1);
  }
  return out;
}

export function findTeam(ctx: LeagueContext, rosterId: number): Team {
  const t = ctx.teams.find((x) => x.rosterId === rosterId);
  if (!t) throw new Error(`No team with roster id ${rosterId}`);
  return t;
}

/** Resolve a typed name ("CMC", "bijan robinson", "Jefferson") to a rostered player. */
export function findPlayerByName(ctx: LeagueContext, query: string): { player: Player; team: Team }[] {
  const q = norm(query);
  const hits: { player: Player; team: Team; score: number }[] = [];
  for (const team of ctx.teams) {
    for (const p of team.players) {
      const n = norm(p.name);
      const last = norm(p.name.split(" ").slice(-1)[0] ?? "");
      const initials = p.name.split(/\s+/).map((w) => w[0]?.toLowerCase() ?? "").join("");
      let score = 0;
      if (n === q) score = 3;
      else if (n.includes(q) || last === q) score = 2;
      else if (initials === q) score = 1;
      if (score) hits.push({ player: p, team, score });
    }
  }
  return hits.sort((a, b) => b.score - a.score || b.player.value - a.player.value).map(({ player, team }) => ({ player, team }));
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
