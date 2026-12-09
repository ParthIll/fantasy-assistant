// Free data sources for matchups, form and projections. No keys, no cost.
//
//   Sleeper (api.sleeper.com, the same unofficial endpoints the Sleeper app uses):
//     weekly box scores, weekly projections (with opponent), NFL schedule.
//   nflverse (GitHub release files): weekly box scores and schedule, used only when
//     Sleeper's endpoints can't be reached. Its player ids are mapped to Sleeper ids
//     with the DynastyProcess id table.
//
// Everything is cached in memory and on disk, so a restart or a busy chat doesn't
// refetch: finished weeks for 12 hours, projections for 3 hours.

import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Game, Projection, SeasonData, SourceName, StatLine } from "./types.js";

const SLEEPER = "https://api.sleeper.com";
const NFLVERSE = "https://github.com/nflverse/nflverse-data/releases/download";
const ID_MAP = "https://raw.githubusercontent.com/dynastyprocess/data/master/files/db_playerids.csv";

const POSITIONS = ["QB", "RB", "WR", "TE"];
const HOUR = 60 * 60 * 1000;

export const CACHE_DIR = join(
  process.env.FANTASY_CACHE_DIR ?? join(homedir(), ".cache", "fantasy-assistant"),
  "insights",
);

export type TextFetcher = (url: string) => Promise<string>;

export const httpText: TextFetcher = async (url) => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30_000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { accept: "application/json, text/csv, */*" } });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
};

// ---------- caching ----------

const memo = new Map<string, { at: number; data: unknown }>();

async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>, useDisk: boolean): Promise<T> {
  const now = Date.now();
  const m = memo.get(key);
  if (m && now - m.at < ttlMs) return m.data as T;
  const file = join(CACHE_DIR, key.replace(/[^a-z0-9_.-]/gi, "_") + ".json");
  if (useDisk) {
    try {
      const s = await stat(file);
      if (now - s.mtimeMs < ttlMs) {
        const data = JSON.parse(await readFile(file, "utf8")) as T;
        memo.set(key, { at: s.mtimeMs, data });
        return data;
      }
    } catch {
      // not cached yet
    }
  }
  const data = await load();
  memo.set(key, { at: now, data });
  if (useDisk) {
    try {
      await mkdir(CACHE_DIR, { recursive: true });
      await writeFile(file, JSON.stringify(data));
    } catch {
      // best effort
    }
  }
  return data;
}

export function clearInsightsMemo(): void {
  memo.clear();
}

// ---------- helpers ----------

const TEAM_ALIASES: Record<string, string> = { LA: "LAR", STL: "LAR", JAC: "JAX", WSH: "WAS", OAK: "LV", SD: "LAC" };
export const normTeam = (t: string | null | undefined): string | null => {
  if (!t) return null;
  const u = t.toUpperCase();
  return TEAM_ALIASES[u] ?? u;
};

// Stats worth keeping from Sleeper rows (drops ranks, ADP and other noise to save memory).
const KEEP_STAT = /^(pass_|rush_|rec|fum|bonus_|off_snp|tm_off_snp|gp|pts_ppr|pts_half_ppr|pts_std|st_td|def_st_td|two_pt)/;

function trimStats(s: Record<string, unknown> | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(s ?? {})) if (typeof v === "number" && v !== 0 && KEEP_STAT.test(k)) out[k] = v;
  return out;
}

/** Minimal CSV parser (quoted fields, escaped quotes). Returns rows as objects keyed by header. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else q = false;
      } else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  const [header, ...body] = rows;
  if (!header) return [];
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""])));
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

const posQuery = POSITIONS.map((p) => `position[]=${p}`).join("&");

// ---------- Sleeper ----------

interface SleeperRow {
  player_id: string;
  week?: number;
  team?: string | null;
  opponent?: string | null;
  stats?: Record<string, unknown>;
  player?: { position?: string };
}

export async function sleeperWeekStats(season: string, week: number, f: TextFetcher = httpText, disk = true): Promise<StatLine[]> {
  return cached(`sleeper-stats-${season}-${week}`, 12 * HOUR, async () => {
    const rows = JSON.parse(await f(`${SLEEPER}/stats/nfl/${season}/${week}?season_type=regular&${posQuery}`)) as SleeperRow[];
    return rows
      .filter((r) => r.player_id && r.stats && POSITIONS.includes(r.player?.position ?? ""))
      .map((r) => ({
        playerId: String(r.player_id),
        week,
        pos: r.player!.position!,
        team: normTeam(r.team),
        opp: normTeam(r.opponent),
        stats: trimStats(r.stats),
      }))
      .filter((l) => (l.stats.gp ?? 0) > 0 || Object.keys(l.stats).length > 2);
  }, disk);
}

export async function sleeperWeekProjections(season: string, week: number, f: TextFetcher = httpText, disk = true): Promise<Projection[]> {
  return cached(`sleeper-proj-${season}-${week}`, 3 * HOUR, async () => {
    const rows = JSON.parse(await f(`${SLEEPER}/projections/nfl/${season}/${week}?season_type=regular&${posQuery}`)) as SleeperRow[];
    return rows
      .filter((r) => r.player_id && r.stats && POSITIONS.includes(r.player?.position ?? ""))
      .map((r) => ({ playerId: String(r.player_id), week, team: normTeam(r.team), opp: normTeam(r.opponent), stats: trimStats(r.stats) }))
      .filter((p) => (p.stats.pts_ppr ?? 0) > 0.5);
  }, disk);
}

export async function sleeperSchedule(season: string, f: TextFetcher = httpText, disk = true): Promise<Game[]> {
  return cached(`sleeper-schedule-${season}`, 24 * HOUR, async () => {
    const rows = JSON.parse(await f(`${SLEEPER}/schedule/nfl/regular/${season}`)) as { week: number; home: string; away: string }[];
    return rows.map((g) => ({ week: Number(g.week), home: normTeam(g.home)!, away: normTeam(g.away)! }));
  }, disk);
}

// ---------- nflverse fallback ----------

// nflverse column -> Sleeper stat key
const NFLVERSE_STATS: [string, string][] = [
  ["completions", "pass_cmp"],
  ["attempts", "pass_att"],
  ["passing_yards", "pass_yd"],
  ["passing_tds", "pass_td"],
  ["passing_interceptions", "pass_int"],
  ["passing_2pt_conversions", "pass_2pt"],
  ["carries", "rush_att"],
  ["rushing_yards", "rush_yd"],
  ["rushing_tds", "rush_td"],
  ["rushing_2pt_conversions", "rush_2pt"],
  ["receptions", "rec"],
  ["targets", "rec_tgt"],
  ["receiving_yards", "rec_yd"],
  ["receiving_tds", "rec_td"],
  ["receiving_2pt_conversions", "rec_2pt"],
];

export async function gsisToSleeper(f: TextFetcher = httpText, disk = true): Promise<Record<string, string>> {
  return cached("dp-idmap", 24 * HOUR, async () => {
    const out: Record<string, string> = {};
    for (const r of parseCsv(await f(ID_MAP))) {
      if (r.gsis_id && r.gsis_id !== "NA" && r.sleeper_id && r.sleeper_id !== "NA") out[r.gsis_id] = r.sleeper_id;
    }
    return out;
  }, disk);
}

/** Yahoo and ESPN player ids mapped to Sleeper ids (DynastyProcess id table), so other platforms share Sleeper-keyed data. */
export async function platformIdMaps(
  f: TextFetcher = httpText,
  disk = true,
): Promise<{ yahoo: Record<string, string>; espn: Record<string, string> }> {
  return cached("dp-platform-ids", 24 * HOUR, async () => {
    const yahoo: Record<string, string> = {};
    const espn: Record<string, string> = {};
    const ok = (v: string | undefined) => !!v && v !== "NA";
    for (const r of parseCsv(await f(ID_MAP))) {
      if (!ok(r.sleeper_id)) continue;
      if (ok(r.yahoo_id)) yahoo[r.yahoo_id] = r.sleeper_id;
      if (ok(r.espn_id)) espn[r.espn_id] = r.sleeper_id;
    }
    return { yahoo, espn };
  }, disk);
}

export async function nflverseStats(season: string, f: TextFetcher = httpText, disk = true): Promise<StatLine[]> {
  return cached(`nflverse-stats-${season}`, 12 * HOUR, async () => {
    const [csv, ids] = await Promise.all([f(`${NFLVERSE}/stats_player/stats_player_week_${season}.csv`), gsisToSleeper(f, disk)]);
    const out: StatLine[] = [];
    for (const r of parseCsv(csv)) {
      if (r.season_type !== "REG" || !POSITIONS.includes(r.position)) continue;
      const sid = ids[r.player_id];
      if (!sid) continue;
      const stats: Record<string, number> = { gp: 1 };
      for (const [from, to] of NFLVERSE_STATS) {
        const v = Number(r[from]);
        if (v) stats[to] = v;
      }
      const fum = Number(r.rushing_fumbles_lost || 0) + Number(r.receiving_fumbles_lost || 0) + Number(r.sack_fumbles_lost || 0);
      if (fum) stats.fum_lost = fum;
      if (Number(r.special_teams_tds)) stats.st_td = Number(r.special_teams_tds);
      if (r.position === "TE" && stats.rec) stats.bonus_rec_te = stats.rec;
      if (r.position === "RB" && stats.rec) stats.bonus_rec_rb = stats.rec;
      if (r.position === "WR" && stats.rec) stats.bonus_rec_wr = stats.rec;
      if (Number(r.fantasy_points_ppr)) stats.pts_ppr = Number(r.fantasy_points_ppr);
      out.push({ playerId: sid, week: Number(r.week), pos: r.position, team: normTeam(r.team), opp: normTeam(r.opponent_team), stats });
    }
    return out;
  }, disk);
}

export async function nflverseSchedule(season: string, f: TextFetcher = httpText, disk = true): Promise<Game[]> {
  return cached(`nflverse-schedule-${season}`, 24 * HOUR, async () =>
    parseCsv(await f(`${NFLVERSE}/schedules/games.csv`))
      .filter((g) => g.season === season && g.game_type === "REG")
      .map((g) => ({ week: Number(g.week), home: normTeam(g.home_team)!, away: normTeam(g.away_team)! })),
  disk);
}

// ---------- one call for everything ----------

export interface LoadOptions {
  season: string;
  /** Next week to be played (Sleeper state.week). Stats load for weeks before it. */
  currentWeek: number;
  /** Last week to project (usually the last fantasy playoff week). */
  lastWeek: number;
  fetcher?: TextFetcher;
  disk?: boolean;
}

/**
 * Loads box scores, schedule and projections, preferring Sleeper and falling back to
 * nflverse. Never throws: a missing source shows up in `sources` and `warnings`.
 */
export async function loadSeasonData(o: LoadOptions): Promise<SeasonData> {
  const f = o.fetcher ?? httpText;
  const disk = o.disk ?? !o.fetcher;
  const warnings: string[] = [];
  const pastWeeks = Array.from({ length: Math.max(0, o.currentWeek - 1) }, (_, i) => i + 1);
  const futureWeeks: number[] = [];
  for (let w = o.currentWeek; w <= Math.min(o.lastWeek, 18); w++) futureWeeks.push(w);

  let stats: StatLine[] = [];
  let statsSrc: SourceName = "none";
  try {
    stats = (await mapLimit(pastWeeks, 3, (w) => sleeperWeekStats(o.season, w, f, disk))).flat();
    statsSrc = "sleeper";
  } catch (e) {
    try {
      stats = (await nflverseStats(o.season, f, disk)).filter((l) => l.week < o.currentWeek);
      statsSrc = "nflverse";
    } catch (e2) {
      warnings.push(`Weekly stats unavailable (${msg(e)}; ${msg(e2)})`);
    }
  }

  let schedule: Game[] = [];
  let schedSrc: SourceName = "none";
  try {
    schedule = await sleeperSchedule(o.season, f, disk);
    schedSrc = "sleeper";
  } catch (e) {
    try {
      schedule = await nflverseSchedule(o.season, f, disk);
      schedSrc = "nflverse";
    } catch (e2) {
      warnings.push(`NFL schedule unavailable (${msg(e)}; ${msg(e2)})`);
    }
  }

  let projections: Projection[] = [];
  let projSrc: SourceName = "none";
  try {
    projections = (await mapLimit(futureWeeks, 3, (w) => sleeperWeekProjections(o.season, w, f, disk))).flat();
    projSrc = "sleeper";
  } catch (e) {
    warnings.push(`Sleeper projections unavailable, using recent form and matchups instead (${msg(e)})`);
  }

  return { season: o.season, stats, schedule, projections, sources: { stats: statsSrc, schedule: schedSrc, projections: projSrc }, warnings };
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
