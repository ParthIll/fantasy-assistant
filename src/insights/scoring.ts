// Fantasy points from a stat line under the league's own scoring settings.
// Sleeper names stats and scoring settings with the same keys (rec, rec_yd, pass_td,
// bonus_rec_te ...), so league points are just the dot product of the two.

export type Scoring = Record<string, number>;

export function fantasyPoints(stats: Record<string, number>, scoring: Scoring): number {
  const keys = Object.keys(scoring);
  if (!keys.length) {
    // No scoring settings: fall back to Sleeper's precomputed PPR total.
    return stats.pts_ppr ?? 0;
  }
  let pts = 0;
  for (const k of keys) {
    const v = stats[k];
    if (typeof v === "number" && Number.isFinite(v)) pts += v * scoring[k];
  }
  return pts;
}

/** Defaults Sleeper uses for a standard PPR league, for tests and fallbacks. */
export const PPR_SCORING: Scoring = {
  pass_yd: 0.04,
  pass_td: 4,
  pass_int: -1,
  pass_2pt: 2,
  rush_yd: 0.1,
  rush_td: 6,
  rush_2pt: 2,
  rec: 1,
  rec_yd: 0.1,
  rec_td: 6,
  rec_2pt: 2,
  fum_lost: -2,
};
