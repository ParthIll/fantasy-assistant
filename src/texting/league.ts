// Loads "my league" once and keeps it fresh: the read-only Sleeper provider for
// lookups plus the trade context (rosters with market values) for trade math.
import { getUser } from "../sleeper/client.js";
import { findLeaguesForUsername, SleeperProvider } from "../sleeper/provider.js";
import { loadLeague } from "../trade/league.js";
import type { LeagueState } from "../ai/tools.js";

export interface LeagueConfig {
  username: string;
  leagueId?: string;
  leagueName?: string;
}

const REFRESH_MS = 10 * 60 * 1000;

export class MyLeague {
  private state: LeagueState | null = null;
  private loadedAt = 0;
  private loading: Promise<LeagueState> | null = null;

  constructor(private cfg: LeagueConfig) {}

  /** Current league data, reloaded at most every 10 minutes (or when forced). */
  async get(force = false): Promise<LeagueState> {
    if (this.state && !force && Date.now() - this.loadedAt < REFRESH_MS) return this.state;
    if (!this.loading) {
      this.loading = this.load()
        .then((s) => {
          this.state = s;
          this.loadedAt = Date.now();
          return s;
        })
        .finally(() => {
          this.loading = null;
        });
    }
    // Serve slightly stale data rather than block if a refresh fails.
    try {
      return await this.loading;
    } catch (e) {
      if (this.state) return this.state;
      throw e;
    }
  }

  /** Last loaded state, for synchronous use inside AI tools after get() has run. */
  current(): LeagueState {
    if (!this.state) throw new Error("League not loaded yet");
    return this.state;
  }

  private async load(): Promise<LeagueState> {
    const user = await getUser(this.cfg.username);
    if (!user) throw new Error(`No Sleeper user named "${this.cfg.username}"`);
    let leagueId = this.cfg.leagueId;
    if (!leagueId) {
      const { leagues } = await findLeaguesForUsername(this.cfg.username);
      if (!leagues.length) throw new Error(`${this.cfg.username} has no Sleeper NFL leagues this season`);
      const want = this.cfg.leagueName?.toLowerCase().trim();
      const match = want
        ? leagues.find((l) => l.name.toLowerCase().trim() === want) ?? leagues.find((l) => l.name.toLowerCase().includes(want))
        : leagues[0];
      if (!match) throw new Error(`No league named "${this.cfg.leagueName}". Found: ${leagues.map((l) => l.name).join(", ")}`);
      leagueId = match.league_id;
    }
    const provider = new SleeperProvider(leagueId);
    const [myTeam, ctx] = await Promise.all([provider.teamForUser(user.user_id), loadLeague(leagueId)]);
    const mine = ctx.teams.find((t) => t.ownerId === user.user_id);
    if (!mine) throw new Error(`${this.cfg.username} has no team in league ${leagueId}`);
    return { provider, myTeam, ctx, myRosterId: mine.rosterId };
  }
}
