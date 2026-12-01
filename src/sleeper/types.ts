// Raw JSON shapes returned by Sleeper's public API (https://docs.sleeper.com/).
// Only the fields this app uses are typed; Sleeper returns more.

export interface SleeperState {
  week: number;
  display_week: number;
  season: string;
  season_type: "pre" | "regular" | "post" | "off" | string;
  leg: number;
}

export interface SleeperUser {
  user_id: string;
  username?: string;
  display_name: string;
  avatar: string | null;
  metadata?: { team_name?: string } & Record<string, unknown>;
}

export interface SleeperLeague {
  league_id: string;
  name: string;
  season: string;
  status: "pre_draft" | "drafting" | "in_season" | "complete" | string;
  sport: string;
  total_rosters: number;
  roster_positions: string[];
  scoring_settings: Record<string, number>;
  settings: Record<string, number | null> & {
    playoff_week_start?: number;
    waiver_type?: number; // 2 = FAAB
    waiver_budget?: number;
    num_teams?: number;
  };
  previous_league_id?: string | null;
  draft_id?: string;
}

export interface SleeperRoster {
  roster_id: number;
  owner_id: string | null;
  co_owners?: string[] | null;
  league_id: string;
  players: string[] | null;
  starters: string[] | null;
  reserve: string[] | null;
  taxi: string[] | null;
  settings: {
    wins: number;
    losses: number;
    ties: number;
    fpts?: number;
    fpts_decimal?: number;
    fpts_against?: number;
    fpts_against_decimal?: number;
    waiver_position?: number;
    waiver_budget_used?: number;
  } & Record<string, number | undefined>;
  metadata?: Record<string, string> | null;
}

export interface SleeperMatchup {
  roster_id: number;
  matchup_id: number | null;
  points: number;
  starters: string[];
  starters_points?: number[];
  players: string[];
  players_points?: Record<string, number>;
}

export interface SleeperPlayer {
  player_id: string;
  full_name?: string;
  first_name?: string;
  last_name?: string;
  position?: string | null;
  fantasy_positions?: string[] | null;
  team?: string | null;
  status?: string | null;
  injury_status?: string | null;
  age?: number | null;
  years_exp?: number | null;
  search_rank?: number | null;
  active?: boolean;
}

export type SleeperPlayersMap = Record<string, SleeperPlayer>;

export interface SleeperTrendingPlayer {
  player_id: string;
  count: number;
}

export interface SleeperTransaction {
  transaction_id: string;
  type: "waiver" | "free_agent" | "trade" | string;
  status: "complete" | "failed" | string;
  roster_ids: number[];
  adds: Record<string, number> | null;
  drops: Record<string, number> | null;
  created: number;
  status_updated: number;
  settings?: { waiver_bid?: number } | null;
  leg: number;
}
