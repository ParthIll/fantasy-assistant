// Platform-neutral models. Sleeper is the first provider; ESPN and Yahoo
// providers should implement the same LeagueProvider interface so the
// assistant, trade finder and texting layers never touch platform JSON.

export type Platform = "sleeper" | "espn" | "yahoo";

export interface Player {
  id: string;
  name: string;
  position: string; // QB, RB, WR, TE, K, DEF, ...
  team: string | null; // NFL team abbreviation, null for free agents
  injuryStatus: string | null;
  age: number | null;
}

export interface Team {
  id: string; // platform roster/team id, as a string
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

export interface LeagueProvider {
  readonly platform: Platform;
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
}
