export type Position = "QB" | "RB" | "WR" | "TE" | "K" | "DEF";

export interface Player {
  id: string; // Sleeper player_id
  name: string;
  position: Position | string;
  nflTeam: string | null;
  age: number | null;
  injury: string | null; // Sleeper injury_status, e.g. "Questionable", "Out", "IR"
  value: number; // market trade value (FantasyCalc scale, ~0 to ~11000)
  trend30Day?: number; // FantasyCalc 30-day value change
  key?: string; // the platform's own player key (Yahoo/ESPN), for write actions
}

export interface Team {
  rosterId: number;
  key?: string; // the platform's own team key (Yahoo team_key)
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
  scoring?: Record<string, number>; // Sleeper scoring_settings
  playoffTeams?: number | null;
  playoffRoundType?: number | null; // Sleeper playoff_round_type: 0 one week per round, 1 two-week final, 2 two weeks each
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
  /** Projected-points view (present when matchup/projection data loaded). */
  outlook?: TradeOutlook;
}

export interface SidePoints {
  /** Change in projected starting-lineup points over the remaining regular-season weeks. */
  regular: number;
  /** Change over the fantasy playoff weeks. */
  playoffs: number;
  /** Weighted change per week (playoff weeks count extra for contenders). */
  perWeek: number;
  /** Combined score in market-value units: blends value gain and projected points. */
  edge: number;
}

export interface TradeOutlook {
  me: SidePoints;
  them: SidePoints;
  notes: string[];
}
