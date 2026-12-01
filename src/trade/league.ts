import * as sleeper from "../sleeper/client.js";
import type { SleeperLeague, SleeperPlayersMap, SleeperRoster, SleeperUser } from "../sleeper/types.js";
import { fetchValues, type ValueEntry } from "./values.js";
import type { LeagueContext, LeagueSettings, Player, Team } from "./types.js";

const NON_STARTING = new Set(["BN", "IR", "TAXI"]);

export function parseSettings(league: SleeperLeague): LeagueSettings {
  const slots = league.roster_positions.filter((p) => !NON_STARTING.has(p));
  const qbSlots = slots.filter((s) => s === "QB").length;
  return {
    leagueId: league.league_id,
    name: league.name,
    season: league.season,
    slots,
    numTeams: league.total_rosters,
    superflex: slots.includes("SUPER_FLEX") || qbSlots >= 2,
    ppr: league.scoring_settings?.rec ?? 0,
    // Sleeper settings.type: 0 redraft, 1 keeper, 2 dynasty
    dynasty: (league.settings?.type ?? 0) === 2,
    tradeDeadlineWeek: league.settings?.trade_deadline ?? null,
    playoffWeekStart: league.settings?.playoff_week_start ?? null,
    scoring: league.scoring_settings ?? {},
    playoffTeams: league.settings?.playoff_teams ?? null,
    playoffRoundType: league.settings?.playoff_round_type ?? null,
  };
}

/** Pure builder so tests can run without the network. */
export function buildContext(
  league: SleeperLeague,
  rosters: SleeperRoster[],
  users: SleeperUser[],
  players: SleeperPlayersMap,
  values: Map<string, ValueEntry>,
): LeagueContext {
  const settings = parseSettings(league);
  const userById = new Map(users.map((u) => [u.user_id, u]));

  const teams: Team[] = rosters.map((r) => {
    const u = r.owner_id ? userById.get(r.owner_id) : undefined;
    const ownerName = u?.display_name ?? `Team ${r.roster_id}`;
    const ids = r.players ?? [];
    return {
      rosterId: r.roster_id,
      ownerId: r.owner_id,
      ownerName,
      name: u?.metadata?.team_name || ownerName,
      wins: r.settings?.wins ?? 0,
      losses: r.settings?.losses ?? 0,
      players: ids.map((id) => toPlayer(id, players, values)),
    };
  });

  return { settings, teams };
}

function toPlayer(id: string, players: SleeperPlayersMap, values: Map<string, ValueEntry>): Player {
  const p = players[id];
  const v = values.get(id);
  const position = p?.position ?? v?.position ?? (isNaN(Number(id)) ? "DEF" : "?");
  const name =
    p?.full_name ?? ([p?.first_name, p?.last_name].filter(Boolean).join(" ") || v?.name || id);
  return {
    id,
    name,
    position,
    nflTeam: p?.team ?? v?.team ?? null,
    age: p?.age ?? v?.age ?? null,
    injury: p?.injury_status ?? null,
    value: v?.value ?? 0,
    trend30Day: v?.trend30Day ?? 0,
  };
}

export async function loadLeague(leagueId: string): Promise<LeagueContext> {
  const league = await sleeper.getLeague(leagueId);
  if (!league) throw new Error(`League ${leagueId} not found on Sleeper`);
  const settings = parseSettings(league);
  const [rosters, users, players, values] = await Promise.all([
    sleeper.getRosters(leagueId),
    sleeper.getUsers(leagueId),
    sleeper.getPlayers(),
    fetchValues({
      dynasty: settings.dynasty,
      numQbs: settings.superflex ? 2 : 1,
      numTeams: settings.numTeams,
      ppr: settings.ppr,
    }),
  ]);
  return buildContext(league, rosters, users, players, values);
}
