// A made-up Yahoo league for tests and evals, served by a fake Yahoo API.
//
// The rosters are the fixture league's (real player names and Sleeper ids from a
// FantasyCalc snapshot). On top of that:
//   - a fake Yahoo Fantasy API (same JSON shapes as the real one) so the real
//     YahooProvider, LeagueLoader and Engine run end to end
//   - a 32-team NFL schedule with byes, and weekly projections for every player
//   - a few planted facts the evals check for (an injured starter, a bad flex choice,
//     a player on bye, a hot free agent)
// Nothing here touches the network. Writes go to `sent`, never to Yahoo.
import { readFileSync } from "node:fs";
import { insightsFromData } from "../src/insights/league.js";
import type { Game, Projection, SeasonData } from "../src/insights/types.js";
import { LeagueLoader } from "../src/platform/league.js";
import type { SleeperPlayersMap } from "../src/sleeper/types.js";
import { parseValues, type ValueEntry } from "../src/trade/values.js";
import type { YahooTransport } from "../src/yahoo/client.js";
import { yahooConnection } from "../src/yahoo/league.js";
import { fixtureLeague } from "./fixtureLeague.js";

const rows = JSON.parse(readFileSync(new URL("./fixtures/fantasycalc-redraft-1qb-ppr.json", import.meta.url), "utf8"));

export const WEEK = 14;
export const LEAGUE_KEY = "449.l.777";
const NFL = ["ARI", "ATL", "BAL", "BUF", "CAR", "CHI", "CIN", "CLE", "DAL", "DEN", "DET", "GB", "HOU", "IND", "JAX", "KC", "LAC", "LAR", "LV", "MIA", "MIN", "NE", "NO", "NYG", "NYJ", "PHI", "PIT", "SEA", "SF", "TB", "TEN", "WAS"];

/** Deterministic 0..1 from a string. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
}

/** Round-robin-ish schedule for weeks 1..17. Teams in BYES[week] sit out that week. */
export const BYES: Record<number, string[]> = { 14: ["CIN", "SF"], 15: ["DAL", "DET"] };
function schedule(): Game[] {
  const games: Game[] = [];
  for (let w = 1; w <= 17; w++) {
    const playing = NFL.filter((t) => !(BYES[w] ?? []).includes(t));
    const rot = [...playing.slice(w % playing.length), ...playing.slice(0, w % playing.length)];
    for (let i = 0; i + 1 < rot.length; i += 2) games.push({ week: w, home: rot[i], away: rot[i + 1] });
  }
  return games;
}

const statsFor = (pos: string, pts: number): Record<string, number> =>
  pos === "QB"
    ? { pass_yd: (pts * 0.75) / 0.04, rush_yd: (pts * 0.25) / 0.1 }
    : pos === "RB"
      ? { rush_yd: (pts * 0.55) / 0.1, rec: pts * 0.15, rec_yd: (pts * 0.3) / 0.1 }
      : { rec: pts * 0.3, rec_yd: (pts * 0.7) / 0.1 };

export interface World {
  values: Map<string, ValueEntry>;
  players: SleeperPlayersMap;
  data: SeasonData;
  /** Planted facts for tests and evals. */
  facts: {
    myTeamName: string;
    injuredStarter: string;
    byeStarter: string | null;
    benchedStud: string;
    flexStarter: string;
    hotFreeAgent: string;
    hotFreeAgentPos: string;
    otherTeamName: string;
    otherTeamPlayer: string;
    otherTeamScrub: string;
    myStarters: { name: string; team: string | null }[];
  };
  transport: YahooTransport & { sent: { method: string; path: string; xml: string }[]; reads: string[] };
  loader: LeagueLoader;
}

export function buildWorld(opts: { liveMoves?: boolean } = {}): World {
  const values = parseValues(rows);
  const ctx = fixtureLeague();
  const players: SleeperPlayersMap = {};
  for (const v of values.values())
    players[v.sleeperId] = { player_id: v.sleeperId, full_name: v.name, position: v.position, team: v.team, age: v.age } as any;

  // ----- rosters and lineups -----
  const teams = ctx.teams.map((t, i) => ({ id: i + 1, name: t.name, owner: t.ownerName, players: [...t.players].sort((a, b) => b.value - a.value).slice(0, 12) }));
  // (Each team keeps its top 12, so the rest of the fixture's players are free agents.)
  const me = teams[0];
  const SLOTS = ["QB", "RB", "RB", "WR", "WR", "TE", "W/R/T", "W/R/T"];
  const lineup = new Map<string, string>(); // sleeperId -> yahoo slot
  for (const t of teams) {
    const used = new Set<string>();
    for (const slot of SLOTS) {
      const elig = slot === "W/R/T" ? ["RB", "WR", "TE"] : [slot];
      const p = t.players.find((x) => !used.has(x.id) && elig.includes(x.position));
      if (p) {
        used.add(p.id);
        lineup.set(p.id, slot);
      }
    }
    for (const p of t.players) if (!used.has(p.id)) lineup.set(p.id, "BN");
  }
  // Plant a bad lineup on my team: bench my best flex player, start my worst RB/WR there.
  const flexers = me.players.filter((p) => lineup.get(p.id) === "W/R/T");
  const benchSkill = me.players.filter((p) => lineup.get(p.id) === "BN" && ["RB", "WR", "TE"].includes(p.position));
  const benchedStud = flexers[0];
  const scrub = benchSkill[benchSkill.length - 1];
  lineup.set(benchedStud.id, "BN");
  lineup.set(scrub.id, "W/R/T");
  // Plant an injured starter (Out) on my team, and a starter on bye.
  const injured = me.players.find((p) => lineup.get(p.id) === "WR")!;
  const injury = new Map<string, string>([[injured.id, "O"]]);
  const byeTeams = new Set(BYES[WEEK]);
  const byeStarter = me.players.find((p) => lineup.get(p.id) !== "BN" && byeTeams.has(p.nflTeam ?? ""))?.name ?? null;

  // ----- free agents -----
  const rostered = new Set(teams.flatMap((t) => t.players.map((p) => p.id)));
  const freeAgents = [...values.values()].filter((v) => !rostered.has(v.sleeperId) && v.team).sort((a, b) => b.value - a.value);
  const hot = freeAgents.find((v) => v.position === "RB" && !byeTeams.has(v.team ?? "")) ?? freeAgents[0];

  // ----- projections -----
  const games = schedule();
  const projections: Projection[] = [];
  for (const v of values.values()) {
    if (!v.team || !["QB", "RB", "WR", "TE"].includes(v.position)) continue;
    for (let w = WEEK; w <= 17; w++) {
      const g = games.find((x) => x.week === w && (x.home === v.team || x.away === v.team));
      if (!g) continue; // bye
      if (injury.get(v.sleeperId) === "O" && w === WEEK) continue; // ruled out: no projection
      const base = v.position === "QB" ? 8 + v.value / 600 : 2 + v.value / 520;
      // The hot free agent just took over a starting job.
      const boost = v.sleeperId === hot.sleeperId ? 2.2 : 1;
      const pts = base * boost * (0.85 + 0.3 * hash(`${v.sleeperId}|${w}`));
      projections.push({ playerId: v.sleeperId, week: w, team: v.team, opp: g.home === v.team ? g.away : g.home, stats: statsFor(v.position, pts) });
    }
  }
  const data: SeasonData = {
    season: "2026",
    stats: [],
    schedule: games,
    projections,
    sources: { stats: "none", schedule: "sleeper", projections: "sleeper" },
    warnings: [],
  };

  // ----- fake Yahoo API -----
  const yid = (sid: string) => String(30000 + (Number(sid) % 20000) * 3 + (sid.length % 3));
  const sidOf = new Map<string, string>();
  for (const v of values.values()) sidOf.set(yid(v.sleeperId), v.sleeperId);
  const idTable: Record<string, string> = {};
  for (const [y, s] of sidOf) idTable[y] = s;
  // Leave one rostered player out of the id table so the name fallback is exercised.
  delete idTable[yid(me.players[3].id)];

  const STATUS: Record<string, string> = { O: "O" };
  const playerMeta = (sid: string) => {
    const v = values.get(sid)!;
    const meta: unknown[] = [
      { player_key: `449.p.${yid(sid)}` },
      { player_id: yid(sid) },
      { name: { full: v.name, first: v.name.split(" ")[0], last: v.name.split(" ").slice(1).join(" ") } },
      { editorial_team_abbr: (v.team ?? "").toLowerCase() === "was" ? "Was" : v.team },
      { display_position: v.position },
      { primary_position: v.position },
      { eligible_positions: [{ position: v.position }, ...(v.position === "QB" ? [] : [{ position: "W/R/T" }])] },
    ];
    if (injury.has(sid)) meta.push({ status: STATUS[injury.get(sid)!] }, { status_full: "Out" });
    return meta;
  };
  const wrapPlayers = (ids: string[], extra?: (sid: string) => unknown[]) => {
    const o: Record<string, unknown> = { count: ids.length };
    ids.forEach((sid, i) => (o[String(i)] = { player: [playerMeta(sid), ...(extra ? extra(sid) : [])] }));
    return o;
  };
  const teamMeta = (t: (typeof teams)[number]) => [
    { team_key: `${LEAGUE_KEY}.t.${t.id}` },
    { team_id: String(t.id) },
    { name: t.name },
    t.id === 1 ? { is_owned_by_current_login: 1 } : [],
    { waiver_priority: t.id },
    { faab_balance: String(100 - t.id * 3) },
    { managers: [{ manager: { nickname: t.owner, guid: `G${t.id}` } }] },
  ];
  const wrapTeams = (extra: (t: (typeof teams)[number]) => unknown[]) => {
    const o: Record<string, unknown> = { count: teams.length };
    teams.forEach((t, i) => (o[String(i)] = { team: [teamMeta(t), ...extra(t)] }));
    return o;
  };
  const leagueMeta = {
    league_key: LEAGUE_KEY,
    league_id: "777",
    name: "Fixture League",
    url: "https://football.fantasysports.yahoo.com/f1/777",
    num_teams: 12,
    current_week: WEEK,
    start_week: "1",
    start_date: "2026-09-10",
    end_week: "17",
    season: "2026",
    draft_status: "postdraft",
    is_finished: 0,
  };

  const sent: World["transport"]["sent"] = [];
  const reads: string[] = [];
  const transport: World["transport"] = {
    sent,
    reads,
    async get(path: string) {
      reads.push(path);
      if (path.startsWith("users;use_login=1")) {
        return {
          users: {
            count: 1,
            "0": {
              user: [
                { guid: "G1" },
                { games: { count: 1, "0": { game: [{ game_key: "449", season: "2026", code: "nfl" }, { leagues: { count: 1, "0": { league: [leagueMeta] } } }] } } },
              ],
            },
          },
        };
      }
      const rest = path.slice(`league/${LEAGUE_KEY}`.length);
      if (rest === "/settings") {
        const rp = [
          ["QB", 1],
          ["WR", 2],
          ["RB", 2],
          ["TE", 1],
          ["W/R/T", 2],
          ["BN", 7],
          ["IR", 1],
        ].map(([position, count]) => ({ roster_position: { position, count, is_starting_position: position === "BN" || position === "IR" ? 0 : 1 } }));
        const mods: [number, string][] = [[4, "0.04"], [5, "4"], [6, "-1"], [9, "0.1"], [10, "6"], [11, "1"], [12, "0.1"], [13, "6"], [18, "-2"]];
        return {
          league: [
            leagueMeta,
            {
              settings: [
                {
                  uses_faab: "1",
                  waiver_type: "FR",
                  playoff_start_week: "15",
                  num_playoff_teams: "6",
                  trade_end_date: "2026-11-20",
                  roster_positions: rp,
                  stat_modifiers: { stats: mods.map(([stat_id, value]) => ({ stat: { stat_id, value } })) },
                },
              ],
            },
          ],
        };
      }
      if (rest === "/teams/roster") {
        return {
          league: [
            leagueMeta,
            {
              teams: wrapTeams((t) => [
                {
                  roster: {
                    coverage_type: "week",
                    week: String(WEEK),
                    "0": { players: wrapPlayers(t.players.map((p) => p.id), (sid) => [{ selected_position: [{ coverage_type: "week" }, { position: lineup.get(sid) }] }]) },
                  },
                },
              ]),
            },
          ],
        };
      }
      if (rest === "/standings") {
        return {
          league: [
            leagueMeta,
            {
              standings: [
                {
                  teams: wrapTeams((t) => [
                    { team_points: { total: String(1500 - t.id * 20) } },
                    {
                      team_standings: {
                        rank: t.id,
                        outcome_totals: { wins: 13 - t.id, losses: t.id, ties: 0 },
                        points_for: String(1500 - t.id * 20),
                        points_against: String(1300 + t.id * 5),
                      },
                    },
                  ]),
                },
              ],
            },
          ],
        };
      }
      let m = rest.match(/^\/scoreboard;week=(\d+)$/);
      if (m) {
        const w = Number(m[1]);
        const mus: Record<string, unknown> = { count: 6 };
        for (let i = 0; i < 6; i++) {
          const pair = [teams[i * 2], teams[i * 2 + 1]];
          const ts: Record<string, unknown> = { count: 2 };
          pair.forEach((t, j) => (ts[String(j)] = { team: [teamMeta(t), { team_points: { coverage_type: "week", week: w, total: String(80 + t.id) } }] }));
          mus[String(i)] = { matchup: { week: String(w), status: "midevent", "0": { teams: ts } } };
        }
        return { league: [leagueMeta, { scoreboard: { "0": { matchups: mus }, week: String(w) } }] };
      }
      m = rest.match(/^\/players;(.+?)\/ownership$/);
      if (m) {
        const params = Object.fromEntries(m[1].split(";").map((kv) => kv.split("=")));
        let pool: string[];
        if (params.search) {
          const q = decodeURIComponent(params.search).toLowerCase();
          pool = [...values.values()].filter((v) => v.name.toLowerCase().includes(q)).map((v) => v.sleeperId);
        } else {
          pool = freeAgents.filter((v) => !params.position || v.position === params.position).map((v) => v.sleeperId);
          // Yahoo sorts by its own rank: put the hot pickup near the top.
          pool = [hot.sleeperId, ...pool.filter((s) => s !== hot.sleeperId)].filter((s) => !params.position || values.get(s)!.position === params.position);
        }
        const ids = pool.slice(0, Number(params.count ?? 25));
        return {
          league: [
            leagueMeta,
            { players: wrapPlayers(ids, (sid) => [{ ownership: { ownership_type: rostered.has(sid) ? "team" : "freeagents" } }]) },
          ],
        };
      }
      if (rest.startsWith("/transactions")) {
        const ts = Math.floor(Date.parse("2026-12-10T12:00:00Z") / 1000);
        const add = freeAgents[5].sleeperId;
        const drop = teams[2].players.at(-1)!.id;
        return {
          league: [
            leagueMeta,
            {
              transactions: {
                count: 1,
                "0": {
                  transaction: [
                    { transaction_key: "449.l.777.tr.9", type: "add/drop", status: "successful", timestamp: String(ts), faab_bid: "7" },
                    {
                      players: {
                        count: 2,
                        "0": { player: [playerMeta(add), { transaction_data: [{ type: "add", source_type: "waivers", destination_type: "team", destination_team_key: `${LEAGUE_KEY}.t.3`, destination_team_name: teams[2].name }] }] },
                        "1": { player: [playerMeta(drop), { transaction_data: { type: "drop", source_type: "team", source_team_key: `${LEAGUE_KEY}.t.3`, source_team_name: teams[2].name, destination_type: "waivers" } }] },
                      },
                    },
                  ],
                },
              },
            },
          ],
        };
      }
      throw new Error(`fake Yahoo: no route for ${path}`);
    },
    async send(method, path, xml) {
      sent.push({ method, path, xml });
      return method === "PUT"
        ? `<?xml version="1.0"?><fantasy_content><confirmation><status>success</status></confirmation></fantasy_content>`
        : `<?xml version="1.0"?><fantasy_content><transaction><status>${/<type>(add|add\/drop)<\/type>/.test(xml) ? "pending" : "proposed"}</status></transaction></fantasy_content>`;
    },
  };

  const loader = new LeagueLoader(
    () =>
      yahooConnection(transport, { leagueId: null, leagueName: null, liveMoves: !!opts.liveMoves }, {
        idTable: async () => idTable,
        sleeperPlayers: async () => players,
        trending: async () => new Map([[hot.sleeperId, 41250]]),
      }),
    {
      values: async () => values,
      insights: async (c) => insightsFromData(c, { players, week: WEEK, data }),
      log: () => {},
    },
  );

  const other = teams[4];
  return {
    values,
    players,
    data,
    facts: {
      myTeamName: me.name,
      injuredStarter: injured.name,
      byeStarter,
      benchedStud: benchedStud.name,
      flexStarter: scrub.name,
      hotFreeAgent: hot.name,
      hotFreeAgentPos: hot.position,
      otherTeamName: other.name,
      otherTeamPlayer: other.players[0].name,
      otherTeamScrub: other.players.at(-1)!.name,
      myStarters: me.players.filter((p) => lineup.get(p.id) !== "BN").map((p) => ({ name: p.name, team: p.nflTeam ?? null })),
    },
    transport,
    loader,
  };
}
