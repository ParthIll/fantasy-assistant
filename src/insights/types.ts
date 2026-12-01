// Shared shapes for the matchup / projection layer. Everything is keyed by Sleeper
// player_id and Sleeper team abbreviations (LAR, JAX, WAS, LV ...).

export const SKILL_POSITIONS = ["QB", "RB", "WR", "TE"] as const;
export type SkillPosition = (typeof SKILL_POSITIONS)[number];

/** One player's box score for one game, with stats named the way Sleeper scoring_settings names them. */
export interface StatLine {
  playerId: string;
  week: number;
  pos: string;
  team: string | null;
  opp: string | null;
  stats: Record<string, number>;
}

/** One player's projected stat line for one week (Sleeper's projections already include the matchup). */
export interface Projection {
  playerId: string;
  week: number;
  team: string | null;
  opp: string | null;
  stats: Record<string, number>;
}

export interface Game {
  week: number;
  home: string;
  away: string;
}

export type SourceName = "sleeper" | "nflverse" | "none";

export interface SeasonData {
  season: string;
  /** Box scores for completed weeks. */
  stats: StatLine[];
  /** Full regular-season schedule. */
  schedule: Game[];
  /** Projections for the weeks still to play (may be empty if no source was reachable). */
  projections: Projection[];
  sources: { stats: SourceName; schedule: SourceName; projections: SourceName };
  /** Problems worth telling the user about (a source was down, etc.). */
  warnings: string[];
}
