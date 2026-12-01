// Read-only client for Sleeper's public API. No auth needed; GET only.
// Sleeper's public API cannot submit waivers or trades.
//
// Every function takes an optional `fetcher` so tests can swap in fixtures.

import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { SleeperTransaction,
  SleeperLeague,
  SleeperMatchup,
  SleeperPlayersMap,
  SleeperRoster,
  SleeperState,
  SleeperTrendingPlayer,
  SleeperUser,
} from "./types.js";

export const BASE_URL = "https://api.sleeper.app/v1";

export type Fetcher = (path: string) => Promise<unknown>;

export class SleeperApiError extends Error {
  constructor(public status: number, public path: string) {
    super(`Sleeper API ${status} for ${path}`);
  }
}

export const httpFetcher: Fetcher = async (path) => {
  const res = await fetch(BASE_URL + path, { headers: { accept: "application/json" } });
  if (!res.ok) throw new SleeperApiError(res.status, path);
  return res.json();
};

let defaultFetcher: Fetcher = httpFetcher;

/** Swap the fetcher used by default (tests use this to load fixtures). */
export function setDefaultFetcher(f: Fetcher): void {
  defaultFetcher = f;
}

async function get<T>(path: string, fetcher?: Fetcher): Promise<T> {
  return (await (fetcher ?? defaultFetcher)(path)) as T;
}

export function getState(fetcher?: Fetcher): Promise<SleeperState> {
  return get("/state/nfl", fetcher);
}

/** Look up a user by username or user_id. Returns null if not found. */
export function getUser(usernameOrId: string, fetcher?: Fetcher): Promise<SleeperUser | null> {
  return get(`/user/${encodeURIComponent(usernameOrId)}`, fetcher);
}

export function getUserLeagues(
  userId: string,
  season: string | number,
  fetcher?: Fetcher,
): Promise<SleeperLeague[]> {
  return get(`/user/${userId}/leagues/nfl/${season}`, fetcher);
}

export function getLeague(leagueId: string, fetcher?: Fetcher): Promise<SleeperLeague | null> {
  return get(`/league/${leagueId}`, fetcher);
}

export function getRosters(leagueId: string, fetcher?: Fetcher): Promise<SleeperRoster[]> {
  return get(`/league/${leagueId}/rosters`, fetcher);
}

export function getUsers(leagueId: string, fetcher?: Fetcher): Promise<SleeperUser[]> {
  return get(`/league/${leagueId}/users`, fetcher);
}

export function getMatchups(
  leagueId: string,
  week: number,
  fetcher?: Fetcher,
): Promise<SleeperMatchup[]> {
  return get(`/league/${leagueId}/matchups/${week}`, fetcher);
}

/** Transactions for one week ("round"). Sleeper only lists processed ones (complete or failed). */
export function getTransactions(leagueId: string, week: number, fetcher?: Fetcher): Promise<SleeperTransaction[]> {
  return get(`/league/${leagueId}/transactions/${week}`, fetcher);
}

export function getTrending(
  type: "add" | "drop" = "add",
  opts: { lookbackHours?: number; limit?: number } = {},
  fetcher?: Fetcher,
): Promise<SleeperTrendingPlayer[]> {
  const q = `lookback_hours=${opts.lookbackHours ?? 24}&limit=${opts.limit ?? 25}`;
  return get(`/players/nfl/trending/${type}?${q}`, fetcher);
}

// The full players map is ~5 MB and Sleeper asks callers to fetch it at most
// once a day, so it is cached in memory and on disk for 24 hours.
const PLAYERS_TTL_MS = 24 * 60 * 60 * 1000;
export const PLAYERS_CACHE_PATH =
  process.env.FANTASY_CACHE_DIR
    ? join(process.env.FANTASY_CACHE_DIR, "sleeper-players.json")
    : join(homedir(), ".cache", "fantasy-assistant", "sleeper-players.json");

let playersMemo: { at: number; data: SleeperPlayersMap } | null = null;

export async function getPlayers(fetcher?: Fetcher): Promise<SleeperPlayersMap> {
  const now = Date.now();
  if (playersMemo && now - playersMemo.at < PLAYERS_TTL_MS) return playersMemo.data;

  // Only use the disk cache for real network calls, never for test fixtures.
  const useDisk = (fetcher ?? defaultFetcher) === httpFetcher;
  if (useDisk) {
    try {
      const s = await stat(PLAYERS_CACHE_PATH);
      if (now - s.mtimeMs < PLAYERS_TTL_MS) {
        const data = JSON.parse(await readFile(PLAYERS_CACHE_PATH, "utf8")) as SleeperPlayersMap;
        playersMemo = { at: s.mtimeMs, data };
        return data;
      }
    } catch {
      // no cache yet
    }
  }

  const data = await get<SleeperPlayersMap>("/players/nfl", fetcher);
  playersMemo = { at: now, data };
  if (useDisk) {
    try {
      await mkdir(dirname(PLAYERS_CACHE_PATH), { recursive: true });
      await writeFile(PLAYERS_CACHE_PATH, JSON.stringify(data));
    } catch {
      // cache is best-effort
    }
  }
  return data;
}

/** Clears the in-memory players cache (for tests). */
export function clearPlayersMemo(): void {
  playersMemo = null;
}
