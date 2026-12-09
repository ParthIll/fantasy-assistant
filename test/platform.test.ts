// Yahoo, ESPN and the move flow, all against fakes. No request leaves this machine,
// and nothing is ever sent to a real league.
import { describe, expect, it } from "vitest";
import { EspnProvider, type EspnTransport } from "../src/espn/provider.js";
import { IdMapper } from "../src/platform/ids.js";
import { LeagueHub, LeagueLoader } from "../src/platform/league.js";
import type { LeagueProvider, Move } from "../src/platform/types.js";
import { Engine } from "../src/texting/engine.js";
import { YahooProvider } from "../src/yahoo/provider.js";
import { pickLeague, yahooLeagues } from "../src/yahoo/league.js";
import { buildWorld, LEAGUE_KEY, WEEK } from "./world.js";

describe("IdMapper", () => {
  const players: any = {
    "4046": { full_name: "Patrick Mahomes", position: "QB", team: "KC" },
    "100": { full_name: "Mike Williams", position: "WR", team: "PIT" },
    "101": { full_name: "Mike Williams", position: "WR", team: "LAC" },
  };
  const m = new IdMapper("yahoo", { "30123": "4046" }, players);
  it("uses the id table first", () => expect(m.toSleeper("30123", { name: "x", position: "QB", team: null })).toBe("4046"));
  it("falls back to name and position, ignoring suffixes", () => expect(m.toSleeper("9", { name: "Patrick Mahomes II", position: "QB", team: "KC" })).toBe("4046"));
  it("matches a unique name", () => expect(m.toSleeper("9", { name: "patrick mahomes", position: "QB", team: null })).toBe("4046"));
  it("breaks name ties by team", () => expect(m.toSleeper("9", { name: "Mike Williams", position: "WR", team: "LAC" })).toBe("101"));
  it("keeps a native id it can't place", () => expect(m.toSleeper("9", { name: "Mike Williams", position: "WR", team: null })).toBe("yahoo:9"));
  it("keys team defenses by team", () => expect(m.toSleeper("100024", { name: "Chargers", position: "DEF", team: "LAC" })).toBe("LAC"));
});

describe("Yahoo provider (fake Yahoo API)", () => {
  it("finds the user's leagues and picks one", async () => {
    const w = buildWorld();
    const ls = await yahooLeagues(w.transport);
    expect(ls).toHaveLength(1);
    expect(ls[0].key).toBe(LEAGUE_KEY);
    expect(pickLeague(ls, { leagueId: "777" })?.key).toBe(LEAGUE_KEY);
    expect(pickLeague(ls, { leagueName: "fixture" })?.key).toBe(LEAGUE_KEY);
  });

  it("reads settings, teams, standings, matchups and transactions", async () => {
    const w = buildWorld();
    const s = await w.loader.get();
    const p = s.provider;
    expect(p.platform).toBe("yahoo");
    expect(p.capabilities.writes).toBe(true);
    const info = await p.getLeague();
    expect(info).toMatchObject({ platform: "yahoo", numTeams: 12, usesFaab: true, playoffWeekStart: 15, currentWeek: WEEK, scoringType: "ppr" });
    const set = await (p as YahooProvider).getSettings();
    expect([...set.slots].sort()).toEqual(["FLEX", "FLEX", "QB", "RB", "RB", "TE", "WR", "WR"]);
    expect(set.scoring).toMatchObject({ rec: 1, pass_td: 4, pass_int: -1, rush_yd: 0.1 });
    expect(set.tradeDeadlineWeek).toBe(11);

    expect(s.myTeam?.name).toBe(w.facts.myTeamName);
    expect(s.myTeam?.faabRemaining).toBe(97);
    const mine = [...s.myTeam!.starters, ...s.myTeam!.bench];
    // Every player resolved to a Sleeper id, including the one missing from the id table (name fallback).
    expect(mine.every((x) => /^\d+$/.test(x.id))).toBe(true);
    expect(mine.every((x) => x.key && /^449\.p\.\d+$/.test(x.key))).toBe(true);
    expect(mine.find((x) => x.name === w.facts.injuredStarter)?.injuryStatus).toBe("Out");
    expect(s.myTeam!.starters.find((x) => x.name === w.facts.flexStarter)?.slot).toBe("FLEX");

    const st = await p.getStandings();
    expect(st[0]).toMatchObject({ rank: 1, wins: 12, losses: 1, teamName: w.facts.myTeamName });
    const ms = await p.getMatchups(WEEK);
    expect(ms).toHaveLength(6);
    expect(ms[0].home.teamName).toBe(w.facts.myTeamName);
    const tx = await p.getTransactions([WEEK]);
    expect(tx[0]).toMatchObject({ type: "waiver", bid: 7 });
    expect(tx[0].teams[0].adds).toHaveLength(1);
    expect(tx[0].teams[0].drops).toHaveLength(1);
  });

  it("finds free agents with trending adds, and players anywhere by name", async () => {
    const w = buildWorld();
    const s = await w.loader.get();
    const fa = await s.provider.getAvailablePlayers({ limit: 5 });
    expect(fa[0].name).toBe(w.facts.hotFreeAgent);
    expect(fa[0].trendingAdds24h).toBe(41250);
    const hit = await s.provider.findPlayers(w.facts.otherTeamPlayer);
    expect(hit[0].ownedBy?.teamName).toBe(w.facts.otherTeamName);
  });

  it("builds the exact XML Yahoo expects for each move", async () => {
    const w = buildWorld();
    const s = await w.loader.get();
    const p = s.provider as YahooProvider;
    const add = (await p.findPlayers(w.facts.hotFreeAgent))[0];
    const drop = s.myTeam!.bench[0];
    const claim = await p.moveRequest({ kind: "add_drop", add: [add], drop: [drop], faabBid: 12 });
    expect(claim.method).toBe("POST");
    expect(claim.path).toBe(`league/${LEAGUE_KEY}/transactions`);
    expect(claim.xml).toContain("<type>add/drop</type>");
    expect(claim.xml).toContain("<faab_bid>12</faab_bid>");
    expect(claim.xml).toContain(`<player_key>${add.key}</player_key>`);
    expect(claim.xml).toContain(`<destination_team_key>${LEAGUE_KEY}.t.1</destination_team_key>`);
    expect(claim.xml).toContain(`<source_team_key>${LEAGUE_KEY}.t.1</source_team_key>`);

    const other = (await p.findPlayers(w.facts.otherTeamPlayer))[0];
    const trade = await p.moveRequest({ kind: "trade", partnerTeamId: "5", partnerName: w.facts.otherTeamName, give: [s.myTeam!.starters[0]], get: [other], note: "fair & square <3" });
    expect(trade.xml).toContain("<type>pending_trade</type>");
    expect(trade.xml).toContain(`<trader_team_key>${LEAGUE_KEY}.t.1</trader_team_key>`);
    expect(trade.xml).toContain(`<tradee_team_key>${LEAGUE_KEY}.t.5</tradee_team_key>`);
    expect(trade.xml).toContain("<trade_note>fair &amp; square &lt;3</trade_note>");

    const lineup = await p.moveRequest({ kind: "lineup", week: 14, changes: [{ player: drop, from: "BN", to: "FLEX" }, { player: s.myTeam!.starters[0], from: "QB", to: "BN" }] });
    expect(lineup.method).toBe("PUT");
    expect(lineup.path).toBe(`team/${LEAGUE_KEY}.t.1/roster`);
    expect(lineup.xml).toContain("<coverage_type>week</coverage_type>");
    expect(lineup.xml).toContain("<week>14</week>");
    expect(lineup.xml).toContain("<position>W/R/T</position>");
    expect(lineup.xml).toContain("<position>BN</position>");
  });

  it("does a dry run unless live moves are on", async () => {
    const w = buildWorld({ liveMoves: false });
    const s = await w.loader.get();
    const move: Move = { kind: "add_drop", add: [(await s.provider.findPlayers(w.facts.hotFreeAgent))[0]], drop: [s.myTeam!.bench[0]] };
    const r = await s.provider.execute!(move);
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/dry run/i);
    expect(w.transport.sent).toHaveLength(0);
  });

  it("sends the move when live moves are on (to the fake API only)", async () => {
    const w = buildWorld({ liveMoves: true });
    const s = await w.loader.get();
    const move: Move = { kind: "add_drop", add: [(await s.provider.findPlayers(w.facts.hotFreeAgent))[0]], drop: [s.myTeam!.bench[0]], faabBid: 5 };
    const r = await s.provider.execute!(move);
    expect(r.ok).toBe(true);
    expect(w.transport.sent).toHaveLength(1);
    expect(w.transport.sent[0].xml).toContain("<faab_bid>5</faab_bid>");
  });
});

describe("ESPN provider (fake ESPN API)", () => {
  const league = {
    id: 555,
    seasonId: 2026,
    scoringPeriodId: 14,
    status: { currentMatchupPeriod: 14, isActive: true },
    members: [
      { id: "{AAA-111}", displayName: "parth" },
      { id: "{BBB-222}", displayName: "rival" },
    ],
    settings: {
      name: "Office League",
      rosterSettings: { lineupSlotCounts: { 0: 1, 2: 2, 4: 2, 6: 1, 23: 1, 16: 1, 17: 1, 20: 6, 21: 1 } },
      scoringSettings: { scoringItems: [{ statId: 53, points: 0.5 }, { statId: 4, points: 4 }, { statId: 24, points: 0.1 }] },
      acquisitionSettings: { isUsingAcquisitionBudget: true, acquisitionBudget: 100 },
      scheduleSettings: { matchupPeriodCount: 14, playoffTeamCount: 4 },
    },
    teams: [
      {
        id: 1, name: "Parth's Team", owners: ["{AAA-111}"], record: { overall: { wins: 9, losses: 4, pointsFor: 1400 } },
        transactionCounter: { acquisitionBudgetSpent: 30 },
        roster: { entries: [
          { lineupSlotId: 0, playerPoolEntry: { player: { id: 3139477, fullName: "Patrick Mahomes", defaultPositionId: 1, proTeamId: 12, eligibleSlots: [0, 7, 20, 21] } } },
          { lineupSlotId: 20, playerPoolEntry: { player: { id: 4241389, fullName: "Bench Guy", defaultPositionId: 3, proTeamId: 8, injuryStatus: "QUESTIONABLE", eligibleSlots: [4, 23, 20] } } },
          { lineupSlotId: 16, playerPoolEntry: { player: { id: -16024, fullName: "Chargers D/ST", defaultPositionId: 16, proTeamId: 24, eligibleSlots: [16] } } },
        ] },
      },
      { id: 2, name: "Rival", owners: ["{BBB-222}"], record: { overall: { wins: 10, losses: 3, pointsFor: 1500 } }, roster: { entries: [] } },
    ],
    schedule: [{ id: 99, matchupPeriodId: 14, home: { teamId: 1, totalPoints: 101.5 }, away: { teamId: 2, totalPoints: 88 } }],
  };
  const calls: { params: string; filter?: unknown }[] = [];
  const transport: EspnTransport = {
    async get(params, filter) {
      calls.push({ params, filter });
      if (params.includes("kona_player_info"))
        return { players: [{ player: { id: 777, fullName: "Waiver Wire", defaultPositionId: 2, proTeamId: 2, eligibleSlots: [2, 23, 20] } }] };
      if (params.includes("mTransactions2"))
        return { transactions: [{ type: "WAIVER", status: "EXECUTED", scoringPeriodId: 14, processDate: 5, bidAmount: 11, items: [{ type: "ADD", playerId: 3139477, toTeamId: 1 }] }] };
      return league;
    },
  };
  const ids = new IdMapper("espn", { "3139477": "4046" }, {});
  const p = new EspnProvider({ cfg: { leagueId: "555", season: "2026", swid: "{aaa-111}" }, transport, ids });

  it("is read-only", () => {
    expect(p.capabilities.writes).toBe(false);
    expect((p as LeagueProvider).execute).toBeUndefined();
  });
  it("reads settings in Sleeper's vocabulary", async () => {
    const s = await p.getSettings();
    expect(s.slots).toEqual(["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "DEF", "K"]);
    expect(s.ppr).toBe(0.5);
    expect(s.playoffWeekStart).toBe(15);
    expect((await p.getLeague()).scoringType).toBe("half_ppr");
  });
  it("finds my team by SWID and reads the roster", async () => {
    expect(await p.myTeamId()).toBe("1");
    expect(await p.myTeamId("rival")).toBe("2");
    const [me] = await p.getTeams();
    expect(me.faabRemaining).toBe(70);
    expect(me.starters.map((x) => x.id)).toEqual(["4046", "LAC"]);
    expect(me.bench[0]).toMatchObject({ id: "espn:4241389", injuryStatus: "Questionable", team: "DET" });
  });
  it("reads matchups, free agents and transactions", async () => {
    const [m] = await p.getMatchups(14);
    expect(m).toMatchObject({ home: { teamName: "Parth's Team", points: 101.5 }, away: { teamName: "Rival" } });
    const fa = await p.getAvailablePlayers({ position: "RB", limit: 3 });
    expect(fa[0].name).toBe("Waiver Wire");
    expect((calls.find((c) => c.params.includes("kona"))!.filter as any).players.filterSlotIds.value).toEqual([2]);
    const tx = await p.getTransactions([14]);
    expect(tx[0]).toMatchObject({ type: "waiver", bid: 11, status: "complete" });
  });
});

describe("Moves through the engine", () => {
  it("stages a Yahoo claim with a code, and only sends it after YES", async () => {
    const w = buildWorld({ liveMoves: true });
    const e = new Engine({ league: () => w.loader.get() });
    const staged = await e.handle(`pick up ${w.facts.hotFreeAgent} drop ${w.facts.flexStarter} bid $9`);
    expect(staged).toMatch(/Reply YES [A-Z]{4}/);
    expect(w.transport.sent).toHaveLength(0);
    expect(await e.handle("YES WXYZ")).toMatch(/code/i);
    expect(w.transport.sent).toHaveLength(0);
    const done = await e.handle(`YES ${e.pending!.code}`);
    expect(done).not.toMatch(/dry run/i);
    expect(w.transport.sent).toHaveLength(1);
    expect(w.transport.sent[0].xml).toContain("<faab_bid>9</faab_bid>");
    expect(e.confirmed.at(-1)).toMatchObject({ kind: "add_drop", outcome: "submitted", platform: "yahoo" });
  });

  it("won't bid more FAAB than the team has", async () => {
    const w = buildWorld({ liveMoves: true });
    const e = new Engine({ league: () => w.loader.get() });
    const r = await e.handle(`pick up ${w.facts.hotFreeAgent} drop ${w.facts.flexStarter} bid $500`);
    expect(r).toMatch(/\$97/);
    expect(e.pending).toBeNull();
  });

  it("expires a code after 10 minutes", async () => {
    const w = buildWorld({ liveMoves: true });
    let t = 0;
    const e = new Engine({ league: () => w.loader.get(), now: () => t });
    await e.handle("set my lineup");
    const code = e.pending!.code;
    t += 11 * 60 * 1000;
    expect(await e.handle(`YES ${code}`)).toMatch(/expired/i);
    expect(w.transport.sent).toHaveLength(0);
  });

  it("sends a lineup change as a roster PUT after YES", async () => {
    const w = buildWorld({ liveMoves: true });
    const e = new Engine({ league: () => w.loader.get() });
    expect(await e.handle("set my lineup")).toContain(w.facts.benchedStud);
    await e.handle(`YES ${e.pending!.code}`);
    expect(w.transport.sent[0].method).toBe("PUT");
    expect(w.transport.sent[0].xml).toContain("<position>W/R/T</position>");
  });

  it("never sends a move staged in one league to another league", async () => {
    const a = buildWorld({ liveMoves: true });
    const b = buildWorld({ liveMoves: true });
    // Same Yahoo fake, but pretend the second league is ESPN (read-only).
    const espnLike = new LeagueLoader(async () => {
      const conn = await (a.loader as any).connect();
      const provider = Object.create(conn.provider, { platform: { value: "espn" }, capabilities: { value: { writes: false } } });
      return { ...conn, provider };
    }, (a.loader as any).deps);
    const hub = new LeagueHub([
      { id: "yahoo", label: "Yahoo", loader: b.loader },
      { id: "espn", label: "ESPN", loader: espnLike },
    ], "yahoo");
    const e = new Engine({ league: () => hub.get(), leagues: hub });
    await e.handle("set my lineup");
    const code = e.pending!.code;
    expect(await e.handle("switch to espn")).toMatch(/Switched/);
    // Switching leagues clears what was pending.
    expect(e.pending).toBeNull();
    expect(await e.handle(`YES ${code}`)).not.toMatch(/sent|submitted/i);
    expect(b.transport.sent).toHaveLength(0);
  });
});
