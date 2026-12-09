// Sleeper implementation of the platform-neutral LeagueProvider.

import type {
  AvailablePlayer,
  LeagueInfo,
  LeagueProvider,
  Matchup,
  MatchupSide,
  Player,
  PlayerSearchResult,
  Standing,
  Team,
  Transaction,
} from "../platform/types.js";
import * as api from "./client.js";
import type { Fetcher } from "./client.js";
import type {
  SleeperLeague,
  SleeperPlayer,
  SleeperPlayersMap,
  SleeperRoster,
  SleeperUser,
} from "./types.js";

const FANTASY_POSITIONS = new Set(["QB", "RB", "WR", "TE", "K", "DEF", "DL", "LB", "DB", "IDP"]);

export function toPlayer(id: string, p: SleeperPlayer | undefined): Player {
  if (!p) return { id, name: id, position: "?", team: null, injuryStatus: null, age: null };
  const name =
    p.position === "DEF"
      ? `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim() || id
      : p.full_name ?? (`${p.first_name ?? ""} ${p.last_name ?? ""}`.trim() || id);
  return {
    id,
    name,
    position: p.position ?? p.fantasy_positions?.[0] ?? "?",
    team: p.team ?? null,
    injuryStatus: p.injury_status ?? null,
    age: p.age ?? null,
  };
}

function points(whole?: number, decimal?: number): number {
  return Math.round(((whole ?? 0) + (decimal ?? 0) / 100) * 100) / 100;
}

function scoringType(s: Record<string, number>): LeagueInfo["scoringType"] {
  const rec = s.rec ?? 0;
  if (rec === 1) return "ppr";
  if (rec === 0.5) return "half_ppr";
  if (rec === 0) return "standard";
  return "custom";
}

/** Normalize a name for fuzzy matching: lowercase, no punctuation or suffixes. */
export function normName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[.'’\-]/g, "")
    .replace(/\b(jr|sr|ii|iii|iv|v)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export class SleeperProvider implements LeagueProvider {
  readonly platform = "sleeper" as const;
  /** Sleeper's public API is read-only: confirmed moves are finished in the Sleeper app. */
  readonly capabilities = { writes: false };
  private cache = new Map<string, Promise<unknown>>();

  constructor(
    public readonly leagueId: string,
    private fetcher?: Fetcher,
  ) {}

  /** Clears cached league data so the next call refetches (e.g. after a waiver run). */
  refresh(): void {
    this.cache.clear();
  }

  leagueUrl(): string {
    return `https://sleeper.com/leagues/${this.leagueId}`;
  }

  private memo<T>(key: string, fn: () => Promise<T>): Promise<T> {
    if (!this.cache.has(key)) this.cache.set(key, fn());
    return this.cache.get(key) as Promise<T>;
  }

  private rawLeague(): Promise<SleeperLeague> {
    return this.memo("league", async () => {
      const l = await api.getLeague(this.leagueId, this.fetcher);
      if (!l) throw new Error(`Sleeper league ${this.leagueId} not found`);
      return l;
    });
  }
  private rawRosters(): Promise<SleeperRoster[]> {
    return this.memo("rosters", () => api.getRosters(this.leagueId, this.fetcher));
  }
  private rawUsers(): Promise<SleeperUser[]> {
    return this.memo("users", () => api.getUsers(this.leagueId, this.fetcher));
  }
  private players(): Promise<SleeperPlayersMap> {
    return this.memo("players", () => api.getPlayers(this.fetcher));
  }
  private state() {
    return this.memo("state", () => api.getState(this.fetcher));
  }

  async getCurrentWeek(): Promise<number> {
    const [league, state] = await Promise.all([this.rawLeague(), this.state()]);
    // A finished league from an older season: report its last week instead.
    if (league.season !== state.season) return league.settings.last_scored_leg ?? 17;
    return Math.max(1, state.display_week ?? state.week);
  }

  async getLeague(): Promise<LeagueInfo> {
    const [l, week] = await Promise.all([this.rawLeague(), this.getCurrentWeek()]);
    const usesFaab = l.settings.waiver_type === 2;
    return {
      platform: "sleeper",
      id: l.league_id,
      name: l.name,
      season: l.season,
      status: l.status,
      numTeams: l.total_rosters,
      rosterPositions: l.roster_positions,
      scoringType: scoringType(l.scoring_settings ?? {}),
      usesFaab,
      faabBudget: usesFaab ? (l.settings.waiver_budget ?? null) : null,
      playoffWeekStart: l.settings.playoff_week_start ?? null,
      currentWeek: week,
    };
  }

  /** Team display names keyed by Sleeper roster_id. */
  private async teamNames(): Promise<Map<number, { name: string; ownerName: string }>> {
    const [rosters, users] = await Promise.all([this.rawRosters(), this.rawUsers()]);
    const byId = new Map(users.map((u) => [u.user_id, u]));
    const out = new Map<number, { name: string; ownerName: string }>();
    for (const r of rosters) {
      const u = r.owner_id ? byId.get(r.owner_id) : undefined;
      const ownerName = u?.display_name ?? `Team ${r.roster_id}`;
      out.set(r.roster_id, { name: u?.metadata?.team_name || ownerName, ownerName });
    }
    return out;
  }

  async getTeams(): Promise<Team[]> {
    const [rosters, players, names, league] = await Promise.all([
      this.rawRosters(),
      this.players(),
      this.teamNames(),
      this.rawLeague(),
    ]);
    const budget = league.settings.waiver_type === 2 ? (league.settings.waiver_budget ?? null) : null;
    return rosters.map((r) => {
      const starters = (r.starters ?? []).filter((id) => id && id !== "0");
      const reserve = r.reserve ?? [];
      const taxi = r.taxi ?? [];
      const notBench = new Set([...starters, ...reserve, ...taxi]);
      const bench = (r.players ?? []).filter((id) => !notBench.has(id));
      const s = r.settings;
      const n = names.get(r.roster_id)!;
      // Sleeper lists starters in roster_positions order, so the slot is the matching starting slot.
      const startSlots = league.roster_positions.filter((p) => !["BN", "IR", "TAXI"].includes(p));
      const slotOf = new Map<string, string>();
      (r.starters ?? []).forEach((id, i) => id && id !== "0" && slotOf.set(id, startSlots[i] ?? "FLEX"));
      const withSlot = (id: string, slot: string) => ({ ...toPlayer(id, players[id]), slot });
      return {
        id: String(r.roster_id),
        name: n.name,
        ownerName: n.ownerName,
        ownerId: r.owner_id,
        wins: s.wins ?? 0,
        losses: s.losses ?? 0,
        ties: s.ties ?? 0,
        pointsFor: points(s.fpts, s.fpts_decimal),
        pointsAgainst: points(s.fpts_against, s.fpts_against_decimal),
        starters: starters.map((id) => withSlot(id, slotOf.get(id) ?? "FLEX")),
        bench: bench.map((id) => withSlot(id, "BN")),
        reserve: reserve.map((id) => withSlot(id, "IR")),
        taxi: taxi.map((id) => withSlot(id, "TAXI")),
        waiverPosition: s.waiver_position ?? null,
        faabRemaining: budget === null ? null : budget - (s.waiver_budget_used ?? 0),
      };
    });
  }

  async getStandings(): Promise<Standing[]> {
    const [rosters, names] = await Promise.all([this.rawRosters(), this.teamNames()]);
    // Guess: Sleeper's default tiebreak is points for after win percentage.
    const rows = rosters.map((r) => {
      const s = r.settings;
      const games = (s.wins ?? 0) + (s.losses ?? 0) + (s.ties ?? 0);
      return {
        teamId: String(r.roster_id),
        teamName: names.get(r.roster_id)!.name,
        wins: s.wins ?? 0,
        losses: s.losses ?? 0,
        ties: s.ties ?? 0,
        pointsFor: points(s.fpts, s.fpts_decimal),
        pointsAgainst: points(s.fpts_against, s.fpts_against_decimal),
        pct: games ? ((s.wins ?? 0) + 0.5 * (s.ties ?? 0)) / games : 0,
      };
    });
    rows.sort((a, b) => b.pct - a.pct || b.pointsFor - a.pointsFor);
    return rows.map(({ pct: _pct, ...r }, i) => ({ rank: i + 1, ...r }));
  }

  async getMatchups(week?: number): Promise<Matchup[]> {
    const w = week ?? (await this.getCurrentWeek());
    const [raw, players, names] = await Promise.all([
      api.getMatchups(this.leagueId, w, this.fetcher),
      this.players(),
      this.teamNames(),
    ]);
    const side = (m: (typeof raw)[number]): MatchupSide => ({
      teamId: String(m.roster_id),
      teamName: names.get(m.roster_id)?.name ?? `Team ${m.roster_id}`,
      points: m.points ?? 0,
      starters: (m.starters ?? [])
        .filter((id) => id && id !== "0")
        .map((id, i) => ({
          player: toPlayer(id, players[id]),
          points: m.starters_points?.[i] ?? m.players_points?.[id] ?? null,
        })),
    });
    const groups = new Map<number, typeof raw>();
    const out: Matchup[] = [];
    for (const m of raw ?? []) {
      if (m.matchup_id == null) {
        out.push({ week: w, matchupId: -m.roster_id, home: side(m), away: null });
        continue;
      }
      groups.set(m.matchup_id, [...(groups.get(m.matchup_id) ?? []), m]);
    }
    for (const [id, ms] of groups) {
      out.push({ week: w, matchupId: id, home: side(ms[0]), away: ms[1] ? side(ms[1]) : null });
    }
    return out.sort((a, b) => a.matchupId - b.matchupId);
  }

  async getAvailablePlayers(
    opts: { position?: string; limit?: number; includeInjured?: boolean } = {},
  ): Promise<AvailablePlayer[]> {
    const [rosters, players, league, trending] = await Promise.all([
      this.rawRosters(),
      this.players(),
      this.rawLeague(),
      this.memo("trending", () =>
        api.getTrending("add", { lookbackHours: 24, limit: 200 }, this.fetcher).catch(() => []),
      ),
    ]);
    const rostered = new Set(rosters.flatMap((r) => [...(r.players ?? []), ...(r.reserve ?? []), ...(r.taxi ?? [])]));
    const leaguePositions = new Set(
      league.roster_positions.flatMap((p) => expandSlot(p)).filter((p) => FANTASY_POSITIONS.has(p)),
    );
    const trend = new Map(trending.map((t) => [t.player_id, t.count]));
    const wantPos = opts.position?.toUpperCase();

    const out: AvailablePlayer[] = [];
    for (const [id, p] of Object.entries(players)) {
      if (rostered.has(id)) continue;
      const pos = p.position ?? "";
      if (!leaguePositions.has(pos)) continue;
      if (wantPos && pos !== wantPos) continue;
      // Only NFL-rostered players are worth suggesting.
      if (!p.team) continue;
      if (pos !== "DEF" && p.active === false) continue;
      out.push({
        ...toPlayer(id, p),
        trendingAdds24h: trend.get(id) ?? 0,
        rank: p.search_rank ?? null,
      });
    }
    // Guess: rank by Sleeper's search_rank (a rough overall popularity/ADP
    // ordering), with trending adds as the tiebreak. Not projections.
    // Players who are out long-term go last unless asked for.
    const longTermOut = (p: AvailablePlayer) => isLongTermOut(p.injuryStatus);
    const pool = opts.includeInjured ? out : out.filter((p) => !longTermOut(p));
    pool.sort(
      (a, b) =>
        Number(longTermOut(a)) - Number(longTermOut(b)) ||
        (a.rank ?? 1e9) - (b.rank ?? 1e9) ||
        b.trendingAdds24h - a.trendingAdds24h,
    );
    return pool.slice(0, opts.limit ?? 15);
  }

  /** Processed transactions (complete or failed) for these weeks, newest first. */
  async getTransactions(weeks: number[]): Promise<Transaction[]> {
    const [players, names, lists] = await Promise.all([
      this.players(),
      this.teamNames(),
      Promise.all(weeks.filter((w) => w >= 1).map((w) => this.memo(`tx${w}`, () => api.getTransactions(this.leagueId, w, this.fetcher)))),
    ]);
    const out: Transaction[] = [];
    for (const t of lists.flat()) {
      const teams = t.roster_ids.map((rid) => {
        const pick = (m: Record<string, number> | null) =>
          Object.entries(m ?? {}).filter(([, r]) => r === rid).map(([id]) => toPlayer(id, players[id]));
        return { teamId: String(rid), teamName: names.get(rid)?.name ?? `Team ${rid}`, adds: pick(t.adds), drops: pick(t.drops) };
      });
      out.push({ type: t.type, status: t.status, week: t.leg, at: t.status_updated || t.created, teams, bid: t.settings?.waiver_bid ?? null });
    }
    return out.sort((a, b) => b.at - a.at);
  }

  /** Unrostered players that are trending up across Sleeper right now. */
  async getTrendingAvailable(limit = 10): Promise<AvailablePlayer[]> {
    const avail = await this.getAvailablePlayers({ limit: 100000 });
    return avail
      .filter((p) => p.trendingAdds24h > 0)
      .sort((a, b) => b.trendingAdds24h - a.trendingAdds24h)
      .slice(0, limit);
  }

  async findPlayers(query: string, limit = 5): Promise<PlayerSearchResult[]> {
    const [players, teams] = await Promise.all([this.players(), this.getTeams()]);
    const owner = new Map<string, { teamId: string; teamName: string }>();
    for (const t of teams) {
      for (const p of [...t.starters, ...t.bench, ...t.reserve, ...t.taxi]) {
        owner.set(p.id, { teamId: t.id, teamName: t.name });
      }
    }
    const q = normName(query);
    if (!q) return [];
    const scored: { p: PlayerSearchResult; score: number }[] = [];
    for (const [id, raw] of Object.entries(players)) {
      if (!raw.position || !FANTASY_POSITIONS.has(raw.position)) continue;
      const pl = toPlayer(id, raw);
      const n = normName(pl.name);
      let score = 0;
      if (n === q) score = 100;
      else if (n.startsWith(q)) score = 80;
      else if (normName(raw.last_name ?? "") === q) score = 70;
      else if (n.includes(q)) score = 50;
      else continue;
      if (owner.has(id)) score += 5; // prefer players in this league
      if (raw.team) score += 3;
      score -= Math.min((raw.search_rank ?? 9999) / 10000, 0.99);
      scored.push({ p: { ...pl, ownedBy: owner.get(id) ?? null }, score });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map((s) => s.p);
  }

  async findTeam(query: string): Promise<Team | null> {
    const teams = await this.getTeams();
    const q = normName(query);
    return (
      teams.find((t) => normName(t.name) === q || normName(t.ownerName) === q) ??
      teams.find((t) => normName(t.name).includes(q) || normName(t.ownerName).includes(q)) ??
      null
    );
  }

  /** The Team owned by a Sleeper user id (handles co-owners). */
  async teamForUser(userId: string): Promise<Team | null> {
    const rosters = await this.rawRosters();
    const r = rosters.find((r) => r.owner_id === userId || r.co_owners?.includes(userId));
    if (!r) return null;
    return (await this.getTeams()).find((t) => t.id === String(r.roster_id)) ?? null;
  }
}

/** IR, suspended, PUP, NFI: not worth a pickup for this week. "Out" and "Questionable" stay in. */
export function isLongTermOut(status: string | null): boolean {
  return !!status && /^(ir|sus|pup|pup-r|pup-p|nfi|nfi-r|nfi-a|doubtful_ir)$/i.test(status.trim());
}

/** Expand a flex slot like "FLEX" or "SUPER_FLEX" to the positions it accepts. */
export function expandSlot(slot: string): string[] {
  switch (slot) {
    case "FLEX":
      return ["RB", "WR", "TE"];
    case "WRRB_FLEX":
      return ["RB", "WR"];
    case "REC_FLEX":
      return ["WR", "TE"];
    case "SUPER_FLEX":
      return ["QB", "RB", "WR", "TE"];
    case "IDP_FLEX":
      return ["DL", "LB", "DB"];
    case "BN":
    case "IR":
    case "TAXI":
      return [];
    default:
      return [slot];
  }
}

/** Find a user's leagues for a season, by Sleeper username. */
export async function findLeaguesForUsername(
  username: string,
  season?: string,
  fetcher?: Fetcher,
): Promise<{ user: SleeperUser; leagues: SleeperLeague[] }> {
  const user = await api.getUser(username, fetcher);
  if (!user) throw new Error(`No Sleeper user named "${username}"`);
  const s = season ?? (await api.getState(fetcher)).season;
  const leagues = await api.getUserLeagues(user.user_id, s, fetcher);
  return { user, leagues: leagues ?? [] };
}
