// Finds the user's Yahoo league and wraps it as a LeagueConnection.
import { platformIdMaps } from "../insights/sources.js";
import type { LeagueConnection } from "../platform/league.js";
import { IdMapper } from "../platform/ids.js";
import { getPlayers, getTrending } from "../sleeper/client.js";
import type { YahooTransport } from "./client.js";
import { items, merge } from "./json.js";
import { YahooProvider } from "./provider.js";

export interface YahooLeagueConfig {
  /** League id ("123456") or full key ("449.l.123456"). */
  leagueId?: string | null;
  leagueName?: string | null;
  liveMoves: boolean;
}

export interface YahooLeagueSummary {
  key: string;
  id: string;
  name: string;
  season: string;
}

/** The signed-in user's NFL leagues, newest season first. */
export async function yahooLeagues(t: YahooTransport): Promise<YahooLeagueSummary[]> {
  const fc = await t.get("users;use_login=1/games;game_keys=nfl/leagues");
  const user = fc.users?.["0"]?.user;
  const out: YahooLeagueSummary[] = [];
  for (const g of items(user?.[1]?.games)) {
    const game = (g as any).game;
    const season = String(merge(game?.[0]).season ?? "");
    for (const l of items(game?.[1]?.leagues)) {
      const m = merge((l as any).league);
      out.push({ key: m.league_key, id: String(m.league_id), name: m.name, season: String(m.season ?? season) });
    }
  }
  return out.sort((a, b) => Number(b.season) - Number(a.season));
}

/** Picks a league by id/key, then name, else the newest. */
export function pickLeague(leagues: YahooLeagueSummary[], cfg: { leagueId?: string | null; leagueName?: string | null }) {
  if (!leagues.length) throw new Error("This Yahoo account has no NFL leagues.");
  const newest = leagues[0].season;
  if (cfg.leagueId) {
    const id = cfg.leagueId.includes(".l.") ? cfg.leagueId.split(".l.")[1] : cfg.leagueId;
    const hit = leagues.find((l) => l.key === cfg.leagueId) ?? leagues.find((l) => l.id === id && l.season === newest) ?? leagues.find((l) => l.id === id);
    if (!hit) throw new Error(`No Yahoo league ${cfg.leagueId}. Found: ${leagues.map((l) => `${l.name} (${l.id})`).join(", ")}`);
    return hit;
  }
  const current = leagues.filter((l) => l.season === newest);
  const want = cfg.leagueName?.toLowerCase().trim();
  if (!want) return current[0];
  const hit = current.find((l) => l.name.toLowerCase().trim() === want) ?? current.find((l) => l.name.toLowerCase().includes(want));
  if (!hit) throw new Error(`No Yahoo league named "${cfg.leagueName}". Found: ${current.map((l) => l.name).join(", ")}`);
  return hit;
}

export interface YahooDeps {
  idTable?: () => Promise<Record<string, string>>;
  sleeperPlayers?: typeof getPlayers;
  trending?: () => Promise<Map<string, number>>;
}

/** Sleeper's fantasy-wide adds in the last day, keyed by Sleeper id. */
async function sleeperTrending(): Promise<Map<string, number>> {
  const list = await getTrending("add", { lookbackHours: 24, limit: 100 });
  return new Map(list.map((t) => [t.player_id, t.count]));
}

export async function yahooConnection(t: YahooTransport, cfg: YahooLeagueConfig, deps: YahooDeps = {}): Promise<LeagueConnection> {
  const league = pickLeague(await yahooLeagues(t), cfg);
  const [table, players] = await Promise.all([
    (deps.idTable ?? (async () => (await platformIdMaps()).yahoo))().catch(() => ({})),
    (deps.sleeperPlayers ?? getPlayers)().catch(() => ({})),
  ]);
  const provider = new YahooProvider({
    leagueKey: league.key,
    transport: t,
    ids: new IdMapper("yahoo", table, players),
    liveMoves: cfg.liveMoves,
    trending: deps.trending ?? sleeperTrending,
  });
  return { provider, settings: () => provider.getSettings(), myTeamId: () => provider.myTeamId() };
}
