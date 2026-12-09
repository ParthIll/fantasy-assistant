// Tools the AI chat can call. Plain JSON-schema definitions with a run() function,
// so they work with any model provider (Gemini today). None of them change anything
// in the league: they only read data and run the trade math.
import {
  formatAvailable,
  formatLeague,
  formatMatchups,
  formatPlayerSearch,
  formatStandings,
  formatTeam,
  describeTx,
  PENDING_NOTE,
} from "../assistant/format.js";
import type { Insights } from "../insights/model.js";
import type { Team as PlatformTeam } from "../platform/types.js";
import { insightTools } from "./insightTools.js";
import type { LeagueProvider } from "../platform/types.js";
import { adviceTools } from "./adviceTools.js";
import { analyzeLeague, teamReport } from "../trade/analysis.js";
import { evaluateTrade, findPlayerByName, findTeam, findTrades } from "../trade/finder.js";
import type { LeagueContext, Player, Team, Trade } from "../trade/types.js";

export interface ToolDef {
  name: string;
  description: string;
  /** JSON schema (OpenAPI subset: type, properties, items, enum, required, description, minimum, maximum). */
  parameters: Record<string, unknown>;
  run: (args: any) => Promise<string> | string;
}

export interface LeagueState {
  provider: LeagueProvider;
  myTeam: PlatformTeam | null;
  ctx: LeagueContext;
  myRosterId: number;
  /** Projections, matchups, form, byes. Null if the free data sources couldn't be loaded. */
  insights?: Insights | null;
}

const r = Math.round;
const pl = (p: Player) => ({
  name: p.name,
  pos: p.position,
  nfl: p.nflTeam,
  value: p.value,
  ...(p.injury ? { injury: p.injury } : {}),
});

export function tradeJson(t: Trade) {
  return {
    partner: t.partnerName,
    you_give: t.give.map(pl),
    you_get: t.get.map(pl),
    your_value_gain: r(t.myGain),
    their_value_gain: r(t.theirGain),
    market_fairness: Number(t.fairness.toFixed(2)),
    ...(t.outlook
      ? {
          your_proj_pts_per_week: Number(t.outlook.me.perWeek.toFixed(1)),
          their_proj_pts_per_week: Number(t.outlook.them.perWeek.toFixed(1)),
          your_playoff_weeks_pts: Number(t.outlook.me.playoffs.toFixed(1)),
          outlook: t.outlook.notes,
        }
      : { notes: t.reasons }),
  };
}

export function resolveTeam(ctx: LeagueContext, q: string | undefined): Team | undefined {
  if (!q) return undefined;
  const s = q.toLowerCase().trim();
  return (
    ctx.teams.find((t) => t.name.toLowerCase() === s || t.ownerName.toLowerCase() === s || String(t.rosterId) === s) ??
    ctx.teams.find((t) => t.name.toLowerCase().includes(s) || t.ownerName.toLowerCase().includes(s))
  );
}

export function resolvePlayers(ctx: LeagueContext, names: string[] | undefined, onTeam?: Team) {
  const ok: Player[] = [];
  const missing: string[] = [];
  for (const n of names ?? []) {
    const hits = findPlayerByName(ctx, n).filter((h) => !onTeam || h.team.rosterId === onTeam.rosterId);
    if (hits[0]) ok.push(hits[0].player);
    else missing.push(n);
  }
  return { ok, missing };
}

const obj = (properties: Record<string, unknown> = {}, required: string[] = []) => ({
  type: "object",
  properties,
  ...(required.length ? { required } : {}),
});

export function makeTools(state: () => LeagueState): ToolDef[] {
  return [
    {
      name: "get_league_info",
      description:
        "League settings: name, season, current week, scoring type, lineup slots, waiver type and FAAB budget, playoff start week.",
      parameters: obj(),
      run: async () => formatLeague(await state().provider.getLeague()),
    },
    {
      name: "get_standings",
      description: "Current standings with record, points for and points against.",
      parameters: obj(),
      run: async () => formatStandings(await state().provider.getStandings()),
    },
    {
      name: "get_team_roster",
      description:
        "Full roster (starters, bench, IR, taxi), record, FAAB left and waiver position for one team. Use team='me' for the user's own team.",
      parameters: obj({ team: { type: "string", description: "Team name or owner name (partial is fine), or 'me'." } }, ["team"]),
      run: async ({ team }) => {
        const s = state();
        const t = String(team).toLowerCase() === "me" ? s.myTeam : await s.provider.findTeam(team);
        if (!t) return `No team matched "${team}". Teams: ${(await s.provider.getTeams()).map((x) => x.name).join(", ")}`;
        return formatTeam(t);
      },
    },
    {
      name: "get_matchups",
      description: "Scores for every matchup in a week, defaulting to the current week. Set detail=true for each starter's points.",
      parameters: obj({
        week: { type: "integer", minimum: 1, maximum: 18 },
        detail: { type: "boolean" },
      }),
      run: async ({ week, detail }) => formatMatchups(await state().provider.getMatchups(week), detail ?? false),
    },
    {
      name: "get_available_players",
      description:
        "Best players not on any roster (free agents / waivers), ranked by Sleeper's overall rank with 24h trending adds. Optionally filter by position.",
      parameters: obj({
        position: { type: "string", enum: ["QB", "RB", "WR", "TE", "K", "DEF"] },
        limit: { type: "integer", minimum: 1, maximum: 50 },
        include_injured: { type: "boolean", description: "Include players on IR or suspended (stash candidates)." },
      }),
      run: async ({ position, limit, include_injured }) =>
        formatAvailable(
          await state().provider.getAvailablePlayers({ position, limit: limit ?? 15, includeInjured: include_injured }),
        ),
    },
    {
      name: "search_player",
      description: "Find any player by name and show which team in this league owns them, if any.",
      parameters: obj({ name: { type: "string" } }, ["name"]),
      run: async ({ name }) => formatPlayerSearch(await state().provider.findPlayers(name)),
    },
    {
      name: "get_transactions",
      description:
        "Processed league moves (waiver claims that cleared or failed, free-agent adds and drops, trades) for the current and previous week. Pending waiver claims are NOT visible through Sleeper's public data; say so if the user asks about pending claims.",
      parameters: obj({ mine_only: { type: "boolean", description: "Only the user's own team's moves." } }),
      run: async ({ mine_only }) => {
        const s = state();
        const week = (await s.provider.getLeague()).currentWeek;
        let txs = await s.provider.getTransactions([week, week - 1]);
        if (mine_only && s.myTeam) txs = txs.filter((t) => t.teams.some((x) => x.teamId === s.myTeam!.id));
        const lines = txs.slice(0, 15).map((t) => describeTx(t, mine_only ? s.myTeam?.id : undefined));
        return [PENDING_NOTE, lines.length ? lines.join("\n") : "No processed moves in the last two weeks."].join("\n");
      },
    },
    {
      name: "league_overview",
      description:
        "Every team ranked by roster strength (trade value) and, when loaded, projected lineup points per week for the rest of the season, with each team's weakest and strongest positions. Use to orient before suggesting trade partners.",
      parameters: obj(),
      run: () => {
        const { ctx, myRosterId } = state();
        const reports = analyzeLeague(ctx).sort((a, b) => a.rank - b.rank);
        const ins = state().insights;
        const projAvg = new Map<number, number>();
        if (ins?.remainingWeeks.length)
          for (const t of ctx.teams) {
            const l = ins.lineups(t.players.map((p) => p.id));
            projAvg.set(t.rosterId, l.reduce((a, b) => a + b.points, 0) / l.length);
          }
        const projRank = (rid: number) => 1 + [...projAvg.values()].filter((v) => v > (projAvg.get(rid) ?? 0)).length;
        return JSON.stringify({
          format: `${ctx.settings.numTeams} teams, ${ctx.settings.ppr} PPR, ${ctx.settings.superflex ? "superflex" : "1QB"}, ${ctx.settings.dynasty ? "dynasty" : "redraft"}`,
          trade_deadline_week: ctx.settings.tradeDeadlineWeek === 99 ? null : ctx.settings.tradeDeadlineWeek,
          my_team: findTeam(ctx, myRosterId).name,
          teams: reports.map((x) => ({
            team: x.team.name,
            owner: x.team.ownerName,
            record: `${x.team.wins}-${x.team.losses}`,
            strength_rank: x.rank,
            ...(projAvg.size ? { proj_pts_per_week: r(projAvg.get(x.team.rosterId)!), proj_rank: projRank(x.team.rosterId) } : {}),
            weakest: x.needs.slice(0, 2).map((n) => n.position),
            strongest: x.strengths.slice(0, 2).map((n) => n.position),
          })),
        });
      },
    },
    {
      name: "team_trade_profile",
      description:
        "A team's players with trade values, best lineup, positional needs vs league average, and surplus players they could trade. Omit team for the user's own team.",
      parameters: obj({ team: { type: "string", description: "Team name, owner name, or roster id. Omit for my team." } }),
      run: ({ team }) => {
        const { ctx, myRosterId } = state();
        const t = team ? resolveTeam(ctx, team) : findTeam(ctx, myRosterId);
        if (!t) return `No team matches "${team}". Teams: ${ctx.teams.map((x) => x.name).join(", ")}`;
        const rep = teamReport(ctx, t.rosterId);
        const starterIds = new Set(rep.strength.starters.map((p) => p.id));
        return JSON.stringify({
          team: t.name,
          owner: t.ownerName,
          strength_rank: `${rep.rank} of ${ctx.teams.length}`,
          starters: rep.strength.starters.map(pl),
          bench: t.players.filter((p) => !starterIds.has(p.id)).sort((a, b) => b.value - a.value).map(pl),
          needs: rep.needs.map((n) => ({ pos: n.position, vs_league_avg: r(n.vsAverage) })),
          tradeable_surplus: rep.surplus.slice(0, 5).map((s) => ({ ...pl(s.player), cost_to_lineup: r(s.marginalCost) })),
        });
      },
    },
    {
      name: "find_trades",
      description:
        "Search for trades that improve BOTH teams and are near fair by FantasyCalc market value. When projections are loaded, trades are ranked by projected starting-lineup points over the remaining weeks (byes, injuries, matchups, playoff weeks weighted for contenders) blended with market value. All filters optional. your_value_gain/their_value_gain are FantasyCalc market-value changes; your_proj_pts_per_week is the projected lineup change.",
      parameters: obj({
        partner: { type: "string", description: "Only trade with this team (name, owner, or roster id)." },
        want_positions: { type: "array", items: { type: "string", enum: ["QB", "RB", "WR", "TE"] } },
        targets: { type: "array", items: { type: "string" }, description: "Player names I want to acquire (any one of them)." },
        offer_only: { type: "array", items: { type: "string" }, description: "Only offer from these players of mine." },
        untouchable: { type: "array", items: { type: "string" }, description: "My players I will not trade." },
        max_players_per_side: { type: "integer", minimum: 1, maximum: 3 },
        min_fairness: { type: "number", minimum: 0.5, maximum: 1, description: "Default 0.8. Lower finds bolder offers." },
      }),
      run: (args) => {
        const { ctx, myRosterId } = state();
        const me = findTeam(ctx, myRosterId);
        const partner = args.partner ? resolveTeam(ctx, args.partner) : undefined;
        if (args.partner && !partner) return `No team matches "${args.partner}".`;
        const targets = resolvePlayers(ctx, args.targets);
        const offer = resolvePlayers(ctx, args.offer_only, me);
        const keep = resolvePlayers(ctx, args.untouchable, me);
        const trades = findTrades(ctx, myRosterId, {
          partnerRosterIds: partner ? [partner.rosterId] : undefined,
          wantPositions: args.want_positions,
          mustGet: targets.ok.map((p) => p.id),
          mustGive: offer.ok.map((p) => p.id),
          untouchable: keep.ok.map((p) => p.id),
          maxPerSide: (args.max_players_per_side ?? 2) as 1 | 2 | 3,
          minFairness: args.min_fairness,
          limit: 6,
          insights: state().insights,
        });
        const missing = [...targets.missing, ...offer.missing, ...keep.missing];
        return JSON.stringify({
          ...(missing.length ? { unrecognized_players: missing } : {}),
          count: trades.length,
          trades: trades.map(tradeJson),
        });
      },
    },
    {
      name: "evaluate_trade",
      description:
        "Score a specific trade: market fairness, each side's value gain, and (when projections are loaded) each side's projected lineup points per week, playoff-week points, filled or opened lineup holes, and each player's projection, injury, bye and playoff matchups. Players are matched by name on the two rosters.",
      parameters: obj(
        {
          partner: { type: "string", description: "The other team (name, owner, or roster id)." },
          give: { type: "array", items: { type: "string" }, description: "Players I send." },
          get: { type: "array", items: { type: "string" }, description: "Players I receive." },
        },
        ["partner", "give", "get"],
      ),
      run: ({ partner, give, get }) => {
        const { ctx, myRosterId } = state();
        const them = resolveTeam(ctx, partner);
        if (!them) return `No team matches "${partner}".`;
        const me = findTeam(ctx, myRosterId);
        const g = resolvePlayers(ctx, give, me);
        const t = resolvePlayers(ctx, get, them);
        if (g.missing.length || t.missing.length)
          return `Could not find ${[...g.missing.map((n) => `${n} on your roster`), ...t.missing.map((n) => `${n} on ${them.name}`)].join("; ")}.`;
        return JSON.stringify(tradeJson(evaluateTrade(ctx, myRosterId, them.rosterId, g.ok, t.ok, state().insights)));
      },
    },
    ...insightTools(state),
    ...adviceTools(state),
  ];
}
