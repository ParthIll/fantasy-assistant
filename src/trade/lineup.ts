import type { LeagueSettings, Player, Team, TeamStrength } from "./types.js";

// Which positions can fill each Sleeper starting slot.
export const SLOT_ELIGIBILITY: Record<string, string[]> = {
  QB: ["QB"],
  RB: ["RB"],
  WR: ["WR"],
  TE: ["TE"],
  K: ["K"],
  DEF: ["DEF"],
  FLEX: ["RB", "WR", "TE"],
  WRRB_FLEX: ["RB", "WR"],
  REC_FLEX: ["WR", "TE"],
  SUPER_FLEX: ["QB", "RB", "WR", "TE"],
  IDP_FLEX: ["DL", "LB", "DB"],
  DL: ["DL"],
  LB: ["LB"],
  DB: ["DB"],
};

// Players we treat as unavailable for the lineup (rest-of-season view).
const UNAVAILABLE = new Set(["IR", "PUP", "Sus", "NFI"]);

// GUESS: bench players are worth a fraction of a starter, for bye weeks and injuries.
// The first backup at each position counts most.
export const BENCH_WEIGHTS = [0.25, 0.12, 0.05];

/**
 * Best legal lineup by value. Fills the most restrictive slots first (fewest eligible
 * positions), each with the best remaining eligible player. For standard Sleeper slot
 * sets this greedy order gives the optimal lineup.
 */
export function bestLineup(players: Player[], slots: string[]): { starters: Player[]; filled: (Player | null)[] } {
  const pool = players
    .filter((p) => !(p.injury && UNAVAILABLE.has(p.injury)))
    .sort((a, b) => b.value - a.value);
  const used = new Set<string>();
  const order = slots
    .map((s, i) => ({ s, i, n: (SLOT_ELIGIBILITY[s] ?? [s]).length }))
    .sort((a, b) => a.n - b.n);
  const filled: (Player | null)[] = new Array(slots.length).fill(null);
  for (const { s, i } of order) {
    const elig = SLOT_ELIGIBILITY[s] ?? [s];
    const pick = pool.find((p) => !used.has(p.id) && elig.includes(p.position));
    if (pick) {
      used.add(pick.id);
      filled[i] = pick;
    }
  }
  return { starters: filled.filter((p): p is Player => p !== null), filled };
}

export function teamStrength(team: Pick<Team, "rosterId" | "players">, settings: LeagueSettings): TeamStrength {
  const { starters } = bestLineup(team.players, settings.slots);
  const starterIds = new Set(starters.map((p) => p.id));
  const starterValue = sum(starters.map((p) => p.value));

  const byPosition: Record<string, number> = {};
  for (const p of starters) byPosition[p.position] = (byPosition[p.position] ?? 0) + p.value;

  // Depth: best bench players at each skill position, weighted.
  let benchValue = 0;
  for (const pos of ["QB", "RB", "WR", "TE"]) {
    const bench = team.players
      .filter((p) => p.position === pos && !starterIds.has(p.id))
      .sort((a, b) => b.value - a.value);
    bench.forEach((p, i) => (benchValue += p.value * (BENCH_WEIGHTS[i] ?? 0)));
  }
  return {
    rosterId: team.rosterId,
    starterValue,
    benchValue,
    total: starterValue + benchValue,
    byPosition,
    starters,
  };
}

export const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
