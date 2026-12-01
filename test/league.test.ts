import { describe, expect, it } from "vitest";
import { makeTools } from "../src/ai/tools.js";
import { formatStandings } from "../src/assistant/format.js";
import { clearPlayersMemo, type Fetcher } from "../src/sleeper/client.js";
import { SleeperProvider } from "../src/sleeper/provider.js";

// A tiny 4-team league in Sleeper's JSON shapes.
const players = {
  "1": { player_id: "1", full_name: "Josh Allen", position: "QB", team: "BUF", search_rank: 1, active: true },
  "2": { player_id: "2", full_name: "Bijan Robinson", position: "RB", team: "ATL", search_rank: 2, active: true },
  "3": { player_id: "3", full_name: "Ja'Marr Chase", position: "WR", team: "CIN", search_rank: 3, active: true },
  "4": { player_id: "4", full_name: "Kenneth Walker III", position: "RB", team: "SEA", search_rank: 20, active: true },
  "5": { player_id: "5", full_name: "Free Agent Rb", position: "RB", team: "NYJ", search_rank: 50, active: true },
  "6": { player_id: "6", full_name: "Hurt Wr", position: "WR", team: "MIA", search_rank: 10, active: true, injury_status: "IR" },
  "7": { player_id: "7", full_name: "Retired Guy", position: "WR", team: null, search_rank: 5, active: false },
  "8": { player_id: "8", full_name: "Some Punter", position: "P", team: "KC", search_rank: 4, active: true },
  "9": { player_id: "9", full_name: "Trending Wr", position: "WR", team: "DAL", search_rank: 60, active: true },
  KC: { player_id: "KC", first_name: "Kansas City", last_name: "Chiefs", position: "DEF", team: "KC" },
};

const roster = (id: number, owner: string, ps: string[], w: number, l: number, pf: number) => ({
  roster_id: id,
  owner_id: owner,
  league_id: "L1",
  players: ps,
  starters: ps.slice(0, 1),
  reserve: [],
  taxi: null,
  settings: { wins: w, losses: l, ties: 0, fpts: pf, fpts_decimal: 50, fpts_against: 100, waiver_position: id },
});

const data: Record<string, unknown> = {
  "/state/nfl": { week: 12, display_week: 12, season: "2026", season_type: "regular", leg: 12 },
  "/league/L1": {
    league_id: "L1",
    name: "Test League",
    season: "2026",
    status: "in_season",
    sport: "nfl",
    total_rosters: 4,
    roster_positions: ["QB", "RB", "WR", "FLEX", "DEF", "BN"],
    scoring_settings: { rec: 0.5 },
    settings: { waiver_type: 2, waiver_budget: 100, playoff_week_start: 15 },
  },
  "/league/L1/users": [
    { user_id: "u1", display_name: "alice", avatar: null, metadata: { team_name: "Alice's Aces" } },
    { user_id: "u2", display_name: "bob", avatar: null },
    { user_id: "u3", display_name: "cara", avatar: null },
    { user_id: "u4", display_name: "dan", avatar: null },
  ],
  "/league/L1/rosters": [
    roster(1, "u1", ["1"], 8, 3, 1200),
    roster(2, "u2", ["2"], 8, 3, 1300),
    roster(3, "u3", ["3"], 5, 6, 1100),
    roster(4, "u4", ["4", "KC"], 1, 10, 900),
  ],
  "/league/L1/matchups/12": [
    { roster_id: 1, matchup_id: 1, points: 110.5, starters: ["1"], starters_points: [30.2], players: ["1"] },
    { roster_id: 2, matchup_id: 1, points: 99.1, starters: ["2"], starters_points: [20], players: ["2"] },
    { roster_id: 3, matchup_id: 2, points: 80, starters: ["3"], players: ["3"] },
    { roster_id: 4, matchup_id: 2, points: 70, starters: ["4"], players: ["4"] },
  ],
  "/players/nfl": players,
  "/players/nfl/trending/add?lookback_hours=24&limit=200": [{ player_id: "9", count: 5000 }],
};

const fetcher: Fetcher = async (path) => {
  if (!(path in data)) throw new Error(`no fixture for ${path}`);
  return structuredClone(data[path]);
};

function provider() {
  clearPlayersMemo();
  return new SleeperProvider("L1", fetcher);
}

describe("SleeperProvider", () => {
  it("normalizes league settings", async () => {
    const l = await provider().getLeague();
    expect(l).toMatchObject({ name: "Test League", scoringType: "half_ppr", usesFaab: true, faabBudget: 100, currentWeek: 12 });
  });

  it("sorts standings by record, then points for", async () => {
    const s = await provider().getStandings();
    expect(s.map((r) => r.teamName)).toEqual(["bob", "Alice's Aces", "cara", "dan"]);
    expect(s[0].pointsFor).toBe(1300.5);
    expect(formatStandings(s).split("\n")[0]).toBe("1. bob 8-3  PF 1300.5  PA 100.0");
  });

  it("uses team names and resolves players", async () => {
    const t = await provider().findTeam("alice");
    expect(t?.name).toBe("Alice's Aces");
    expect(t?.starters[0].name).toBe("Josh Allen");
    expect(t?.faabRemaining).toBe(100);
    const dan = await provider().findTeam("DAN");
    expect(dan?.bench.map((p) => p.name)).toEqual(["Kansas City Chiefs"]);
  });

  it("pairs matchups and attaches starter points", async () => {
    const ms = await provider().getMatchups();
    expect(ms).toHaveLength(2);
    expect(ms[0].home.teamName).toBe("Alice's Aces");
    expect(ms[0].away?.teamName).toBe("bob");
    expect(ms[0].home.starters[0].points).toBe(30.2);
  });

  it("lists available players: unrostered, league positions, NFL team, healthy first", async () => {
    const a = await provider().getAvailablePlayers();
    const names = a.map((p) => p.name);
    expect(names).not.toContain("Josh Allen"); // rostered
    expect(names).not.toContain("Some Punter"); // P not a lineup slot
    expect(names).not.toContain("Retired Guy"); // no NFL team
    expect(names).not.toContain("Hurt Wr"); // on IR
    expect(names).toEqual(["Free Agent Rb", "Trending Wr"]);
    expect(a[1].trendingAdds24h).toBe(5000);

    const withIr = await provider().getAvailablePlayers({ includeInjured: true });
    expect(withIr.map((p) => p.name)).toContain("Hurt Wr");

    const rbs = await provider().getAvailablePlayers({ position: "rb" });
    expect(rbs.map((p) => p.name)).toEqual(["Free Agent Rb"]);
  });

  it("trending available is sorted by adds", async () => {
    const t = await provider().getTrendingAvailable();
    expect(t.map((p) => p.name)).toEqual(["Trending Wr"]);
  });

  it("finds players by partial name and shows owner", async () => {
    const r = await provider().findPlayers("bijan");
    expect(r[0]).toMatchObject({ name: "Bijan Robinson", ownedBy: { teamName: "bob" } });
    const w = await provider().findPlayers("kenneth walker");
    expect(w[0].name).toBe("Kenneth Walker III");
    const fa = await provider().findPlayers("free agent");
    expect(fa[0].ownedBy).toBeNull();
  });

  it("finds a user's own team", async () => {
    expect((await provider().teamForUser("u3"))?.name).toBe("cara");
  });
});

describe("chat tools", () => {
  it("run against the provider without calling the AI", async () => {
    const p = provider();
    const me = await p.findTeam("alice");
    const tools = makeTools(() => ({ provider: p, myTeam: me, ctx: { settings: {} as any, teams: [] }, myRosterId: 1 }));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    expect(await byName.get_team_roster.run({ team: "me" })).toContain("Alice's Aces");
    expect(await byName.get_team_roster.run({ team: "zzz" })).toContain('No team matched "zzz"');
    expect(await byName.search_player.run({ name: "chase" })).toContain("on cara");
    expect(await byName.get_matchups.run({ week: 12 })).toContain("Alice's Aces 110.50 vs bob 99.10");
  });
});
