// Lineup slot and injury names across platforms, translated to Sleeper's vocabulary,
// which the lineup math (trade/lineup.ts SLOT_ELIGIBILITY) uses everywhere.

/** Yahoo roster position -> Sleeper slot. */
export const YAHOO_SLOT: Record<string, string> = {
  QB: "QB",
  RB: "RB",
  WR: "WR",
  TE: "TE",
  K: "K",
  DEF: "DEF",
  "W/R/T": "FLEX",
  "W/R": "WRRB_FLEX",
  "W/T": "REC_FLEX",
  "Q/W/R/T": "SUPER_FLEX",
  BN: "BN",
  IR: "IR",
  DL: "DL",
  LB: "LB",
  DB: "DB",
  D: "IDP_FLEX",
};

/** Sleeper slot -> Yahoo roster position (for lineup changes). */
export const TO_YAHOO_SLOT: Record<string, string> = Object.fromEntries(Object.entries(YAHOO_SLOT).map(([y, s]) => [s, y]));

/** ESPN lineupSlotId -> Sleeper slot. */
export const ESPN_SLOT: Record<number, string> = {
  0: "QB",
  2: "RB",
  3: "WRRB_FLEX",
  4: "WR",
  5: "REC_FLEX",
  6: "TE",
  7: "SUPER_FLEX",
  16: "DEF",
  17: "K",
  20: "BN",
  21: "IR",
  23: "FLEX",
};

/** ESPN defaultPositionId -> position. */
export const ESPN_POSITION: Record<number, string> = { 1: "QB", 2: "RB", 3: "WR", 4: "TE", 5: "K", 16: "DEF" };

/** ESPN proTeamId -> NFL abbreviation. */
export const ESPN_TEAM: Record<number, string> = {
  1: "ATL", 2: "BUF", 3: "CHI", 4: "CIN", 5: "CLE", 6: "DAL", 7: "DEN", 8: "DET", 9: "GB", 10: "TEN",
  11: "IND", 12: "KC", 13: "LV", 14: "LAR", 15: "MIA", 16: "MIN", 17: "NE", 18: "NO", 19: "NYG", 20: "NYJ",
  21: "PHI", 22: "ARI", 23: "PIT", 24: "LAC", 25: "SF", 26: "SEA", 27: "TB", 28: "WAS", 29: "CAR", 30: "JAX",
  33: "BAL", 34: "HOU",
};

/** Yahoo/ESPN injury codes -> the words Sleeper uses (Questionable, Out, IR ...). */
export function injuryWord(code: string | null | undefined): string | null {
  if (!code) return null;
  const c = code.trim().toUpperCase().replace(/\s+/g, "_");
  const map: Record<string, string | null> = {
    ACTIVE: null,
    NORMAL: null,
    Q: "Questionable",
    QUESTIONABLE: "Questionable",
    D: "Doubtful",
    DOUBTFUL: "Doubtful",
    O: "Out",
    OUT: "Out",
    NA: "Out",
    IR: "IR",
    INJURY_RESERVE: "IR",
    "IR-R": "IR",
    "PUP-P": "PUP",
    "PUP-R": "PUP",
    PUP: "PUP",
    SUSP: "Sus",
    SUSPENSION: "Sus",
    NFI: "NFI",
    "NFI-R": "NFI",
    DAY_TO_DAY: "Questionable",
  };
  return c in map ? map[c] : code;
}
