// Builds every league the config sets up (Sleeper, Yahoo, ESPN) into one LeagueHub.
import type { AppConfig } from "../config.js";
import { EspnClient, EspnProvider, espnConnection } from "../espn/provider.js";
import { platformIdMaps } from "../insights/sources.js";
import { getPlayers, getTrending } from "../sleeper/client.js";
import { sleeperConnection } from "../texting/league.js";
import { YahooClient } from "../yahoo/client.js";
import { yahooConnection } from "../yahoo/league.js";
import { TokenStore, type YahooAppConfig } from "../yahoo/oauth.js";
import { IdMapper } from "./ids.js";
import { LeagueHub, LeagueLoader, type HubEntry } from "./league.js";

export interface Leagues {
  hub: LeagueHub;
  /** Present when Yahoo is set up: used by the sign-in routes. */
  yahoo: { app: YahooAppConfig; tokens: TokenStore } | null;
}

async function sleeperTrending(): Promise<Map<string, number>> {
  const list = await getTrending("add", { lookbackHours: 24, limit: 100 });
  return new Map(list.map((t) => [t.player_id, t.count]));
}

export function yahooRedirectUri(publicUrl: string | null): string {
  return publicUrl ? `${publicUrl}/auth/yahoo/callback` : "oob";
}

export function buildLeagues(cfg: AppConfig): Leagues {
  const entries: HubEntry[] = [];
  if (cfg.sleeperUsername) {
    const u = cfg.sleeperUsername;
    entries.push({
      id: "sleeper",
      label: `Sleeper${cfg.sleeperLeagueName ? ` (${cfg.sleeperLeagueName})` : ""}`,
      loader: new LeagueLoader(() => sleeperConnection({ username: u, leagueId: cfg.sleeperLeagueId, leagueName: cfg.sleeperLeagueName })),
    });
  }

  let yahoo: Leagues["yahoo"] = null;
  if (cfg.yahoo) {
    const y = cfg.yahoo;
    const app: YahooAppConfig = { clientId: y.clientId, clientSecret: y.clientSecret, redirectUri: yahooRedirectUri(cfg.publicUrl) };
    const tokens = new TokenStore(app, { envRefreshToken: y.refreshToken });
    yahoo = { app, tokens };
    const client = new YahooClient(tokens);
    entries.push({
      id: "yahoo",
      label: `Yahoo${y.leagueName ? ` (${y.leagueName})` : ""}${y.liveMoves ? "" : ", moves are dry runs"}`,
      loader: new LeagueLoader(() => yahooConnection(client, { leagueId: y.leagueId, leagueName: y.leagueName, liveMoves: y.liveMoves })),
    });
  }

  if (cfg.espn) {
    const e = cfg.espn;
    entries.push({
      id: "espn",
      label: "ESPN (read-only)",
      loader: new LeagueLoader(async () => {
        const [table, players] = await Promise.all([
          platformIdMaps().then((m) => m.espn).catch(() => ({})),
          getPlayers().catch(() => ({})),
        ]);
        const provider = new EspnProvider({
          cfg: e,
          transport: new EspnClient(e),
          ids: new IdMapper("espn", table, players),
          trending: sleeperTrending,
        });
        return espnConnection(provider, e.team);
      }),
    });
  }

  return { hub: new LeagueHub(entries, cfg.defaultLeague as any), yahoo };
}
