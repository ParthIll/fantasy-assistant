// Judges a trade on projected lineup points, not just market value:
//   - each team's best lineup in every remaining week, before and after the trade
//     (so byes, injuries, matchups and depth all count)
//   - playoff weeks weigh more for teams still in the race
//   - market value (FantasyCalc) still matters for dynasty and for "will they accept"
// The result is one "edge" per side in FantasyCalc value units, so it plugs straight
// into the existing trade ranking.

import type { LeagueContext, Player, SidePoints, Team, TradeOutlook } from "../trade/types.js";
import type { Insights, LineupWeek } from "./model.js";

/** How much each side cares about market value vs projected points. */
export function valueWeight(ctx: LeagueContext, ins: Insights): number {
  if (!ins.remainingWeeks.length) return 1;
  return ctx.settings.dynasty ? 0.75 : 0.25;
}

/** Playoff weeks count 1.5x for teams in (or near) a playoff spot, 1x otherwise. */
export function playoffWeight(ctx: LeagueContext, team: Team): number {
  const spots = ctx.settings.playoffTeams ?? Math.max(2, Math.round(ctx.teams.length / 2.5));
  const sorted = [...ctx.teams].sort((a, b) => b.wins - a.wins || a.losses - b.losses);
  const cutoff = sorted[Math.min(spots, sorted.length) - 1];
  if (!cutoff) return 1;
  return team.wins >= cutoff.wins - 1 ? 1.5 : 1;
}

export class TradeLens {
  private before = new Map<number, LineupWeek[]>();
  readonly alpha: number;
  readonly k: number;

  constructor(
    private ctx: LeagueContext,
    readonly ins: Insights,
  ) {
    this.alpha = valueWeight(ctx, ins);
    this.k = ins.pointsPerValue(ctx.teams.flatMap((t) => t.players));
  }

  lineupsBefore(team: Team): LineupWeek[] {
    let l = this.before.get(team.rosterId);
    if (!l) {
      l = this.ins.lineups(team.players.map((p) => p.id));
      this.before.set(team.rosterId, l);
    }
    return l;
  }

  side(team: Team, out: Player[], inc: Player[], valueGain: number): { pts: SidePoints; before: LineupWeek[]; after: LineupWeek[] } {
    const outIds = new Set(out.map((p) => p.id));
    const ids = [...team.players.filter((p) => !outIds.has(p.id)).map((p) => p.id), ...inc.map((p) => p.id)];
    const before = this.lineupsBefore(team);
    const after = this.ins.lineups(ids);
    const playoffs = new Set(this.ins.playoffWeeks);
    const regularSet = new Set(this.ins.regularWeeks);
    const pw = playoffWeight(this.ctx, team);
    let regular = 0;
    let po = 0;
    let weighted = 0;
    let weights = 0;
    after.forEach((a, i) => {
      const d = a.points - before[i].points;
      if (playoffs.has(a.week)) {
        po += d;
        weighted += d * pw;
        weights += pw;
      } else if (regularSet.has(a.week)) {
        regular += d;
        weighted += d;
        weights += 1;
      }
    });
    const perWeek = weights ? weighted / weights : 0;
    const edge = this.alpha * valueGain + (1 - this.alpha) * this.k * perWeek;
    return { pts: { regular, playoffs: po, perWeek, edge }, before, after };
  }

  outlook(me: Team, them: Team, give: Player[], get: Player[], myValueGain: number, theirValueGain: number): TradeOutlook {
    const mine = this.side(me, give, get, myValueGain);
    const theirs = this.side(them, get, give, theirValueGain);
    return { me: mine.pts, them: theirs.pts, notes: this.notes(mine, theirs, give, get) };
  }

  private notes(
    mine: { pts: SidePoints; before: LineupWeek[]; after: LineupWeek[] },
    theirs: { pts: SidePoints; before: LineupWeek[]; after: LineupWeek[] },
    give: Player[],
    get: Player[],
  ): string[] {
    const ins = this.ins;
    const out: string[] = [];
    const f = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(1)}`;
    const po = ins.playoffWeeks.length ? `, playoffs (wk ${ins.playoffWeeks.join("-")}) ${f(mine.pts.playoffs)}` : "";
    out.push(`Your projected lineup: ${f(mine.pts.perWeek)} pts/wk on average (total rest of regular season ${f(mine.pts.regular)}${po})`);
    const poT = ins.playoffWeeks.length ? `, playoffs ${f(theirs.pts.playoffs)}` : "";
    out.push(`Their projected lineup: ${f(theirs.pts.perWeek)} pts/wk (regular ${f(theirs.pts.regular)}${poT})`);

    // Starting holes (bye/injury/thin depth) this trade fixes or opens for me.
    const fixed: string[] = [];
    const opened: string[] = [];
    mine.after.forEach((a, i) => {
      const b = mine.before[i];
      if (b.holes.length > a.holes.length) fixed.push(`wk ${a.week}`);
      if (a.holes.length > b.holes.length) opened.push(`wk ${a.week} ${a.holes.join("/")}`);
    });
    if (fixed.length) out.push(`Fills a lineup hole (bye/injury) for you in ${fixed.join(", ")}`);
    if (opened.length) out.push(`Leaves you starting a waiver-level player in ${opened.join(", ")}`);

    for (const p of [...get, ...give]) {
      const s = this.playerLine(p);
      if (s) out.push(`${get.includes(p) ? "Get" : "Give"} ${s}`);
    }
    return out;
  }

  /** One-line outlook: projection, injury, bye and playoff matchups. */
  playerLine(p: Player): string | null {
    const ins = this.ins;
    if (!ins.player(p.id)) return null;
    const proj = ins.projected(p.id);
    const parts = [`${p.name}: ${proj.perWeek.toFixed(1)} proj pts/wk`];
    if (p.injury) parts.push(p.injury);
    const bye = ins.weekly(p.id).find((w) => w.source === "bye");
    if (bye) parts.push(`bye wk ${bye.week}`);
    const pm = ins
      .weekly(p.id)
      .filter((w) => ins.playoffWeeks.includes(w.week) && w.opp)
      .map((w) => `wk${w.week} ${w.home ? "vs" : "@"} ${w.opp} (${matchupLabel(ins, w.opp!, ins.player(p.id)!.pos)})`);
    if (pm.length) parts.push(`playoffs ${pm.join(", ")}`);
    return parts.join("; ");
  }
}

export function matchupLabel(ins: Insights, defense: string, pos: string): string {
  const d = ins.dvp(defense, pos);
  if (!d) return "?";
  if (d.rank <= 8) return "easy";
  if (d.rank >= 25) return "tough";
  return "neutral";
}
