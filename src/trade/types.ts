export type Position = "QB" | "RB" | "WR" | "TE" | "K" | "DEF";

export interface Player {
  id: string; // Sleeper player_id
  name: string;
  position: Position | string;
  nflTeam: string | null;
  age: number | null;
  injury: string | null; // Sleeper injury_status, e.g. "Questionable", "Out", "IR"
  value: number; // market trade value (FantasyCalc scale, ~0 to ~11000)
}

export interface Team {
  rosterId: number;
  ownerId: string | null;
  name: string; // team name or owner display name
  ownerName: string;
  players: Player[];
  wins: number;
  losses: number;
}

export interface LeagueSettings {
  leagueId: string;
  name: string;
  season: string;
  slots: string[]; // starting slots only, e.g. ["QB","RB","RB","WR","WR","TE","FLEX","SUPER_FLEX"]
  numTeams: number;
  superflex: boolean;
  ppr: number; // points per reception (0, 0.5, 1)
  dynasty: boolean;
  tradeDeadlineWeek: number | null; // Sleeper settings.trade_deadline (99 = none)
  playoffWeekStart: number | null;
}

export interface LeagueContext {
  settings: LeagueSettings;
  teams: Team[];
}

export interface TeamStrength {
  rosterId: number;
  starterValue: number; // sum of values of the best legal lineup
  benchValue: number; // depth credit (see lineup.ts)
  total: number;
  byPosition: Record<string, number>; // starter value by position
  starters: Player[];
}

export interface Trade {
  myRosterId: number;
  partnerRosterId: number;
  partnerName: string;
  give: Player[];
  get: Player[];
  myGain: number; // change in my team score (lineup + depth)
  theirGain: number; // change in their team score
  giveValue: number; // raw market value I send
  getValue: number; // raw market value I receive
  fairness: number; // 0..1, 1 = even by market value (with consolidation premium)
  score: number;
  reasons: string[];
}
