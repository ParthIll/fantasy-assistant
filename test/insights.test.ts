import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildInsights, playoffWeeksFor, type InsightsInput, type PlayerMeta } from "../src/insights/model.js";
import { fantasyPoints, PPR_SCORING } from "../src/insights/scoring.js";
import { clearInsightsMemo, loadSeasonData, parseCsv } from "../src/insights/sources.js";
import { TradeLens } from "../src/insights/trade.js";
import type { Game, SeasonData, StatLine } from "../src/insights/types.js";
import { evaluateTrade, findTrades } from "../src/trade/finder.js";
import type { LeagueContext, Player } from "../src/trade/types.js";

const sample = JSON.parse(readFileSync(new URL("./fixtures/sleeper-sample.json", import.meta.url), "utf8"));

describe("league scoring", () => {
  it("matches Sleeper's PPR total for a real box score", () => {
    const gibbs = sample.stats_week12[0].stats;
    expect(fantasyPoints(gibbs, PPR_SCORING)).toBeCloseTo(48.2, 1);
  });

  it("applies league-specific bonuses like TE premium", () => {
    const te = { rec: 5, rec_yd: 50, bonus_rec_te: 5 };
    expect(fantasyPoints(te, { ...PPR_SCORING, bonus_rec_te: 0.5 })).toBeCloseTo(12.5);
  });
});

describe("data sources", () => {
  it("parses Sleeper stats, projections and schedule", async () => {
    clearInsightsMemo();
    const fetcher = async (url: string) => {
      if (url.includes("/projections/")) return JSON.stringify(url.includes("/14?") ? sample.projections_week14 : []);
      if (url.includes("/stats/")) return JSON.stringify(url.includes("/12?") ? sample.stats_week12 : []);
      if (url.includes("/schedule/")) return JSON.stringify(sample.schedule);
      throw new Error("unexpected " + url);
    };
    const d = await loadSeasonData({ season: "2026", currentWeek: 13, lastWeek: 14, fetcher });
    expect(d.sources).toEqual({ stats: "sleeper", schedule: "sleeper", projections: "sleeper" });
    expect(d.stats.filter((l) => l.week === 12).map((l) => l.playerId).sort()).toEqual(["9221", "9488"]);
    expect(d.stats[0].opp).toBe("CHI");
    // Tiny projections and non-skill positions are dropped.
    expect(d.projections.map((p) => p.playerId).sort()).toEqual(["9221", "9488"]);
    expect(d.schedule[0]).toEqual({ week: 1, home: "CAR", away: "CHI" });
  });

  it("falls back to nflverse when Sleeper is unreachable", async () => {
    clearInsightsMemo();
    const stats = [
      "player_id,position,season,week,season_type,team,opponent_team,receptions,targets,receiving_yards,receiving_tds,carries,rushing_yards,fantasy_points_ppr,headshot_url",
      '00-1,WR,2026,1,REG,LA,SEA,5,8,60,1,0,0,17,"https://x/a,b"',
    ].join("\n");
    const games = "season,game_type,week,home_team,away_team\n2026,REG,1,LA,SEA\n2025,REG,1,KC,BAL\n";
    const ids = "gsis_id,sleeper_id\n00-1,111\n";
    const fetcher = async (url: string) => {
      if (url.includes("api.sleeper.com")) throw new Error("blocked");
      if (url.includes("stats_player_week")) return stats;
      if (url.includes("games.csv")) return games;
      if (url.includes("db_playerids")) return ids;
      throw new Error("unexpected " + url);
    };
    const d = await loadSeasonData({ season: "2026", currentWeek: 2, lastWeek: 3, fetcher });
    expect(d.sources).toEqual({ stats: "nflverse", schedule: "nflverse", projections: "none" });
    expect(d.stats[0]).toMatchObject({ playerId: "111", team: "LAR", opp: "SEA", stats: { rec: 5, rec_yd: 60, rec_td: 1 } });
    expect(d.schedule).toEqual([{ week: 1, home: "LAR", away: "SEA" }]);
    expect(d.warnings.length).toBe(1);
  });

  it("parses quoted CSV fields", () => {
    expect(parseCsv('a,b\n"x,1","say ""hi"""\n')).toEqual([{ a: "x,1", b: 'say "hi"' }]);
  });
});

// ---------- a small synthetic NFL ----------
// Four NFL teams. DDD's defense is awful against RBs. AAA and BBB are on bye in week 5.
const NFL = ["AAA", "BBB", "CCC", "DDD"];
const PAIRS: Record<number, [string, string][]> = {
  1: [["AAA", "BBB"], ["CCC", "DDD"]],
  2: [["AAA", "CCC"], ["BBB", "DDD"]],
  3: [["AAA", "DDD"], ["BBB", "CCC"]],
  4: [["AAA", "BBB"], ["CCC", "DDD"]],
  5: [["CCC", "DDD"]],
  6: [["AAA", "BBB"]],
  7: [["AAA", "CCC"], ["BBB", "DDD"]],
  8: [["AAA", "DDD"], ["BBB", "CCC"]],
};
const schedule: Game[] = Object.entries(PAIRS).flatMap(([w, gs]) => gs.map(([home, away]) => ({ week: Number(w), home, away })));

const players: Record<string, PlayerMeta> = {};
const mk = (id: string, pos: string, team: string, injury: string | null = null) => (players[id] = { id, name: `${team} ${pos} ${id}`, pos, team, injury });
for (const t of NFL) {
  mk(`${t}-QB`, "QB", t);
  mk(`${t}-RB1`, "RB", t);
  mk(`${t}-RB2`, "RB", t);
  mk(`${t}-WR1`, "WR", t);
  mk(`${t}-WR2`, "WR", t);
  mk(`${t}-TE`, "TE", t);
}
const baseline: Record<string, number> = { QB: 18, RB1: 14, RB2: 8, WR1: 15, WR2: 9, TE: 8 };

function statsFor(): StatLine[] {
  const out: StatLine[] = [];
  for (let w = 1; w <= 4; w++) {
    for (const [h, a] of PAIRS[w]) {
      for (const [team, opp] of [[h, a], [a, h]]) {
        for (const slot of Object.keys(baseline)) {
          const id = `${team}-${slot}`;
          const pos = players[id].pos;
          let pts = baseline[slot];
          if (pos === "RB" && opp === "DDD") pts += 10; // DDD can't stop the run
          // Express points as receptions + yards so league scoring reproduces them.
          out.push({ playerId: id, week: w, pos, team, opp, stats: { gp: 1, rec: pts / 2, rec_yd: pts * 5 } });
        }
      }
    }
  }
  return out;
}

function input(over: Partial<InsightsInput> = {}, data: Partial<SeasonData> = {}): InsightsInput {
  return {
    data: {
      season: "2026",
      stats: statsFor(),
      schedule,
      projections: [],
      sources: { stats: "sleeper", schedule: "sleeper", projections: "none" },
      warnings: [],
      ...data,
    },
    scoring: PPR_SCORING,
    currentWeek: 5,
    playoffWeeks: [7, 8],
    regularSeasonEnd: 6,
    players,
    rostered: new Set(Object.keys(players).filter((id) => !id.endsWith("RB2") && !id.endsWith("WR2"))),
    numTeams: 2,
    slots: ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "K", "DEF"],
    ...over,
  };
}

describe("insights model", () => {
  const ins = buildInsights(input());

  it("ranks defenses by points allowed to a position", () => {
    expect(ins.dvp("DDD", "RB")!.rank).toBe(1);
    expect(ins.dvp("DDD", "RB")!.factor).toBeGreaterThan(1.2);
    expect(ins.dvp("DDD", "WR")!.factor).toBeCloseTo(1, 1);
  });

  it("finds byes and projects zero on a bye", () => {
    expect(ins.byeWeek("AAA")).toBe(5);
    const w = ins.weekly("AAA-RB1");
    expect(w.find((x) => x.week === 5)).toMatchObject({ opp: null, points: 0, source: "bye" });
  });

  it("projects more against a soft defense", () => {
    const w = ins.weekly("AAA-RB1");
    const vsDDD = w.find((x) => x.week === 8)!; // @ DDD
    const vsCCC = w.find((x) => x.week === 7)!; // vs CCC
    expect(vsDDD.opp).toBe("DDD");
    expect(vsDDD.points).toBeGreaterThan(vsCCC.points);
  });

  it("tracks form and positional rank", () => {
    const f = ins.form("AAA-RB1")!;
    expect(f.games).toBe(4);
    expect(f.ppg).toBeGreaterThan(14); // includes the week-3 game vs DDD
    expect(f.posRank).not.toBeNull();
  });

  it("zeroes out injured players", () => {
    const hurt = buildInsights(input({ players: { ...players, "CCC-RB1": { ...players["CCC-RB1"], injury: "Out" } } }));
    expect(hurt.weekly("CCC-RB1")[0].points).toBe(0);
    expect(hurt.weekly("CCC-RB1")[1]).toMatchObject({ week: 6, source: "bye" });
    expect(hurt.weekly("CCC-RB1")[2].points).toBeGreaterThan(0);
    const ir = buildInsights(input({ players: { ...players, "CCC-RB1": { ...players["CCC-RB1"], injury: "IR" } } }));
    expect(ir.projected("CCC-RB1").total).toBe(0);
  });

  it("uses Sleeper projections under league scoring when available", () => {
    const withProj = buildInsights(
      input({}, {
        projections: [{ playerId: "CCC-WR1", week: 5, team: "CCC", opp: "DDD", stats: { rec: 10, rec_yd: 100, pts_ppr: 20 } }],
        sources: { stats: "sleeper", schedule: "sleeper", projections: "sleeper" },
      }),
    );
    const w5 = withProj.weekly("CCC-WR1").find((w) => w.week === 5)!;
    expect(w5).toMatchObject({ source: "sleeper", points: 20 });
    // Week 7 isn't published yet (too few projections): fall back to our own estimate.
    expect(withProj.weekly("CCC-WR1").find((w) => w.week === 7)).toMatchObject({ source: "model" });
    expect(withProj.weekly("CCC-WR1").find((w) => w.week === 7)!.points).toBeGreaterThan(0);
  });

  it("treats a player missing from a published Sleeper week as not playing", () => {
    const filler = Array.from({ length: 200 }, (_, i) => ({ playerId: `x${i}`, week: 7, team: "AAA", opp: "CCC", stats: { pts_ppr: 5 } }));
    const withProj = buildInsights(
      input({}, { projections: filler, sources: { stats: "sleeper", schedule: "sleeper", projections: "sleeper" } }),
    );
    expect(withProj.weekly("CCC-WR1").find((w) => w.week === 7)).toMatchObject({ source: "sleeper", points: 0 });
    expect(withProj.weekly("CCC-WR1").find((w) => w.week === 8)!.source).toBe("model");
  });

  it("sets replacement level from the free agents", () => {
    expect(ins.levels.RB.replacement).toBeGreaterThan(0);
    expect(ins.levels.RB.bestFreeAgents.every((x) => x.id.endsWith("RB2"))).toBe(true);
    expect(ins.levels.RB.elite).toBeGreaterThan(ins.levels.RB.replacement);
  });

  it("fills bye-week holes at waiver level in lineups", () => {
    const roster = ["AAA-QB", "AAA-RB1", "BBB-RB1", "AAA-WR1", "BBB-WR1", "AAA-TE", "CCC-QB"];
    const l = ins.lineups(roster);
    const wk5 = l.find((x) => x.week === 5)!;
    expect(wk5.holes.length).toBeGreaterThan(0);
    expect(wk5.starters.find((s) => s.pos === "QB")!.id).toBe("CCC-QB");
    expect(l.find((x) => x.week === 6)!.holes.length).toBeLessThan(wk5.holes.length);
  });

  it("works out fantasy playoff weeks from league settings", () => {
    expect(playoffWeeksFor(15, 6, 0)).toEqual([15, 16, 17]);
    expect(playoffWeeksFor(16, 4, 0)).toEqual([16, 17]);
    expect(playoffWeeksFor(15, 4, 1)).toEqual([15, 16, 17]);
    expect(playoffWeeksFor(null, 4)).toEqual([]);
  });
});

describe("trades with projections", () => {
  const SLOTS = ["QB", "RB", "RB", "WR", "WR", "TE"];
  const ins = buildInsights(input({ slots: SLOTS }));
  const P = (id: string, value: number): Player => ({
    id,
    name: players[id].name,
    position: players[id].pos,
    nflTeam: players[id].team,
    age: 25,
    injury: null,
    value,
  });
  // My team: deep at RB, no real WR2. Their team: deep at WR, thin at RB.
  const ctx: LeagueContext = {
    settings: {
      leagueId: "x",
      name: "test",
      season: "2026",
      slots: SLOTS,
      numTeams: 2,
      superflex: false,
      ppr: 1,
      dynasty: false,
      tradeDeadlineWeek: 6,
      playoffWeekStart: 7,
      scoring: PPR_SCORING,
      playoffTeams: 2,
    },
    teams: [
      {
        rosterId: 1,
        ownerId: "me",
        name: "Mine",
        ownerName: "me",
        wins: 4,
        losses: 0,
        players: [P("AAA-QB", 3000), P("AAA-RB1", 5000), P("CCC-RB1", 5000), P("DDD-RB1", 4800), P("AAA-WR1", 5000), P("AAA-TE", 2000)],
      },
      {
        rosterId: 2,
        ownerId: "them",
        name: "Theirs",
        ownerName: "them",
        wins: 2,
        losses: 2,
        players: [P("BBB-QB", 3000), P("BBB-RB1", 5000), P("BBB-WR1", 5000), P("CCC-WR1", 4900), P("DDD-WR1", 4900), P("BBB-TE", 2000)],
      },
    ],
  };

  it("explains a trade in projected lineup points", () => {
    const t = evaluateTrade(ctx, 1, 2, [ctx.teams[0].players[3]], [ctx.teams[1].players[3]], ins);
    expect(t.outlook).toBeDefined();
    expect(t.outlook!.me.perWeek).toBeGreaterThan(0); // a WR2 beats a 3rd RB on my bench
    expect(t.outlook!.them.perWeek).toBeGreaterThan(0); // they get a 2nd RB
    expect(t.outlook!.notes[0]).toMatch(/pts\/wk/);
    expect(t.outlook!.notes.some((n) => n.startsWith("Get CCC WR"))).toBe(true);
  });

  it("finds the swap that fixes both lineups", () => {
    const trades = findTrades(ctx, 1, { insights: ins, minGain: 50, maxPerSide: 1 });
    expect(trades.length).toBeGreaterThan(0);
    const top = trades[0];
    expect(top.give[0].position).toBe("RB");
    expect(top.get[0].position).toBe("WR");
    expect(top.outlook!.me.perWeek).toBeGreaterThan(0);
  });

  it("weights playoff weeks more for contenders", () => {
    const lens = new TradeLens(ctx, ins);
    expect(lens.alpha).toBe(0.25);
    expect(lens.k).toBeGreaterThan(0);
  });
});
