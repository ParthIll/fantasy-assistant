// AI tools for matchups, projections, form, byes, injuries, playoff schedules and
// positional scarcity. All read-only. Outputs are compact JSON so they fit small
// free-model context windows.

import type { Insights } from "../insights/model.js";
import { matchupLabel, playoffWeight } from "../insights/trade.js";
import { SKILL_POSITIONS } from "../insights/types.js";
import { findPlayerByName, findTeam } from "../trade/finder.js";
import type { LeagueContext, Team } from "../trade/types.js";
import type { LeagueState, ToolDef } from "./tools.js";

const r1 = (x: number) => Math.round(x * 10) / 10;
const ord = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;
const POS_ENUM = { type: "string", enum: [...SKILL_POSITIONS] };

const NO_DATA =
  "Matchup and projection data isn't loaded right now (the free stats sources may be down). Use trade values and say projections are unavailable.";

function need(s: LeagueState): Insights | string {
  return s.insights ?? NO_DATA;
}

function sourceNote(ins: Insights): string {
  return ins.sources.projections === "sleeper"
    ? "Projections: Sleeper weekly projections under this league's scoring."
    : "Projections: estimated from recent points per game adjusted for opponent (Sleeper projections unavailable).";
}

function resolveTeam(ctx: LeagueContext, q: string | undefined, myRosterId: number): Team | undefined {
  if (!q || q.toLowerCase() === "me") return findTeam(ctx, myRosterId);
  const s = q.toLowerCase().trim();
  return (
    ctx.teams.find((t) => t.name.toLowerCase() === s || t.ownerName.toLowerCase() === s || String(t.rosterId) === s) ??
    ctx.teams.find((t) => t.name.toLowerCase().includes(s) || t.ownerName.toLowerCase().includes(s))
  );
}

/** Find a player anywhere: rostered in this league first, then any NFL skill player. */
function lookupPlayer(s: LeagueState, ins: Insights, name: string): { id: string; owner: string } | null {
  const hit = findPlayerByName(s.ctx, name)[0];
  if (hit && ins.player(hit.player.id)) return { id: hit.player.id, owner: hit.team.name };
  const q = name.toLowerCase().replace(/[^a-z ]/g, "").trim();
  if (!q) return null;
  const candidates = ins.allPlayers().filter((p) => {
    const n = p.name.toLowerCase().replace(/[^a-z ]/g, "");
    return n === q || n.includes(q) || n.split(" ").pop() === q;
  });
  candidates.sort((a, b) => ins.projected(b.id).perWeek - ins.projected(a.id).perWeek);
  const c = candidates[0];
  return c ? { id: c.id, owner: ins.isRostered(c.id) ? "another team" : "free agent" } : null;
}

export function playerOutlook(s: LeagueState, ins: Insights, id: string, owner: string) {
  const meta = ins.player(id)!;
  const f = ins.form(id);
  const rostered = s.ctx.teams.flatMap((t) => t.players).find((p) => p.id === id);
  const weeks = ins.weekly(id).map((w) => ({
    wk: w.week,
    opp: w.opp ? `${w.home ? "vs" : "@"} ${w.opp}` : "BYE",
    ...(w.opp ? { matchup: matchupText(ins, w.opp, meta.pos) } : {}),
    proj: r1(w.points),
    ...(ins.playoffWeeks.includes(w.week) ? { playoffs: true } : {}),
  }));
  const proj = ins.projected(id);
  return {
    name: meta.name,
    pos: meta.pos,
    nfl: meta.team,
    owner,
    ...(meta.injury ? { injury: meta.injury } : {}),
    ...(rostered ? { trade_value: rostered.value, value_change_30d: rostered.trend30Day ?? 0 } : {}),
    form: f
      ? {
          games: f.games,
          ppg: r1(f.ppg),
          last3_ppg: r1(f.last3),
          [meta.pos === "QB" ? "dropbacks_runs_last3" : "touches_targets_last3"]: r1(f.touchesLast3),
          ...(f.snapShare !== null ? { snap_share_last3: `${Math.round(f.snapShare * 100)}%` } : {}),
          ...(f.posRank ? { ppg_rank: `${meta.pos}${f.posRank}` } : {}),
        }
      : "no games this season",
    bye_week: ins.byeWeek(meta.team),
    rest_of_season: {
      proj_per_week: r1(proj.perWeek),
      vs_waiver_level: r1(ins.vorp(id)),
      ...(ins.playoffWeeks.length ? { playoff_weeks_total: r1(ins.projected(id, ins.playoffWeeks).total) } : {}),
    },
    weeks,
  };
}

function matchupText(ins: Insights, def: string, pos: string): string {
  const d = ins.dvp(def, pos);
  if (!d) return "unknown";
  return `${matchupLabel(ins, def, pos)}: ${ord(d.rank)} most pts allowed to ${pos}`;
}

export function insightTools(state: () => LeagueState): ToolDef[] {
  return [
    {
      name: "player_outlook",
      description:
        "Deep look at up to 4 players (any NFL player, rostered or free agent): injury, trade value and 30-day trend, recent form (PPG, last 3 games, touches/targets, snap share, rank), bye week, and each remaining week's opponent, matchup difficulty (defense vs position) and projected points, with fantasy playoff weeks marked.",
      parameters: {
        type: "object",
        properties: { players: { type: "array", items: { type: "string" }, description: "Player names." } },
        required: ["players"],
      },
      run: ({ players }) => {
        const s = state();
        const ins = need(s);
        if (typeof ins === "string") return ins;
        const out: unknown[] = [];
        const missing: string[] = [];
        for (const name of (players ?? []).slice(0, 4)) {
          const hit = lookupPlayer(s, ins, String(name));
          if (hit) out.push(playerOutlook(s, ins, hit.id, hit.owner));
          else missing.push(String(name));
        }
        return JSON.stringify({ note: sourceNote(ins), players: out, ...(missing.length ? { not_found: missing } : {}) });
      },
    },
    {
      name: "defense_vs_position",
      description:
        "How many fantasy points (this league's scoring) each NFL defense allows per game to a position, easiest matchups first. Recent games count a bit more. Use for matchup and start/sit questions.",
      parameters: { type: "object", properties: { position: POS_ENUM }, required: ["position"] },
      run: ({ position }) => {
        const s = state();
        const ins = need(s);
        if (typeof ins === "string") return ins;
        const table = ins.dvpTable(String(position));
        if (!table.length) return `No defense data for ${position}.`;
        const row = (d: (typeof table)[number]) => `${d.rank}. ${d.team} ${r1(d.allowed)} (${d.factor >= 1 ? "+" : ""}${Math.round((d.factor - 1) * 100)}%)`;
        return JSON.stringify({
          position,
          note: "pts allowed per game to the position, % vs league average. 1 = easiest matchup.",
          easiest: table.slice(0, 10).map(row),
          toughest: table.slice(-8).map(row),
        });
      },
    },
    {
      name: "schedule_strength",
      description:
        "Which NFL teams have the easiest and toughest remaining schedule for a position, either the rest of the season or just the fantasy playoff weeks. Also shows the user's own players at that position. Use for trade targets and playoff planning.",
      parameters: {
        type: "object",
        properties: {
          position: POS_ENUM,
          span: { type: "string", enum: ["rest_of_season", "playoffs"], description: "Default playoffs." },
        },
        required: ["position"],
      },
      run: ({ position, span }) => {
        const s = state();
        const ins = need(s);
        if (typeof ins === "string") return ins;
        const pos = String(position);
        const weeks = span === "rest_of_season" || !ins.playoffWeeks.length ? ins.remainingWeeks : ins.playoffWeeks;
        const teams = [...new Set(ins.allPlayers().map((p) => p.team).filter((t): t is string => !!t))];
        const rows = teams
          .map((t) => {
            const sf = ins.scheduleFactor(t, pos, weeks);
            const opps = weeks.map((w) => ins.opponent(t, w)).map((o) => (o ? `${o.home ? "vs" : "@"} ${o.opp}` : "BYE"));
            return { team: t, factor: sf.factor, opps };
          })
          .sort((a, b) => b.factor - a.factor);
        const fmt = (x: (typeof rows)[number]) => `${x.team} ${x.factor >= 1 ? "+" : ""}${Math.round((x.factor - 1) * 100)}% (${x.opps.join(", ")})`;
        const me = findTeam(s.ctx, s.myRosterId);
        return JSON.stringify({
          position: pos,
          weeks,
          note: "% = how much more (or less) opponents allow to this position than average",
          easiest: rows.slice(0, 8).map(fmt),
          toughest: rows.slice(-6).map(fmt),
          my_players: me.players
            .filter((p) => p.position === pos)
            .map((p) => {
              const sf = ins.scheduleFactor(ins.player(p.id)?.team ?? null, pos, weeks);
              return `${p.name}: ${sf.factor >= 1 ? "+" : ""}${Math.round((sf.factor - 1) * 100)}%`;
            }),
        });
      },
    },
    {
      name: "team_outlook",
      description:
        "A team's projected starting-lineup points for every remaining week (with league rank each week), weeks with holes from byes or injuries, projected strength by position vs the league, injured players, and playoff-race status. Omit team for the user's team.",
      parameters: { type: "object", properties: { team: { type: "string", description: "Team name, owner, or 'me'." } } },
      run: ({ team }) => {
        const s = state();
        const ins = need(s);
        if (typeof ins === "string") return ins;
        const t = resolveTeam(s.ctx, team, s.myRosterId);
        if (!t) return `No team matches "${team}". Teams: ${s.ctx.teams.map((x) => x.name).join(", ")}`;
        return JSON.stringify(teamOutlook(s.ctx, ins, t));
      },
    },
    {
      name: "positional_scarcity",
      description:
        "Replacement level by position: what the best free agents score per week vs the last starter in the league and the top 3. A big gap means the position is scarce, so good players there are worth more than raw value suggests.",
      parameters: { type: "object", properties: {} },
      run: () => {
        const s = state();
        const ins = need(s);
        if (typeof ins === "string") return ins;
        return JSON.stringify({
          note: "proj pts per week, rest of season. gap = top-3 minus waiver level.",
          positions: SKILL_POSITIONS.map((p) => {
            const l = ins.levels[p];
            return {
              pos: p,
              waiver_level: r1(l.replacement),
              last_starter: r1(l.starterCutoff),
              top3: r1(l.elite),
              gap: r1(l.elite - l.replacement),
              starters_league_wide: l.starters,
              best_free_agents: l.bestFreeAgents.map((x) => `${x.name} ${r1(x.ppw)}`),
            };
          }),
        });
      },
    },
  ];
}

export function teamOutlook(ctx: LeagueContext, ins: Insights, t: Team) {
  // Lineups for every team, so each week can be ranked.
  const all = new Map(ctx.teams.map((x) => [x.rosterId, ins.lineups(x.players.map((p) => p.id))]));
  const mine = all.get(t.rosterId)!;
  const weekly = mine.map((w, i) => {
    const rank = 1 + ctx.teams.filter((x) => all.get(x.rosterId)![i].points > w.points).length;
    return {
      wk: w.week,
      proj: r1(w.points),
      rank: `${rank}/${ctx.teams.length}`,
      ...(ins.playoffWeeks.includes(w.week) ? { playoffs: true } : {}),
      ...(w.holes.length ? { holes: w.holes.join(",") } : {}),
    };
  });
  const avgPts = (rid: number) => {
    const l = all.get(rid)!;
    return l.length ? l.reduce((a, b) => a + b.points, 0) / l.length : 0;
  };
  const overallRank = 1 + ctx.teams.filter((x) => avgPts(x.rosterId) > avgPts(t.rosterId)).length;

  // Projected starter points per position (averaged over remaining weeks) vs league.
  const posPts = (rid: number) => {
    const out: Record<string, number> = {};
    const l = all.get(rid)!;
    for (const w of l) for (const st of w.starters) out[st.pos] = (out[st.pos] ?? 0) + st.points / Math.max(1, l.length);
    return out;
  };
  const mineP = posPts(t.rosterId);
  const allP = ctx.teams.map((x) => posPts(x.rosterId));
  const byPosition = SKILL_POSITIONS.map((p) => {
    const vals = allP.map((x) => x[p] ?? 0);
    const rank = 1 + vals.filter((v) => v > (mineP[p] ?? 0)).length;
    const avgV = vals.reduce((a, b) => a + b, 0) / vals.length;
    return `${p}: ${r1(mineP[p] ?? 0)} pts/wk (rank ${rank}/${ctx.teams.length}, league avg ${r1(avgV)})`;
  });

  const sorted = [...ctx.teams].sort((a, b) => b.wins - a.wins || a.losses - b.losses);
  const injured = t.players.filter((p) => p.injury).map((p) => `${p.name} (${p.position}) ${p.injury}`);
  const byes = t.players
    .map((p) => ({ p, w: ins.weekly(p.id).find((x) => x.source === "bye")?.week }))
    .filter((x) => x.w)
    .map((x) => `${x.p.name} wk ${x.w}`);
  return {
    team: t.name,
    record: `${t.wins}-${t.losses}`,
    standing: `${sorted.findIndex((x) => x.rosterId === t.rosterId) + 1} of ${ctx.teams.length}`,
    playoff_race: playoffWeight(ctx, t) > 1 ? "in or near a playoff spot" : "outside the playoff picture",
    ...(ins.playoffWeeks.length ? { fantasy_playoff_weeks: ins.playoffWeeks } : {}),
    proj_points_rank: `${overallRank} of ${ctx.teams.length} (avg ${r1(avgPts(t.rosterId))}/wk)`,
    weekly,
    by_position: byPosition,
    ...(injured.length ? { injured } : {}),
    ...(byes.length ? { byes_remaining: byes } : {}),
    note: sourceNote(ins) + " holes = a starting spot filled at waiver level.",
  };
}
