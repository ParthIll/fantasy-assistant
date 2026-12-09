// Platform-neutral models. Sleeper, Yahoo and ESPN providers all implement the same
// LeagueProvider interface so the assistant, trade finder and texting layers never
// touch platform JSON.
//
// Player ids: every provider reports players by their SLEEPER player id when it can
// map them (Yahoo and ESPN ids are mapped with the DynastyProcess id table), because
// trade values and projections are keyed by Sleeper ids. The platform's own id lives
// in `key`, which is what write actions (Yahoo) send back to the platform.

export type Platform = "sleeper" | "espn" | "yahoo";

export interface Player {
  id: string;
  name: string;
  position: string; // QB, RB, WR, TE, K, DEF, ...
  team: string | null; // NFL team abbreviation, null for free agents
  injuryStatus: string | null;
  age: number | null;
  /** The platform's own player key (Yahoo "nfl.p.12345", ESPN "4241389"). Absent on Sleeper. */
  key?: string;
  /** Lineup slot the player sits in right now (QB, RB, WR, TE, FLEX, SUPER_FLEX, K, DEF, BN, IR). */
  slot?: string;
  /** Slots the platform lets this player fill, in Sleeper slot names. */
  eligibleSlots?: string[];
}

export interface Team {
  id: string; // platform roster/team id, as a string (a number for every platform)
  /** The platform's own team key (Yahoo "nfl.l.123.t.4"). Absent on Sleeper and ESPN. */
  key?: string;
  name: string; // team name if set, else owner display name
  ownerName: string;
  ownerId: string | null;
  wins: number;
  losses: number;
  ties: number;
  pointsFor: number;
  pointsAgainst: number;
  starters: Player[];
  bench: Player[];
  reserve: Player[]; // IR
  taxi: Player[];
  waiverPosition: number | null;
  faabRemaining: number | null;
}

export interface Standing {
  rank: number;
  teamId: string;
  teamName: string;
  wins: number;
  losses: number;
  ties: number;
  pointsFor: number;
  pointsAgainst: number;
}

export interface MatchupSide {
  teamId: string;
  teamName: string;
  points: number;
  starters: { player: Player; points: number | null }[];
}

export interface Matchup {
  week: number;
  matchupId: number;
  home: MatchupSide;
  away: MatchupSide | null; // null for a bye
}

export interface LeagueInfo {
  platform: Platform;
  id: string;
  name: string;
  season: string;
  status: string;
  numTeams: number;
  rosterPositions: string[];
  scoringType: "ppr" | "half_ppr" | "standard" | "custom";
  usesFaab: boolean;
  faabBudget: number | null;
  playoffWeekStart: number | null;
  currentWeek: number;
}

export interface PlayerSearchResult extends Player {
  ownedBy: { teamId: string; teamName: string } | null;
}

export interface AvailablePlayer extends Player {
  trendingAdds24h: number;
  rank: number | null; // platform's overall rank; lower is better
}

export interface Transaction {
  type: "waiver" | "free_agent" | "trade" | string;
  status: "complete" | "failed" | string;
  week: number;
  at: number; // ms timestamp when it was processed
  teams: { teamId: string; teamName: string; adds: Player[]; drops: Player[] }[];
  bid: number | null;
}

/** A move the user confirmed in the app. Players carry their platform keys. */
export type Move =
  | { kind: "add_drop"; add: Player[]; drop: Player[]; faabBid?: number | null }
  | { kind: "trade"; partnerTeamId: string; partnerName: string; give: Player[]; get: Player[]; note?: string }
  | { kind: "lineup"; week: number; changes: { player: Player; from: string; to: string }[] };

export interface MoveResult {
  /** true when the platform accepted the move. */
  ok: boolean;
  /** What happened, for the user ("Claim submitted for Jaylen Warren"). */
  message: string;
}

export interface ProviderCapabilities {
  /** Can submit add/drop, trades and lineup changes through an API (Yahoo). */
  writes: boolean;
}

export interface LeagueProvider {
  readonly platform: Platform;
  readonly capabilities: ProviderCapabilities;
  getLeague(): Promise<LeagueInfo>;
  getTeams(): Promise<Team[]>;
  getStandings(): Promise<Standing[]>;
  getMatchups(week?: number): Promise<Matchup[]>;
  /** Unrostered players, best first. IR/suspended players are left out unless includeInjured. */
  getAvailablePlayers(opts?: {
    position?: string;
    limit?: number;
    includeInjured?: boolean;
  }): Promise<AvailablePlayer[]>;
  findPlayers(query: string, limit?: number): Promise<PlayerSearchResult[]>;
  /** Match a team by team name or owner name, case-insensitive, partial ok. */
  findTeam(query: string): Promise<Team | null>;
  /** Processed moves (complete or failed) for these weeks, newest first. */
  getTransactions(weeks: number[]): Promise<Transaction[]>;
  /** Free agents most added across the platform right now (empty if the platform doesn't say). */
  getTrendingAvailable(limit?: number): Promise<AvailablePlayer[]>;
  /** Drop cached data so the next call refetches. */
  refresh(): void;
  /** Web page for the league in the platform's own site or app. */
  leagueUrl(): string;
  /** Submit a confirmed move. Only on providers with capabilities.writes. */
  execute?(move: Move): Promise<MoveResult>;
}
