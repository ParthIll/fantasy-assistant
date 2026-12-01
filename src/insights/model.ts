// Turns box scores, schedule and projections into the things a sharp manager looks at:
//   - recent form and usage (points per game, last 3 games, touches/targets, snap share)
//   - defense vs position (points each defense allows to QB/RB/WR/TE under THIS league's scoring)
//   - each player's projection for every remaining week, with byes, matchups and injuries
//   - replacement level (what the waiver wire gives you) and positional scarcity
//   - a team's best lineup for each remaining week, so trades can be judged on the
//     points they add to your starters in the weeks that matter (including the playoffs)
//
// Pure: no network. Build it with buildInsights() from data loaded by sources.ts.

import { bestLineup, SLOT_ELIGIBILITY } from "../trade/lineup.js";
import type { Player } from "../trade/types.js";
import { fantasyPoints, type Scoring } from "./scoring.js";
import { SKILL_POSITIONS, type Game, type Projection, type SeasonData, type StatLine } from "./types.js";

export interface PlayerMeta {
  id: string;
  name: string;
  pos: string;
  team: string | null;
  injury: string | null;
}

export interface InsightsInput {
  data: SeasonData;
  scoring: Scoring;
  /** Next week to be played. */
  currentWeek: number;
  /** Fantasy playoff weeks (e.g. [15, 16, 17]); empty if unknown. */
  playoffWeeks: number[];
  /** Last fantasy regular-season week (playoff start - 1). */
  regularSeasonEnd: number;
  players: Record<string, PlayerMeta>;
  /** Player ids on any roster in the league (everyone else is a free agent). */
  rostered: Set<string>;
  numTeams: number;
  /** Starting slots (no bench), e.g. ["QB","RB","RB","WR","WR","TE","FLEX","K","DEF"]. */
  slots: string[];
}

export interface Form {
  games: number;
  ppg: number;
  last3: number;
  /** Carries + targets per game over the last 3 games (pass attempts for QBs). */
  touchesLast3: number;
  /** Average offensive snap share over the last 3 games, 0..1, if the source has snaps. */
  snapShare: number | null;
  /** Rank at position by points per game (min 3 games). */
  posRank: number | null;
}

export interface DefenseVsPos {
  team: string;
  pos: string;
  allowed: number; // league-scoring points allowed per game to the position
  factor: number; // allowed / league average (1.10 = 10% more than average)
  rank: number; // 1 = gives up the MOST (easiest matchup), 32 = toughest
}

export interface WeekProjection {
  week: number;
  opp: string | null; // null = bye
  home: boolean | null;
  points: number;
  source: "sleeper" | "model" | "bye";
}

export interface PositionLevels {
  pos: string;
  /** Avg weekly points of the 3rd-best free agent: what you can get for free. */
  replacement: number;
  /** Best free agents with their avg weekly projection. */
  bestFreeAgents: { id: string; name: string; ppw: number }[];
  /** Avg weekly points of the last player who would start across the league. */
  starterCutoff: number;
  /** Avg weekly points of the top 3 at the position. */
  elite: number;
  /** How many players at this position start across the league. */
  starters: number;
}

export interface LineupWeek {
  week: number;
  points: number;
  starters: { id: string; name: string; pos: string; points: number }[];
  /** Starting spots filled by a waiver-level player because of byes, injuries or thin depth. */
  holes: string[];
}

const UNAVAILABLE_LONG = new Set(["IR", "PUP", "NFI", "Sus", "SUS"]);
const SKILL = new Set<string>(SKILL_POSITIONS);
export const REPLACEMENT_ID = "__waiver__";

export class Insights {
  readonly currentWeek: number;
  readonly remainingWeeks: number[];
  readonly regularWeeks: number[];
  readonly playoffWeeks: number[];
  readonly levels: Record<string, PositionLevels> = {};
  readonly sources: SeasonData["sources"];
  readonly warnings: string[];

  private pts = new Map<StatLine, number>();
  private linesByPlayer = new Map<string, StatLine[]>();
  private forms = new Map<string, Form>();
  private dvpMap = new Map<string, DefenseVsPos>();
  private oppByTeamWeek = new Map<string, { opp: string; home: boolean }>();
  private projByPlayerWeek = new Map<string, Projection>();
  private projCountByWeek = new Map<number, number>();
  private weeklyCache = new Map<string, WeekProjection[]>();
  private skillSlots: string[];
  private _pointsPerValue: number | null = null;

  constructor(private input: InsightsInput) {
    const { data, currentWeek, playoffWeeks, regularSeasonEnd } = input;
    this.currentWeek = currentWeek;
    this.sources = data.sources;
    this.warnings = data.warnings;
    const last = Math.min(18, Math.max(regularSeasonEnd, ...playoffWeeks, currentWeek - 1));
    this.remainingWeeks = range(currentWeek, last);
    this.playoffWeeks = playoffWeeks.filter((w) => w >= currentWeek);
    this.regularWeeks = this.remainingWeeks.filter((w) => w <= regularSeasonEnd);
    this.skillSlots = input.slots.filter((s) => (SLOT_ELIGIBILITY[s] ?? [s]).every((p) => SKILL.has(p)));

    for (const g of data.schedule) {
      this.oppByTeamWeek.set(`${g.home}|${g.week}`, { opp: g.away, home: true });
      this.oppByTeamWeek.set(`${g.away}|${g.week}`, { opp: g.home, home: false });
    }
    for (const p of data.projections) {
      this.projByPlayerWeek.set(`${p.playerId}|${p.week}`, p);
      this.projCountByWeek.set(p.week, (this.projCountByWeek.get(p.week) ?? 0) + 1);
    }
    for (const l of data.stats) {
      this.pts.set(l, fantasyPoints(l.stats, input.scoring));
      const arr = this.linesByPlayer.get(l.playerId) ?? [];
      arr.push(l);
      this.linesByPlayer.set(l.playerId, arr);
    }
    for (const arr of this.linesByPlayer.values()) arr.sort((a, b) => a.week - b.week);
    this.buildForms();
    this.buildDvp(data.stats);
    this.buildLevels();
  }

  get scoring(): Scoring {
    return this.input.scoring;
  }

  player(id: string): PlayerMeta | undefined {
    return this.input.players[id];
  }

  allPlayers(): PlayerMeta[] {
    return Object.values(this.input.players);
  }

  isRostered(id: string): boolean {
    return this.input.rostered.has(id);
  }

  // ---------- form ----------

  private buildForms() {
    const byPos: Record<string, { id: string; ppg: number }[]> = {};
    let maxGames = 0;
    for (const [id, lines] of this.linesByPlayer) {
      const played = lines.filter((l) => (l.stats.gp ?? 1) > 0);
      if (!played.length) continue;
      maxGames = Math.max(maxGames, played.length);
      const pts = played.map((l) => this.pts.get(l) ?? 0);
      const last = played.slice(-3);
      const lastPts = pts.slice(-3);
      const pos = played[played.length - 1].pos;
      const touches = last.map((l) =>
        pos === "QB" ? (l.stats.pass_att ?? 0) + (l.stats.rush_att ?? 0) : (l.stats.rush_att ?? 0) + (l.stats.rec_tgt ?? 0),
      );
      const snaps = last.filter((l) => l.stats.tm_off_snp).map((l) => (l.stats.off_snp ?? 0) / l.stats.tm_off_snp);
      const form: Form = {
        games: played.length,
        ppg: avg(pts),
        last3: avg(lastPts),
        touchesLast3: avg(touches),
        snapShare: snaps.length ? avg(snaps) : null,
        posRank: null,
      };
      this.forms.set(id, form);
      (byPos[pos] ??= []).push({ id, ppg: form.ppg });
    }
    const minGames = Math.min(3, Math.max(1, Math.floor(maxGames / 2)));
    for (const list of Object.values(byPos)) {
      list
        .filter((x) => this.forms.get(x.id)!.games >= minGames)
        .sort((a, b) => b.ppg - a.ppg)
        .forEach((x, i) => (this.forms.get(x.id)!.posRank = i + 1));
    }
  }

  form(id: string): Form | null {
    return this.forms.get(id) ?? null;
  }

  // ---------- defense vs position ----------

  private buildDvp(stats: StatLine[]) {
    // Sum what each defense allowed to each position in each game.
    const games = new Map<string, number>(); // `${def}|${pos}|${week}` -> points
    for (const l of stats) {
      if (!l.opp || !SKILL.has(l.pos)) continue;
      const k = `${l.opp}|${l.pos}|${l.week}`;
      games.set(k, (games.get(k) ?? 0) + (this.pts.get(l) ?? 0));
    }
    const recentFrom = this.currentWeek - 5;
    const agg = new Map<string, { sum: number; w: number }>();
    for (const [k, v] of games) {
      const [def, pos, week] = k.split("|");
      const w = Number(week) >= recentFrom ? 1.5 : 1; // recent games count a bit more
      const a = agg.get(`${def}|${pos}`) ?? { sum: 0, w: 0 };
      a.sum += v * w;
      a.w += w;
      agg.set(`${def}|${pos}`, a);
    }
    for (const pos of SKILL_POSITIONS) {
      const rows = [...agg.entries()].filter(([k]) => k.endsWith(`|${pos}`));
      if (!rows.length) continue;
      const leagueAvg = rows.reduce((s, [, a]) => s + a.sum, 0) / rows.reduce((s, [, a]) => s + a.w, 0);
      const K = 2; // shrink small samples toward average (2 games' worth)
      const list = rows.map(([k, a]) => {
        const allowed = (a.sum + K * leagueAvg) / (a.w + K);
        return { team: k.split("|")[0], pos, allowed, factor: allowed / leagueAvg, rank: 0 };
      });
      list.sort((a, b) => b.allowed - a.allowed).forEach((d, i) => {
        d.rank = i + 1;
        this.dvpMap.set(`${d.team}|${pos}`, d);
      });
    }
  }

  dvp(defense: string, pos: string): DefenseVsPos | null {
    return this.dvpMap.get(`${defense}|${pos}`) ?? null;
  }

  dvpTable(pos: string): DefenseVsPos[] {
    return [...this.dvpMap.values()].filter((d) => d.pos === pos).sort((a, b) => a.rank - b.rank);
  }

  // ---------- schedule ----------

  opponent(team: string | null, week: number): { opp: string; home: boolean } | null {
    if (!team) return null;
    return this.oppByTeamWeek.get(`${team}|${week}`) ?? null;
  }

  hasSchedule(): boolean {
    return this.oppByTeamWeek.size > 0;
  }

  byeWeek(team: string | null): number | null {
    if (!team || !this.hasSchedule()) return null;
    for (let w = 1; w <= 18; w++) if (!this.oppByTeamWeek.has(`${team}|${w}`)) return w;
    return null;
  }

  /**
   * Average matchup factor for a position over some weeks for an NFL team
   * (1.10 = opponents allow 10% more than average). Byes are skipped.
   */
  scheduleFactor(team: string | null, pos: string, weeks: number[]): { factor: number; games: number } {
    const fs: number[] = [];
    for (const w of weeks) {
      const o = this.opponent(team, w);
      const d = o ? this.dvp(o.opp, pos) : null;
      if (d) fs.push(d.factor);
    }
    return { factor: fs.length ? avg(fs) : 1, games: fs.length };
  }

  // ---------- projections ----------

  /** Projected league-scoring points for each remaining week (0 on a bye). */
  weekly(id: string): WeekProjection[] {
    const hit = this.weeklyCache.get(id);
    if (hit) return hit;
    const meta = this.input.players[id];
    if (!meta) return []; // kickers, defenses and unknown ids aren't modeled
    const form = this.forms.get(id);
    const pos = meta?.pos ?? "?";
    const team = meta?.team ?? null;
    const useSleeper = this.sources.projections === "sleeper";
    const injury = meta?.injury ?? null;

    // Sleeper publishes projections a few weeks out. A week counts as published once a
    // healthy number of players have one; in an unpublished week we use our own estimate.
    const published = (w: number) => useSleeper && (this.projCountByWeek.get(w) ?? 0) >= 150;

    const out = this.remainingWeeks.map((week, i): WeekProjection => {
      const o = this.opponent(team, week);
      if (this.hasSchedule() && !o) return { week, opp: null, home: null, points: 0, source: "bye" };
      let points: number;
      let source: WeekProjection["source"];
      const proj = this.projByPlayerWeek.get(`${id}|${week}`);
      if (proj) {
        points = fantasyPoints(proj.stats, this.input.scoring);
        source = "sleeper";
      } else if (published(week)) {
        // Sleeper projected this week but not him: injured, suspended or not expected to play.
        points = 0;
        source = "sleeper";
      } else {
        const base = !form ? 0 : form.games >= 3 ? 0.6 * form.ppg + 0.4 * form.last3 : form.ppg;
        const d = o ? this.dvp(o.opp, pos) : null;
        points = base * (d ? 1 + (d.factor - 1) * 0.5 : 1);
        source = "model";
        // Injury discount (Sleeper's own projections already account for these).
        if (injury && UNAVAILABLE_LONG.has(injury)) points *= i < 4 ? 0 : 0.5;
        else if (i === 0 && injury === "Doubtful") points *= 0.3;
        else if (i === 0 && injury === "Questionable") points *= 0.85;
      }
      if (i === 0 && (injury === "Out" || (injury && UNAVAILABLE_LONG.has(injury)))) points = 0;
      return { week, opp: o?.opp ?? null, home: o?.home ?? null, points, source };
    });
    this.weeklyCache.set(id, out);
    return out;
  }

  /** Sum and per-week average of a player's projection over some weeks. */
  projected(id: string, weeks: number[] = this.remainingWeeks): { total: number; perWeek: number } {
    const ws = new Set(weeks);
    const pts = this.weekly(id).filter((w) => ws.has(w.week));
    const total = pts.reduce((s, w) => s + w.points, 0);
    const played = pts.filter((w) => w.source !== "bye").length;
    return { total, perWeek: played ? total / played : 0 };
  }

  // ---------- replacement level & scarcity ----------

  private buildLevels() {
    const perWeek = (id: string) => this.projected(id).perWeek;
    const all = Object.values(this.input.players).filter((p) => SKILL.has(p.pos) && p.team);
    // Starters across the league: each position's dedicated slots, plus flex spots
    // handed to the best leftover players.
    const dedicated: Record<string, number> = {};
    const flexSlots: string[][] = [];
    for (const s of this.skillSlots) {
      const elig = SLOT_ELIGIBILITY[s] ?? [s];
      if (elig.length === 1) dedicated[elig[0]] = (dedicated[elig[0]] ?? 0) + this.input.numTeams;
      else for (let i = 0; i < this.input.numTeams; i++) flexSlots.push(elig);
    }
    const ranked: Record<string, { id: string; ppw: number }[]> = {};
    for (const p of all) (ranked[p.pos] ??= []).push({ id: p.id, ppw: perWeek(p.id) });
    for (const list of Object.values(ranked)) list.sort((a, b) => b.ppw - a.ppw);
    const counts: Record<string, number> = { ...dedicated };
    const leftovers = Object.entries(ranked)
      .flatMap(([pos, list]) => list.slice(dedicated[pos] ?? 0, (dedicated[pos] ?? 0) + flexSlots.length).map((x) => ({ ...x, pos })))
      .sort((a, b) => b.ppw - a.ppw);
    for (const elig of flexSlots) {
      const i = leftovers.findIndex((x) => elig.includes(x.pos));
      if (i < 0) continue;
      counts[leftovers[i].pos] = (counts[leftovers[i].pos] ?? 0) + 1;
      leftovers.splice(i, 1);
    }

    for (const pos of SKILL_POSITIONS) {
      const list = ranked[pos] ?? [];
      const fas = list.filter((x) => !this.input.rostered.has(x.id));
      const n = counts[pos] ?? 0;
      this.levels[pos] = {
        pos,
        replacement: fas[Math.min(2, fas.length - 1)]?.ppw ?? 0,
        bestFreeAgents: fas.slice(0, 3).map((x) => ({ id: x.id, name: this.input.players[x.id]?.name ?? x.id, ppw: x.ppw })),
        starterCutoff: n ? (list[n - 1]?.ppw ?? 0) : 0,
        elite: avg(list.slice(0, 3).map((x) => x.ppw)),
        starters: n,
      };
    }
  }

  /** Points per week above what the waiver wire offers at the player's position. */
  vorp(id: string): number {
    const pos = this.input.players[id]?.pos;
    const lvl = pos ? this.levels[pos] : undefined;
    return lvl ? this.projected(id).perWeek - lvl.replacement : 0;
  }

  /**
   * How many FantasyCalc value points one extra projected point per week is worth in this
   * league, from rostered players' value vs their points above replacement (median ratio).
   * Lets the trade score mix market value and projected points in one unit.
   */
  pointsPerValue(players: { id: string; value: number; position: string }[]): number {
    if (this._pointsPerValue !== null) return this._pointsPerValue;
    const ratios = players
      .filter((p) => SKILL.has(p.position) && p.value > 500)
      .map((p) => ({ v: p.value, vorp: this.vorp(p.id) }))
      .filter((x) => x.vorp > 2)
      .map((x) => x.v / x.vorp)
      .sort((a, b) => a - b);
    const med = ratios.length ? ratios[Math.floor(ratios.length / 2)] : 600;
    this._pointsPerValue = Math.min(3000, Math.max(150, med));
    return this._pointsPerValue;
  }

  // ---------- lineups ----------

  /**
   * A roster's best starting lineup (QB/RB/WR/TE/flex slots) for each remaining week.
   * Empty starting spots (bye, injury, thin depth) are filled at waiver level, since
   * the team can always pick someone up.
   */
  lineups(playerIds: string[], weeks: number[] = this.remainingWeeks): LineupWeek[] {
    const ws = new Set(weeks);
    const ids = playerIds.filter((id) => SKILL.has(this.input.players[id]?.pos ?? ""));
    const byWeek = new Map<number, Player[]>();
    for (const id of ids) {
      const meta = this.input.players[id]!;
      for (const w of this.weekly(id)) {
        if (!ws.has(w.week)) continue;
        const list = byWeek.get(w.week) ?? [];
        list.push({ id, name: meta.name, position: meta.pos, nflTeam: meta.team, age: null, injury: null, value: w.points });
        byWeek.set(w.week, list);
      }
    }
    const waiver: Player[] = SKILL_POSITIONS.flatMap((pos) =>
      [0, 1].map((i) => ({
        id: `${REPLACEMENT_ID}${pos}${i}`,
        name: `waiver ${pos}`,
        position: pos,
        nflTeam: null,
        age: null,
        injury: null,
        value: this.levels[pos]?.replacement ?? 0,
      })),
    );
    return [...ws].sort((a, b) => a - b).map((week) => {
      const { starters } = bestLineup([...(byWeek.get(week) ?? []), ...waiver], this.skillSlots);
      return {
        week,
        points: starters.reduce((s, p) => s + p.value, 0),
        starters: starters.map((p) => ({ id: p.id, name: p.name, pos: p.position, points: p.value })),
        holes: starters.filter((p) => p.id.startsWith(REPLACEMENT_ID)).map((p) => p.position),
      };
    });
  }
}

export function buildInsights(input: InsightsInput): Insights {
  return new Insights(input);
}

/** Fantasy playoff weeks from Sleeper league settings. */
export function playoffWeeksFor(playoffWeekStart: number | null | undefined, playoffTeams: number | null | undefined, roundType = 0): number[] {
  if (!playoffWeekStart) return [];
  const teams = playoffTeams || 4;
  const rounds = Math.ceil(Math.log2(Math.max(2, teams)));
  // playoff_round_type 1 = championship spans two weeks, 2 = every round spans two weeks.
  const weeks = roundType === 2 ? rounds * 2 : roundType === 1 ? rounds + 1 : rounds;
  return range(playoffWeekStart, Math.min(18, playoffWeekStart + weeks - 1));
}

export function range(a: number, b: number): number[] {
  const out: number[] = [];
  for (let i = a; i <= b; i++) out.push(i);
  return out;
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export type { Game };
