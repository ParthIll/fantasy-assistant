// Sleeper league connection: finds the user's league by username (and league name),
// and wraps it as a LeagueConnection for the shared loader in platform/league.ts.
import { getUser } from "../sleeper/client.js";
import { findLeaguesForUsername, SleeperProvider } from "../sleeper/provider.js";
import * as sleeper from "../sleeper/client.js";
import { LeagueLoader, type LeagueConnection } from "../platform/league.js";
import { parseSettings } from "../trade/league.js";

export interface LeagueConfig {
  username: string;
  leagueId?: string;
  leagueName?: string;
}

export async function sleeperConnection(cfg: LeagueConfig): Promise<LeagueConnection> {
  const user = await getUser(cfg.username);
  if (!user) throw new Error(`No Sleeper user named "${cfg.username}"`);
  let leagueId = cfg.leagueId;
  if (!leagueId) {
    const { leagues } = await findLeaguesForUsername(cfg.username);
    if (!leagues.length) throw new Error(`${cfg.username} has no Sleeper NFL leagues this season`);
    const want = cfg.leagueName?.toLowerCase().trim();
    const match = want
      ? leagues.find((l) => l.name.toLowerCase().trim() === want) ?? leagues.find((l) => l.name.toLowerCase().includes(want))
      : leagues[0];
    if (!match) throw new Error(`No league named "${cfg.leagueName}". Found: ${leagues.map((l) => l.name).join(", ")}`);
    leagueId = match.league_id;
  }
  const provider = new SleeperProvider(leagueId);
  const id = leagueId;
  return {
    provider,
    settings: async () => {
      const l = await sleeper.getLeague(id);
      if (!l) throw new Error(`League ${id} not found on Sleeper`);
      return parseSettings(l);
    },
    myTeamId: async () => (await provider.teamForUser(user.user_id))?.id ?? null,
  };
}

/** The Sleeper league as a loader (kept under its old name for the CLI and tests). */
export class MyLeague extends LeagueLoader {
  constructor(cfg: LeagueConfig) {
    super(() => sleeperConnection(cfg));
  }
}
