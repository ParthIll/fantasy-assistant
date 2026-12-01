// A made-up 12-team PPR league built from a real FantasyCalc value snapshot.
// Rosters come from a seeded draft where each team over-drafts one position,
// so teams end up with real needs and surpluses to trade around.
import { readFileSync } from "node:fs";
import { buildContext } from "../src/trade/league.js";
import { parseValues } from "../src/trade/values.js";
import type { SleeperLeague, SleeperPlayersMap, SleeperRoster, SleeperUser } from "../src/sleeper/types.js";
import type { LeagueContext } from "../src/trade/types.js";

const rows = JSON.parse(readFileSync(new URL("./fixtures/fantasycalc-redraft-1qb-ppr.json", import.meta.url), "utf8"));

const BIAS = ["RB", "WR", "QB", "TE", "RB", "WR", "WR", "RB", "QB", "TE", "WR", "RB"];
const ROSTER_POSITIONS = ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "FLEX", ...Array(7).fill("BN")];

function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
}

export function fixtureLeague(): LeagueContext {
  const values = parseValues(rows);
  const available = [...values.values()].sort((a, b) => b.value - a.value);
  const rand = rng(42);
  const rosters: string[][] = Array.from({ length: 12 }, () => []);
  for (let round = 0; round < 15; round++) {
    const order = round % 2 === 0 ? [...Array(12).keys()] : [...Array(12).keys()].reverse();
    for (const t of order) {
      const counts: Record<string, number> = {};
      for (const id of rosters[t]) counts[values.get(id)!.position] = (counts[values.get(id)!.position] ?? 0) + 1;
      const cap: Record<string, number> = { QB: 2, RB: 5, WR: 6, TE: 2 };
      cap[BIAS[t]] += 2;
      // Take one of the best 3 available that fits, with the team's favorite position preferred.
      const fits = available.filter((p) => (counts[p.position] ?? 0) < cap[p.position]).slice(0, 4);
      const fav = fits.find((p) => p.position === BIAS[t] && rand() < 0.6);
      const pick = fav ?? fits[Math.floor(rand() * Math.min(2, fits.length))];
      rosters[t].push(pick.sleeperId);
      available.splice(available.indexOf(pick), 1);
    }
  }

  const league = {
    league_id: "fixture",
    name: "Fixture League",
    season: "2026",
    status: "in_season",
    sport: "nfl",
    total_rosters: 12,
    roster_positions: ROSTER_POSITIONS,
    scoring_settings: { rec: 1 },
    settings: { type: 0 },
  } as unknown as SleeperLeague;
  const users = rosters.map((_, i) => ({ user_id: `u${i + 1}`, display_name: `Owner${i + 1}`, avatar: null })) as SleeperUser[];
  const sRosters = rosters.map((players, i) => ({
    roster_id: i + 1,
    owner_id: `u${i + 1}`,
    league_id: "fixture",
    players,
    starters: [],
    reserve: null,
    taxi: null,
    settings: { wins: 0, losses: 0, ties: 0 },
  })) as SleeperRoster[];
  const players: SleeperPlayersMap = {};
  for (const v of values.values())
    players[v.sleeperId] = { player_id: v.sleeperId, full_name: v.name, position: v.position, team: v.team, age: v.age };
  return buildContext(league, sRosters, users, players, values);
}
