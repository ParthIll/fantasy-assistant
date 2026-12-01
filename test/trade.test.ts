import { describe, expect, it } from "vitest";
import { bestLineup, teamStrength } from "../src/trade/lineup.js";
import { analyzeLeague } from "../src/trade/analysis.js";
import { evaluateTrade, fairness, findPlayerByName, findTrades } from "../src/trade/finder.js";
import type { Player } from "../src/trade/types.js";
import { fixtureLeague } from "./fixtureLeague.js";

const P = (id: string, position: string, value: number, injury: string | null = null): Player => ({
  id, name: `P${id}`, position, nflTeam: null, age: null, injury, value,
});

describe("lineup", () => {
  it("fills dedicated slots before flex", () => {
    const players = [P("1", "WR", 9000), P("2", "WR", 8000), P("3", "WR", 7000), P("4", "RB", 3000), P("5", "TE", 1000)];
    const { filled } = bestLineup(players, ["RB", "WR", "WR", "TE", "FLEX"]);
    expect(filled.map((p) => p?.id)).toEqual(["4", "1", "2", "5", "3"]);
  });

  it("skips IR players", () => {
    const { starters } = bestLineup([P("1", "QB", 9000, "IR"), P("2", "QB", 2000)], ["QB"]);
    expect(starters[0].id).toBe("2");
  });

  it("superflex prefers a second QB when he is the best option", () => {
    const { filled } = bestLineup([P("1", "QB", 8000), P("2", "QB", 6000), P("3", "WR", 5000)], ["QB", "SUPER_FLEX"]);
    expect(filled.map((p) => p?.id)).toEqual(["1", "2"]);
  });
});

describe("fairness", () => {
  it("gives a premium to the single best player", () => {
    const stud = [P("1", "RB", 8000)];
    const twoHalves = [P("2", "RB", 4000), P("3", "WR", 4000)];
    const f = fairness(stud, twoHalves);
    expect(f).toBeGreaterThan(0.7);
    expect(f).toBeLessThan(0.85);
  });
});

describe("fixture league", () => {
  const ctx = fixtureLeague();

  it("builds 12 full rosters", () => {
    expect(ctx.teams).toHaveLength(12);
    for (const t of ctx.teams) expect(t.players).toHaveLength(15);
  });

  it("finds needs and surpluses that differ by team", () => {
    const reports = analyzeLeague(ctx);
    const qbHeavy = reports.find((r) => r.team.rosterId === 3)!; // drafted extra QBs
    expect(qbHeavy.surplus.some((s) => s.player.position === "QB")).toBe(true);
    expect(new Set(reports.map((r) => r.needs[0]?.position)).size).toBeGreaterThan(1);
  });

  it("only returns trades that help both teams and are near fair", () => {
    for (const myId of [1, 3, 4, 9]) {
      const trades = findTrades(ctx, myId);
      expect(trades.length).toBeGreaterThan(0);
      for (const t of trades) {
        expect(t.myGain).toBeGreaterThan(0);
        expect(t.theirGain).toBeGreaterThan(0);
        expect(t.fairness).toBeGreaterThanOrEqual(0.8);
        expect(t.give.length + t.get.length).toBeLessThanOrEqual(4);
      }
    }
  });

  it("honors mustGet, untouchable and partner filters", () => {
    const target = ctx.teams[6].players.sort((a, b) => b.value - a.value)[2];
    const mine = ctx.teams[0].players.sort((a, b) => b.value - a.value)[0];
    const trades = findTrades(ctx, 1, { mustGet: [target.id], untouchable: [mine.id], minFairness: 0.7 });
    for (const t of trades) {
      expect(t.partnerRosterId).toBe(7);
      expect(t.get.map((p) => p.id)).toContain(target.id);
      expect(t.give.map((p) => p.id)).not.toContain(mine.id);
    }
  });

  it("evaluates a lopsided trade as bad for the side giving value away", () => {
    const me = ctx.teams[0];
    const them = ctx.teams[1];
    const myBest = [...me.players].sort((a, b) => b.value - a.value)[0];
    const theirWorst = [...them.players].sort((a, b) => a.value - b.value)[0];
    const t = evaluateTrade(ctx, 1, 2, [myBest], [theirWorst]);
    expect(t.myGain).toBeLessThan(0);
    expect(t.fairness).toBeLessThan(0.3);
  });

  it("resolves player names", () => {
    const p = ctx.teams[0].players[0];
    const last = p.name.split(" ").slice(-1)[0];
    expect(findPlayerByName(ctx, last).map((h) => h.player.id)).toContain(p.id);
    expect(findPlayerByName(ctx, p.name.toUpperCase())[0].player.id).toBe(p.id);
  });

  it("team strength counts depth but less than starters", () => {
    const s = teamStrength(ctx.teams[0], ctx.settings);
    expect(s.benchValue).toBeGreaterThan(0);
    expect(s.benchValue).toBeLessThan(s.starterValue);
  });
});
