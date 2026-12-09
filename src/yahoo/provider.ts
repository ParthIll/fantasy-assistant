// Yahoo Fantasy implementation of the platform-neutral LeagueProvider, with write
// support: add/drop (free agents and waiver claims, with a FAAB bid), trade offers,
// and lineup changes. Writes run only after the user confirms in the app (the engine
// stages every move) and only when live moves are turned on (YAHOO_LIVE_MOVES=1).
import { normTeam } from "../insights/sources.js";
import { IdMapper } from "../platform/ids.js";
import { injuryWord, TO_YAHOO_SLOT, YAHOO_SLOT } from "../platform/slots.js";
import type {
  AvailablePlayer,
  LeagueInfo,
  LeagueProvider,
  Matchup,
  Move,
  MoveResult,
  Player,
  PlayerSearchResult,
  Standing,
  Team,
  Transaction,
} from "../platform/types.js";
import { isLongTermOut, normName } from "../sleeper/provider.js";
import type { LeagueSettings } from "../trade/types.js";
import type { YahooTransport } from "./client.js";
import { items, merge, num, pluck, xmlEscape } from "./json.js";

/** Yahoo NFL stat ids -> Sleeper scoring keys (for projections under this league's scoring). */
const STAT_KEYS: Record<string, string[]> = {
  "1": ["pass_att"],
  "2": ["pass_cmp"],
  "4": ["pass_yd"],
  "5": ["pass_td"],
  "6": ["pass_int"],
  "8": ["rush_att"],
  "9": ["rush_yd"],
  "10": ["rush_td"],
  "11": ["rec"],
  "12": ["rec_yd"],
  "13": ["rec_td"],
  "16": ["pass_2pt", "rush_2pt", "rec_2pt"],
  "18": ["fum_lost"],
  "78": ["rec_tgt"],
};

export interface YahooProviderOptions {
  leagueKey: string;
  transport: YahooTransport;
  ids: IdMapper;
  /** Submit confirmed moves to Yahoo. Off = describe what would be sent (dry run). */
  liveMoves: boolean;
  /** Fantasy-wide add counts keyed by Sleeper id (from Sleeper's trending list), optional. */
  trending?: () => Promise<Map<string, number>>;
}

interface RawLeague {
  meta: Record<string, any>;
  settings: Record<string, any>;
}

export class YahooProvider implements LeagueProvider {
  readonly platform = "yahoo" as const;
  readonly capabilities = { writes: true };
  private cache = new Map<string, Promise<unknown>>();

  constructor(private o: YahooProviderOptions) {}

  get leagueKey() {
    return this.o.leagueKey;
  }

  get liveMoves() {
    return this.o.liveMoves;
  }

  refresh(): void {
    this.cache.clear();
  }

  private memo<T>(key: string, fn: () => Promise<T>): Promise<T> {
    if (!this.cache.has(key)) {
      const p = fn();
      this.cache.set(key, p);
      p.catch(() => this.cache.delete(key));
    }
    return this.cache.get(key) as Promise<T>;
  }

  // ---------- raw data ----------

  private raw(): Promise<RawLeague> {
    return this.memo("league", async () => {
      const fc = await this.o.transport.get(`league/${this.o.leagueKey}/settings`);
      const league = fc.league;
      return { meta: merge(league[0]), settings: merge(league[1]?.settings) };
    });
  }

  /** Converts a Yahoo player resource (array or wrapper) to a platform Player keyed by Sleeper id. */
  toPlayer(p: unknown): Player & { ownership?: any; selected?: any } {
    const m = merge(p);
    const name = m.name?.full ?? [m.name?.first, m.name?.last].filter(Boolean).join(" ");
    const position = m.primary_position === "DEF" || m.position_type === "DT" ? "DEF" : (m.primary_position ?? m.display_position ?? "?");
    const team = normTeam(m.editorial_team_abbr ?? null);
    const yahooId = String(m.player_id ?? String(m.player_key ?? "").split(".p.")[1] ?? "");
    const slot = m.selected_position ? YAHOO_SLOT[merge(m.selected_position).position] ?? merge(m.selected_position).position : undefined;
    const eligible = pluck<string>(m.eligible_positions, "position").map((e) => YAHOO_SLOT[e] ?? e);
    return {
      id: this.o.ids.toSleeper(yahooId, { name, position, team }),
      key: m.player_key,
      name,
      position,
      team,
      injuryStatus: injuryWord(m.status ?? null),
      age: null,
      ...(slot ? { slot } : {}),
      ...(eligible.length ? { eligibleSlots: eligible } : {}),
      ...(m.ownership ? { ownership: m.ownership } : {}),
    };
  }

  private async week(): Promise<number> {
    const { meta } = await this.raw();
    return num(meta.current_week, 1);
  }

  // ---------- LeagueProvider ----------

  leagueUrl(): string {
    // The meta has the real url; this is the shape Yahoo uses.
    const id = this.o.leagueKey.split(".l.")[1];
    return `https://football.fantasysports.yahoo.com/f1/${id}`;
  }

  async getLeague(): Promise<LeagueInfo> {
    const { meta, settings } = await this.raw();
    const positions = this.rosterPositions(settings);
    const rec = this.scoring(settings).rec ?? 0;
    return {
      platform: "yahoo",
      id: String(meta.league_id ?? this.o.leagueKey),
      name: meta.name,
      season: String(meta.season ?? ""),
      status: num(meta.is_finished) ? "complete" : meta.draft_status === "predraft" ? "pre_draft" : "in_season",
      numTeams: num(meta.num_teams, 0),
      rosterPositions: positions,
      scoringType: rec === 1 ? "ppr" : rec === 0.5 ? "half_ppr" : rec === 0 ? "standard" : "custom",
      usesFaab: num(settings.uses_faab) === 1,
      faabBudget: num(settings.uses_faab) === 1 ? num(settings.faab_budget ?? settings.waiver_budget, 100) : null,
      playoffWeekStart: settings.playoff_start_week ? num(settings.playoff_start_week) : null,
      currentWeek: num(meta.current_week, 1),
    };
  }

  /** Lineup slots in Sleeper names, starting slots repeated by count, then BN/IR. */
  private rosterPositions(settings: Record<string, any>): string[] {
    const out: string[] = [];
    for (const rp of pluck<any>(settings.roster_positions, "roster_position")) {
      const slot = YAHOO_SLOT[rp.position] ?? rp.position;
      for (let i = 0; i < num(rp.count, 1); i++) out.push(slot);
    }
    return out;
  }

  private scoring(settings: Record<string, any>): Record<string, number> {
    const out: Record<string, number> = {};
    for (const s of pluck<any>(settings.stat_modifiers?.stats, "stat")) {
      for (const k of STAT_KEYS[String(s.stat_id)] ?? []) out[k] = num(s.value);
    }
    return out;
  }

  /** League settings for the trade math and projections, in Sleeper's vocabulary. */
  async getSettings(): Promise<LeagueSettings> {
    const { meta, settings } = await this.raw();
    const slots = this.rosterPositions(settings).filter((s) => !["BN", "IR"].includes(s));
    const scoring = this.scoring(settings);
    let tradeDeadlineWeek: number | null = null;
    if (settings.trade_end_date && meta.start_date) {
      const days = (Date.parse(settings.trade_end_date) - Date.parse(meta.start_date)) / 86_400_000;
      if (Number.isFinite(days)) tradeDeadlineWeek = num(meta.start_week, 1) + Math.floor(days / 7);
    }
    return {
      leagueId: this.o.leagueKey,
      name: meta.name,
      season: String(meta.season ?? ""),
      slots,
      numTeams: num(meta.num_teams, 12),
      superflex: slots.includes("SUPER_FLEX") || slots.filter((s) => s === "QB").length >= 2,
      ppr: scoring.rec ?? 0,
      dynasty: false,
      tradeDeadlineWeek,
      playoffWeekStart: settings.playoff_start_week ? num(settings.playoff_start_week) : null,
      scoring,
      playoffTeams: settings.num_playoff_teams ? num(settings.num_playoff_teams) : null,
      playoffRoundType: 0,
    };
  }

  async getTeams(): Promise<Team[]> {
    return this.memo("teams", async () => {
      const [rosters, standings, settings] = await Promise.all([
        this.o.transport.get(`league/${this.o.leagueKey}/teams/roster`),
        this.o.transport.get(`league/${this.o.leagueKey}/standings`),
        this.raw(),
      ]);
      const stand = new Map<string, any>();
      for (const t of items(standings.league[1]?.standings?.[0]?.teams ?? merge(standings.league[1]?.standings).teams)) {
        const m = merge(t.team);
        stand.set(String(m.team_key), m);
      }
      const usesFaab = num(settings.settings.uses_faab) === 1;
      return items(rosters.league[1].teams).map((t: any): Team => {
        const m = merge(t.team);
        const s = stand.get(String(m.team_key)) ?? m;
        const ts = s.team_standings ?? {};
        const managers = pluck<any>(m.managers, "manager");
        const roster = m.roster ?? {};
        const players = items(items(roster)[0]?.players ?? roster.players).map((p: any) => this.toPlayer(p.player));
        const by = (slots: string[]) => players.filter((p) => slots.includes(p.slot ?? "BN"));
        const starters = players.filter((p) => !["BN", "IR"].includes(p.slot ?? "BN"));
        return {
          id: String(m.team_id),
          key: m.team_key,
          name: m.name,
          ownerName: managers[0]?.nickname ?? m.name,
          ownerId: managers[0]?.guid ?? null,
          wins: num(ts.outcome_totals?.wins),
          losses: num(ts.outcome_totals?.losses),
          ties: num(ts.outcome_totals?.ties),
          pointsFor: num(ts.points_for),
          pointsAgainst: num(ts.points_against),
          starters,
          bench: by(["BN"]),
          reserve: by(["IR"]),
          taxi: [],
          waiverPosition: m.waiver_priority != null ? num(m.waiver_priority) : null,
          faabRemaining: usesFaab && m.faab_balance != null ? num(m.faab_balance) : null,
          ...(num(m.is_owned_by_current_login) === 1 ? { mine: true } : {}),
        } as Team;
      });
    });
  }

  /** The signed-in user's team id. */
  async myTeamId(): Promise<string | null> {
    const t = (await this.getTeams()).find((x) => (x as any).mine);
    return t?.id ?? null;
  }

  async getStandings(): Promise<Standing[]> {
    const teams = await this.getTeams();
    const rows = [...teams].sort(
      (a, b) => b.wins - a.wins || a.losses - b.losses || b.pointsFor - a.pointsFor,
    );
    return rows.map((t, i) => ({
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
    const w = week ?? (await this.week());
    const fc = await this.o.transport.get(`league/${this.o.leagueKey}/scoreboard;week=${w}`);
    const sb = merge(fc.league[1]?.scoreboard);
    const out: Matchup[] = [];
    items(sb.matchups ?? sb["0"]?.matchups).forEach((x: any, i: number) => {
      const m = x.matchup ?? x;
      const teams = items(merge(m).teams ?? m["0"]?.teams).map((t: any) => {
        const tm = merge(t.team);
        return { teamId: String(tm.team_id), teamName: tm.name, points: num(tm.team_points?.total), starters: [] };
      });
      if (teams[0]) out.push({ week: w, matchupId: i + 1, home: teams[0], away: teams[1] ?? null });
    });
    return out;
  }

  private async playersQuery(filter: string): Promise<(Player & { ownership?: any })[]> {
    const fc = await this.o.transport.get(`league/${this.o.leagueKey}/players;${filter}/ownership`);
    return items(fc.league[1]?.players).map((p: any) => this.toPlayer(p.player));
  }

  async getAvailablePlayers(opts: { position?: string; limit?: number; includeInjured?: boolean } = {}): Promise<AvailablePlayer[]> {
    const limit = opts.limit ?? 15;
    const pos = opts.position ? `;position=${opts.position.toUpperCase()}` : "";
    const [list, trend] = await Promise.all([
      this.playersQuery(`status=A${pos};sort=AR;count=${Math.min(50, limit * 2 + 10)}`),
      this.o.trending?.().catch(() => new Map<string, number>()) ?? Promise.resolve(new Map<string, number>()),
    ]);
    const pool = (opts.includeInjured ? list : list.filter((p) => !isLongTermOut(p.injuryStatus))).map((p, i) => {
      const { ownership: _o, ...rest } = p;
      return { ...rest, trendingAdds24h: trend.get(p.id) ?? 0, rank: i + 1 };
    });
    return pool.slice(0, limit);
  }

  async getTrendingAvailable(limit = 10): Promise<AvailablePlayer[]> {
    if (!this.o.trending) return [];
    const avail = await this.getAvailablePlayers({ limit: 50 });
    return avail
      .filter((p) => p.trendingAdds24h > 0)
      .sort((a, b) => b.trendingAdds24h - a.trendingAdds24h)
      .slice(0, limit);
  }

  async findPlayers(query: string, limit = 5): Promise<PlayerSearchResult[]> {
    const q = query.trim();
    if (!q) return [];
    const [found, teams] = await Promise.all([this.playersQuery(`search=${encodeURIComponent(q)};count=${limit}`), this.getTeams()]);
    const byKey = new Map<string, Team>();
    for (const t of teams) for (const p of [...t.starters, ...t.bench, ...t.reserve]) if (p.key) byKey.set(p.key, t);
    const nq = normName(q);
    return found
      .map((p) => {
        const t = p.key ? byKey.get(p.key) : undefined;
        const { ownership: _o, ...rest } = p;
        return { ...rest, ownedBy: t ? { teamId: t.id, teamName: t.name } : null };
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
    const [fc, teams, cur] = await Promise.all([
      this.memo("tx", () => this.o.transport.get(`league/${this.o.leagueKey}/transactions;types=add,drop,trade;count=40`)),
      this.getTeams(),
      this.week(),
    ]);
    const nameByKey = new Map(teams.map((t) => [t.key, t]));
    const { meta } = await this.raw();
    const start = Date.parse(meta.start_date ?? "");
    const weekOf = (ms: number) => (Number.isFinite(start) ? num(meta.start_week, 1) + Math.floor((ms - start) / (7 * 86_400_000)) : cur);
    const want = new Set(weeks);
    const out: Transaction[] = [];
    for (const raw of items((fc as any).league[1]?.transactions)) {
      const t = (raw as any).transaction;
      const m = merge(Array.isArray(t) ? t[0] : t);
      const at = num(m.timestamp) * 1000;
      const week = weekOf(at);
      if (want.size && !want.has(week)) continue;
      const byTeam = new Map<string, { teamId: string; teamName: string; adds: Player[]; drops: Player[] }>();
      const side = (key: string | undefined, name?: string) => {
        const team = key ? nameByKey.get(key) : undefined;
        const id = team?.id ?? key ?? "?";
        if (!byTeam.has(id)) byTeam.set(id, { teamId: id, teamName: team?.name ?? name ?? "?", adds: [], drops: [] });
        return byTeam.get(id)!;
      };
      for (const p of items(merge(t).players)) {
        const pm = (p as any).player;
        const player = this.toPlayer(Array.isArray(pm) ? pm[0] : pm);
        const tdRaw = Array.isArray(pm) ? merge(pm.slice(1)).transaction_data : undefined;
        const td = merge(tdRaw);
        if (td.type === "add" || td.type === "trade") side(td.destination_team_key, td.destination_team_name).adds.push(player);
        if (td.type === "drop" || td.type === "trade") side(td.source_team_key, td.source_team_name).drops.push(player);
      }
      const type = String(m.type ?? "");
      out.push({
        type: type === "trade" ? "trade" : type.includes("add") && /waiver/i.test(JSON.stringify(t)) ? "waiver" : "free_agent",
        status: m.status === "successful" ? "complete" : String(m.status ?? ""),
        week,
        at,
        teams: [...byTeam.values()],
        bid: m.faab_bid != null ? num(m.faab_bid) : null,
      });
    }
    return out.sort((a, b) => b.at - a.at);
  }

  // ---------- writes ----------

  /** The XML Yahoo expects for a move. Exported through describe() for dry runs and tests. */
  async moveRequest(move: Move): Promise<{ method: "POST" | "PUT"; path: string; xml: string }> {
    const teams = await this.getTeams();
    const myId = await this.myTeamId();
    const me = teams.find((t) => t.id === myId);
    if (!me?.key) throw new Error("Couldn't find your Yahoo team.");
    const keyOf = (p: Player) => {
      if (!p.key) throw new Error(`No Yahoo key for ${p.name}.`);
      return xmlEscape(p.key);
    };
    const wrap = (inner: string) => `<?xml version="1.0" encoding="UTF-8"?><fantasy_content>${inner}</fantasy_content>`;
    if (move.kind === "add_drop") {
      const adds = move.add.map(
        (p) =>
          `<player><player_key>${keyOf(p)}</player_key><transaction_data><type>add</type><destination_team_key>${xmlEscape(me.key!)}</destination_team_key></transaction_data></player>`,
      );
      const drops = move.drop.map(
        (p) =>
          `<player><player_key>${keyOf(p)}</player_key><transaction_data><type>drop</type><source_team_key>${xmlEscape(me.key!)}</source_team_key></transaction_data></player>`,
      );
      if (adds.length > 1 || drops.length > 1) throw new Error("Yahoo takes one add and one drop per move. Line them up one at a time.");
      const type = adds.length && drops.length ? "add/drop" : adds.length ? "add" : "drop";
      const bid = move.faabBid != null && adds.length ? `<faab_bid>${Math.max(0, Math.round(move.faabBid))}</faab_bid>` : "";
      const body = type === "add/drop" ? `<players>${adds[0]}${drops[0]}</players>` : (adds[0] ?? drops[0]);
      return { method: "POST", path: `league/${this.o.leagueKey}/transactions`, xml: wrap(`<transaction><type>${type}</type>${bid}${body}</transaction>`) };
    }
    if (move.kind === "trade") {
      const them = teams.find((t) => t.id === move.partnerTeamId);
      if (!them?.key) throw new Error(`Couldn't find ${move.partnerName} on Yahoo.`);
      const line = (p: Player, from: string, to: string) =>
        `<player><player_key>${keyOf(p)}</player_key><transaction_data><type>pending_trade</type><source_team_key>${xmlEscape(from)}</source_team_key><destination_team_key>${xmlEscape(to)}</destination_team_key></transaction_data></player>`;
      const players = [...move.give.map((p) => line(p, me.key!, them.key!)), ...move.get.map((p) => line(p, them.key!, me.key!))].join("");
      const note = move.note ? `<trade_note>${xmlEscape(move.note.slice(0, 500))}</trade_note>` : "";
      return {
        method: "POST",
        path: `league/${this.o.leagueKey}/transactions`,
        xml: wrap(
          `<transaction><type>pending_trade</type><trader_team_key>${xmlEscape(me.key)}</trader_team_key><tradee_team_key>${xmlEscape(them.key)}</tradee_team_key>${note}<players>${players}</players></transaction>`,
        ),
      };
    }
    // lineup
    const lines = move.changes.map((c) => {
      const pos = TO_YAHOO_SLOT[c.to] ?? c.to;
      return `<player><player_key>${keyOf(c.player)}</player_key><position>${xmlEscape(pos)}</position></player>`;
    });
    return {
      method: "PUT",
      path: `team/${me.key}/roster`,
      xml: wrap(`<roster><coverage_type>week</coverage_type><week>${move.week}</week><players>${lines.join("")}</players></roster>`),
    };
  }

  async execute(move: Move): Promise<MoveResult> {
    const req = await this.moveRequest(move);
    if (!this.o.liveMoves) {
      return {
        ok: false,
        message:
          "Live Yahoo moves are off (YAHOO_LIVE_MOVES isn't set), so nothing was sent. This is a dry run of exactly what would go to Yahoo.",
      };
    }
    const res = await this.o.transport.send(req.method, req.path, req.xml);
    this.refresh();
    const status = res.match(/<status>([^<]+)<\/status>/)?.[1];
    if (move.kind === "trade") return { ok: true, message: "Trade offer sent on Yahoo. They'll see it in their Yahoo app." };
    if (move.kind === "lineup") return { ok: true, message: `Lineup saved on Yahoo for week ${move.week}.` };
    if (status === "pending") return { ok: true, message: "Waiver claim placed on Yahoo. It runs when waivers clear." };
    return { ok: true, message: "Done on Yahoo." };
  }
}
