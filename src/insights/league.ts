// Builds Insights for a loaded league: fetches the season's data (Sleeper, nflverse
// fallback) and wires in the league's own scoring, lineup slots, rosters and playoff weeks.

import * as sleeper from "../sleeper/client.js";
import type { SleeperPlayersMap } from "../sleeper/types.js";
import type { LeagueContext } from "../trade/types.js";
import { buildInsights, playoffWeeksFor, type Insights, type PlayerMeta } from "./model.js";
import { loadSeasonData, normTeam, type TextFetcher } from "./sources.js";
import { PPR_SCORING } from "./scoring.js";
import type { SeasonData } from "./types.js";

const SKILL = new Set(["QB", "RB", "WR", "TE"]);

export function playerMetas(players: SleeperPlayersMap, ctx: LeagueContext): Record<string, PlayerMeta> {
  const out: Record<string, PlayerMeta> = {};
  for (const [id, p] of Object.entries(players)) {
    const pos = p.position ?? p.fantasy_positions?.[0];
    if (!pos || !SKILL.has(pos) || !p.team || p.active === false) continue;
    out[id] = {
      id,
      name: p.full_name ?? [p.first_name, p.last_name].filter(Boolean).join(" "),
      pos,
      team: normTeam(p.team),
      injury: p.injury_status ?? null,
    };
  }
  // Rostered players always count, even if Sleeper lists them without a team (e.g. released).
  for (const t of ctx.teams)
    for (const p of t.players)
      if (SKILL.has(p.position) && !out[p.id])
        out[p.id] = { id: p.id, name: p.name, pos: p.position, team: normTeam(p.nflTeam), injury: p.injury };
  return out;
}

export interface InsightsDeps {
  players: SleeperPlayersMap;
  /** Next week to be played (Sleeper state.week). */
  week: number;
  data?: SeasonData; // preloaded (tests)
  fetcher?: TextFetcher;
}

export function insightsFromData(ctx: LeagueContext, deps: InsightsDeps & { data: SeasonData }): Insights {
  const s = ctx.settings;
  const playoffWeeks = playoffWeeksFor(s.playoffWeekStart, s.playoffTeams, s.playoffRoundType ?? 0);
  return buildInsights({
    data: deps.data,
    scoring: s.scoring && Object.keys(s.scoring).length ? s.scoring : PPR_SCORING,
    currentWeek: deps.week,
    playoffWeeks,
    regularSeasonEnd: s.playoffWeekStart ? s.playoffWeekStart - 1 : 17,
    players: playerMetas(deps.players, ctx),
    rostered: new Set(ctx.teams.flatMap((t) => t.players.map((p) => p.id))),
    numTeams: s.numTeams,
    slots: s.slots,
  });
}

/** Loads everything and builds Insights. Never throws for a missing data source (see warnings). */
export async function loadInsights(ctx: LeagueContext, deps: Partial<InsightsDeps> = {}): Promise<Insights> {
  const [players, state] = await Promise.all([
    deps.players ? Promise.resolve(deps.players) : sleeper.getPlayers(),
    deps.week ? Promise.resolve(null) : sleeper.getState(),
  ]);
  const week = deps.week ?? Math.max(1, state?.week ?? 1);
  const s = ctx.settings;
  const playoffWeeks = playoffWeeksFor(s.playoffWeekStart, s.playoffTeams, s.playoffRoundType ?? 0);
  const lastWeek = Math.max(s.playoffWeekStart ? s.playoffWeekStart - 1 : 17, ...playoffWeeks);
  const data =
    deps.data ?? (await loadSeasonData({ season: s.season, currentWeek: week, lastWeek, fetcher: deps.fetcher }));
  return insightsFromData(ctx, { players, week, data });
}
