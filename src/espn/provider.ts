// ESPN Fantasy Football, read-only.
//
// ESPN has no public API. Its web app reads league data from lm-api-reads, which
// answers for public leagues with no sign-in, and for private leagues with the
// espn_s2 and SWID cookies from a signed-in browser. There is no supported way to
// write (add/drop, trades, lineups), so moves hand off to the ESPN app.
import { normTeam } from "../insights/sources.js";
import { IdMapper } from "../platform/ids.js";
import type { LeagueConnection } from "../platform/league.js";
import { ESPN_POSITION, ESPN_SLOT, ESPN_TEAM, injuryWord } from "../platform/slots.js";
import type {
  AvailablePlayer,
  LeagueInfo,
  LeagueProvider,
  Matchup,
  Player,
  PlayerSearchResult,
  Standing,
  Team,
  Transaction,
} from "../platform/types.js";
import { isLongTermOut, normName } from "../sleeper/provider.js";
import type { LeagueSettings } from "../trade/types.js";

export const ESPN_API = "https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl";

/** ESPN stat ids -> Sleeper scoring keys. */
const STAT_KEYS: Record<string, string[]> = {
  "3": ["pass_yd"],
  "4": ["pass_td"],
  "19": ["pass_2pt"],
  "20": ["pass_int"],
  "24": ["rush_yd"],
  "25": ["rush_td"],
  "26": ["rush_2pt"],
  "42": ["rec_yd"],
  "43": ["rec_td"],
  "44": ["rec_2pt"],
  "53": ["rec"],
  "58": ["rec_tgt"],
  "72": ["fum_lost"],
};

export interface EspnTransport {
  /** GET the league with these query params, optionally with an x-fantasy-filter header. */
  get(params: string, filter?: unknown): Promise<any>;
}

export interface EspnConfig {
  leagueId: string;
  season: string;
  espnS2?: string | null;
  swid?: string | null;
}

export class EspnClient implements EspnTransport {
  constructor(
    private cfg: EspnConfig,
    private fetchImpl: typeof fetch = fetch,
  ) {}

  async get(params: string, filter?: unknown): Promise<any> {
    const url = `${ESPN_API}/seasons/${this.cfg.season}/segments/0/leagues/${this.cfg.leagueId}?${params}`;
    const headers: Record<string, string> = { accept: "application/json" };
    if (this.cfg.espnS2 && this.cfg.swid) headers.cookie = `espn_s2=${this.cfg.espnS2}; SWID=${this.cfg.swid}`;
    if (filter) headers["x-fantasy-filter"] = JSON.stringify(filter);
    const res = await this.fetchImpl(url, { headers });
    if (res.status === 401 || res.status === 403)
      throw new Error("ESPN said no. For a private league, set ESPN_S2 and ESPN_SWID (see docs/espn.md).");
    if (!res.ok) throw new Error(`ESPN ${res.status} for ${params}`);
    const body = await res.text();
    if (body.trimStart().startsWith("<")) throw new Error("ESPN sent a web page instead of data. Check ESPN_LEAGUE_ID and the cookies.");
    return JSON.parse(body);
  }
}

const teamName = (t: any) => (t.name ?? [t.location, t.nickname].filter(Boolean).join(" ")) || t.abbrev || `Team ${t.id}`;
const normSwid = (s: string | null | undefined) => (s ?? "").replace(/[{}]/g, "").toLowerCase();

export interface EspnProviderOptions {
  cfg: EspnConfig;
  transport: EspnTransport;
  ids: IdMapper;
  trending?: () => Promise<Map<string, number>>;
}

export class EspnProvider implements LeagueProvider {
  readonly platform = "espn" as const;
  readonly capabilities = { writes: false };
  private cache = new Map<string, Promise<any>>();

  constructor(private o: EspnProviderOptions) {}

  refresh(): void {
    this.cache.clear();
  }

  private memo(key: string, fn: () => Promise<any>): Promise<any> {
    if (!this.cache.has(key)) {
      const p = fn();
      this.cache.set(key, p);
      p.catch(() => this.cache.delete(key));
    }
    return this.cache.get(key)!;
  }

  private league(): Promise<any> {
    return this.memo("league", () =>
      this.o.transport.get("view=mTeam&view=mRoster&view=mMatchup&view=mSettings&view=mStandings&view=mStatus"),
    );
  }

  leagueUrl(): string {
    return `https://fantasy.espn.com/football/league?leagueId=${this.o.cfg.leagueId}`;
  }

  toPlayer(entry: any): Player {
    const p = entry?.playerPoolEntry?.player ?? entry?.player ?? entry;
    const position = ESPN_POSITION[p.defaultPositionId] ?? "?";
    const team = position === "DEF" ? ESPN_TEAM[p.proTeamId] ?? null : normTeam(ESPN_TEAM[p.proTeamId] ?? null);
    const name = position === "DEF" ? `${team ?? "?"} D/ST` : p.fullName ?? `Player ${p.id}`;
    const slot = entry?.lineupSlotId != null ? ESPN_SLOT[entry.lineupSlotId] : undefined;
    const eligible = (p.eligibleSlots ?? []).map((s: number) => ESPN_SLOT[s]).filter((s: string | undefined) => s && s !== "BN" && s !== "IR");
    return {
      id: this.o.ids.toSleeper(String(p.id), { name, position, team }),
      key: String(p.id),
      name,
      position,
      team,
      injuryStatus: injuryWord(p.injuryStatus ?? entry?.injuryStatus ?? null),
      age: null,
      ...(slot ? { slot } : {}),
      ...(eligible.length ? { eligibleSlots: [...new Set<string>(eligible)] } : {}),
    };
  }

  private rosterPositions(settings: any): string[] {
    const counts: Record<string, number> = settings?.rosterSettings?.lineupSlotCounts ?? {};
    const out: string[] = [];
    const order = [0, 2, 4, 6, 23, 3, 5, 7, 16, 17, 20, 21];
    for (const id of order) {
      const slot = ESPN_SLOT[id];
      if (!slot) continue;
      for (let i = 0; i < Number(counts[id] ?? 0); i++) out.push(slot);
    }
    return out;
  }

  private scoring(settings: any): Record<string, number> {
    const out: Record<string, number> = {};
    for (const item of settings?.scoringSettings?.scoringItems ?? []) {
      for (const k of STAT_KEYS[String(item.statId)] ?? []) out[k] = Number(item.points ?? 0);
    }
    return out;
  }

  async getLeague(): Promise<LeagueInfo> {
    const l = await this.league();
    const s = l.settings ?? {};
    const rec = this.scoring(s).rec ?? 0;
    const regular = Number(s.scheduleSettings?.matchupPeriodCount ?? 14);
    return {
      platform: "espn",
      id: String(l.id ?? this.o.cfg.leagueId),
      name: s.name ?? `ESPN league ${this.o.cfg.leagueId}`,
      season: String(l.seasonId ?? this.o.cfg.season),
      status: l.status?.isActive === false ? "complete" : "in_season",
      numTeams: (l.teams ?? []).length,
      rosterPositions: this.rosterPositions(s),
      scoringType: rec === 1 ? "ppr" : rec === 0.5 ? "half_ppr" : rec === 0 ? "standard" : "custom",
      usesFaab: !!s.acquisitionSettings?.isUsingAcquisitionBudget,
      faabBudget: s.acquisitionSettings?.isUsingAcquisitionBudget ? Number(s.acquisitionSettings.acquisitionBudget ?? 100) : null,
      playoffWeekStart: regular + 1,
      currentWeek: Number(l.scoringPeriodId ?? l.status?.currentMatchupPeriod ?? 1),
    };
  }

  async getSettings(): Promise<LeagueSettings> {
    const l = await this.league();
    const s = l.settings ?? {};
    const slots = this.rosterPositions(s).filter((x) => x !== "BN" && x !== "IR");
    const scoring = this.scoring(s);
    const deadline = s.tradeSettings?.deadlineDate;
    let tradeDeadlineWeek: number | null = null;
    if (deadline) {
      // Week 1 games start the first Thursday of September; close enough for "how many weeks left".
      const season = Number(l.seasonId ?? this.o.cfg.season);
      const sept1 = Date.UTC(season, 8, 1);
      const firstThu = sept1 + ((4 - new Date(sept1).getUTCDay() + 7) % 7) * 86_400_000;
      tradeDeadlineWeek = Math.max(1, 1 + Math.floor((Number(deadline) - firstThu) / (7 * 86_400_000)));
    }
    return {
      leagueId: String(this.o.cfg.leagueId),
      name: s.name ?? `ESPN league ${this.o.cfg.leagueId}`,
      season: String(l.seasonId ?? this.o.cfg.season),
      slots,
      numTeams: (l.teams ?? []).length || 10,
      superflex: slots.includes("SUPER_FLEX") || slots.filter((x) => x === "QB").length >= 2,
      ppr: scoring.rec ?? 0,
      dynasty: false,
      tradeDeadlineWeek,
      playoffWeekStart: Number(s.scheduleSettings?.matchupPeriodCount ?? 14) + 1,
      scoring,
      playoffTeams: s.scheduleSettings?.playoffTeamCount ?? null,
      playoffRoundType: 0,
    };
  }

  async getTeams(): Promise<Team[]> {
    const l = await this.league();
    const members = new Map<string, any>((l.members ?? []).map((m: any) => [normSwid(m.id), m]));
    const usesFaab = !!l.settings?.acquisitionSettings?.isUsingAcquisitionBudget;
    const budget = Number(l.settings?.acquisitionSettings?.acquisitionBudget ?? 0);
    return (l.teams ?? []).map((t: any): Team => {
      const players = (t.roster?.entries ?? []).map((e: any) => this.toPlayer(e));
      const owner = members.get(normSwid(t.owners?.[0] ?? t.primaryOwner));
      const rec = t.record?.overall ?? {};
      return {
        id: String(t.id),
        name: teamName(t),
        ownerName: owner ? owner.displayName ?? [owner.firstName, owner.lastName].filter(Boolean).join(" ") : teamName(t),
        ownerId: t.owners?.[0] ?? t.primaryOwner ?? null,
        wins: Number(rec.wins ?? 0),
        losses: Number(rec.losses ?? 0),
        ties: Number(rec.ties ?? 0),
        pointsFor: Number(rec.pointsFor ?? t.points ?? 0),
        pointsAgainst: Number(rec.pointsAgainst ?? 0),
        starters: players.filter((p: Player) => p.slot && p.slot !== "BN" && p.slot !== "IR"),
        bench: players.filter((p: Player) => !p.slot || p.slot === "BN"),
        reserve: players.filter((p: Player) => p.slot === "IR"),
        taxi: [],
        waiverPosition: t.waiverRank ?? null,
        faabRemaining: usesFaab ? budget - Number(t.transactionCounter?.acquisitionBudgetSpent ?? 0) : null,
      };
    });
  }

  /** The team owned by the SWID in the cookies. */
  async myTeamId(teamOverride?: string | null): Promise<string | null> {
    const teams = await this.getTeams();
    if (teamOverride) {
      const q = normName(teamOverride);
      const hit = teams.find((t) => t.id === teamOverride) ?? teams.find((t) => normName(t.name) === q || normName(t.ownerName) === q);
      if (hit) return hit.id;
    }
    const swid = normSwid(this.o.cfg.swid);
    if (!swid) return null;
    const l = await this.league();
    const t = (l.teams ?? []).find((x: any) => (x.owners ?? []).some((o: string) => normSwid(o) === swid));
    return t ? String(t.id) : null;
  }

  async getStandings(): Promise<Standing[]> {
    const teams = await this.getTeams();
    return [...teams]
      .sort((a, b) => b.wins - a.wins || a.losses - b.losses || b.pointsFor - a.pointsFor)
      .map((t, i) => ({
        rank: i + 1,
        teamId: t.id,
        teamName: t.name,
        wins: t.wins,
        losses: t.losses,
        ties: t.ties,
        pointsFor: t.pointsFor,
        pointsAgainst: t.pointsAgainst,
      }));
  }

  async getMatchups(week?: number): Promise<Matchup[]> {
    const l = await this.league();
    const w = week ?? Number(l.status?.currentMatchupPeriod ?? l.scoringPeriodId ?? 1);
    const names = new Map<string, string>((l.teams ?? []).map((t: any) => [String(t.id), teamName(t)]));
    return (l.schedule ?? [])
      .filter((m: any) => Number(m.matchupPeriodId) === w)
      .map((m: any): Matchup => {
        const side = (s: any) => ({ teamId: String(s.teamId), teamName: names.get(String(s.teamId)) ?? "?", points: Number(s.totalPoints ?? 0), starters: [] });
        return { week: w, matchupId: Number(m.id), home: side(m.home), away: m.away ? side(m.away) : null };
      });
  }

  private async pool(filter: Record<string, unknown>, week?: number): Promise<any[]> {
    const w = week ?? (await this.getLeague()).currentWeek;
    const data = await this.o.transport.get(`scoringPeriodId=${w}&view=kona_player_info`, { players: filter });
    return data.players ?? [];
  }

  async getAvailablePlayers(opts: { position?: string; limit?: number; includeInjured?: boolean } = {}): Promise<AvailablePlayer[]> {
    const limit = opts.limit ?? 15;
    const slotIds: Record<string, number[]> = { QB: [0], RB: [2], WR: [4], TE: [6], K: [17], DEF: [16] };
    const want = opts.position?.toUpperCase();
    const filter: Record<string, unknown> = {
      filterStatus: { value: ["FREEAGENT", "WAIVERS"] },
      filterSlotIds: { value: want && slotIds[want] ? slotIds[want] : [0, 2, 4, 6, 17, 16] },
      limit: Math.min(100, limit * 2 + 10),
      sortPercOwned: { sortPriority: 1, sortAsc: false },
    };
    const [raw, trend] = await Promise.all([
      this.pool(filter),
      this.o.trending?.().catch(() => new Map<string, number>()) ?? Promise.resolve(new Map<string, number>()),
    ]);
    const list = raw.map((e: any) => this.toPlayer(e)).filter((p: Player) => opts.includeInjured || !isLongTermOut(p.injuryStatus));
    return list.slice(0, limit).map((p: Player, i: number) => ({ ...p, trendingAdds24h: trend.get(p.id) ?? 0, rank: i + 1 }));
  }

  async getTrendingAvailable(limit = 10): Promise<AvailablePlayer[]> {
    if (!this.o.trending) return [];
    return (await this.getAvailablePlayers({ limit: 60 }))
      .filter((p) => p.trendingAdds24h > 0)
      .sort((a, b) => b.trendingAdds24h - a.trendingAdds24h)
      .slice(0, limit);
  }

  async findPlayers(query: string, limit = 5): Promise<PlayerSearchResult[]> {
    const q = query.trim();
    if (!q) return [];
    const teams = await this.getTeams();
    const owner = new Map<string, Team>();
    for (const t of teams) for (const p of [...t.starters, ...t.bench, ...t.reserve]) owner.set(p.key!, t);
    const nq = normName(q);
    const rostered = teams.flatMap((t) => [...t.starters, ...t.bench, ...t.reserve]).filter((p) => normName(p.name).includes(nq));
    let found: Player[] = rostered;
    if (found.length < limit) {
      const raw = await this.pool({ filterName: { value: q }, limit }).catch(() => []);
      const seen = new Set(found.map((p) => p.key));
      found = [...found, ...raw.map((e: any) => this.toPlayer(e)).filter((p: Player) => !seen.has(p.key))];
    }
    return found
      .slice(0, limit)
      .map((p) => {
        const t = owner.get(p.key!);
        return { ...p, ownedBy: t ? { teamId: t.id, teamName: t.name } : null };
      })
      .sort((a, b) => Number(normName(b.name) === nq) - Number(normName(a.name) === nq));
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

  async getTransactions(weeks: number[]): Promise<Transaction[]> {
    const teams = await this.getTeams();
    const byId = new Map(teams.map((t) => [t.id, t]));
    const players = new Map<string, Player>();
    for (const t of teams) for (const p of [...t.starters, ...t.bench, ...t.reserve]) players.set(p.key!, p);
    const out: Transaction[] = [];
    for (const w of weeks.filter((x) => x > 0)) {
      const data = await this.memo(`tx${w}`, () => this.o.transport.get(`scoringPeriodId=${w}&view=mTransactions2`)).catch(() => ({}));
      for (const tx of data.transactions ?? []) {
        if (!["FREEAGENT", "WAIVER", "TRADE_ACCEPT"].includes(tx.type)) continue;
        const sides = new Map<string, { teamId: string; teamName: string; adds: Player[]; drops: Player[] }>();
        const side = (id: unknown) => {
          const k = String(id);
          if (!sides.has(k)) sides.set(k, { teamId: k, teamName: byId.get(k)?.name ?? `Team ${k}`, adds: [], drops: [] });
          return sides.get(k)!;
        };
        for (const it of tx.items ?? []) {
          const p = players.get(String(it.playerId)) ?? { id: `espn:${it.playerId}`, key: String(it.playerId), name: `Player ${it.playerId}`, position: "?", team: null, injuryStatus: null, age: null };
          if (it.type === "ADD" || it.type === "TRADE") side(it.toTeamId).adds.push(p);
          if (it.type === "DROP" || it.type === "TRADE") side(it.fromTeamId).drops.push(p);
        }
        out.push({
          type: tx.type === "TRADE_ACCEPT" ? "trade" : tx.type === "WAIVER" ? "waiver" : "free_agent",
          status: tx.status === "EXECUTED" ? "complete" : String(tx.status ?? "").toLowerCase(),
          week: Number(tx.scoringPeriodId ?? w),
          at: Number(tx.processDate ?? tx.proposedDate ?? 0),
          teams: [...sides.values()].filter((s) => s.teamId !== "0" && s.teamId !== "-1"),
          bid: tx.bidAmount != null ? Number(tx.bidAmount) : null,
        });
      }
    }
    return out.sort((a, b) => b.at - a.at);
  }
}

export async function espnConnection(
  provider: EspnProvider,
  myTeam?: string | null,
): Promise<LeagueConnection> {
  return { provider, settings: () => provider.getSettings(), myTeamId: () => provider.myTeamId(myTeam) };
}
