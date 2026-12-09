// AI tools for weekly decisions: lineup, start/sit, rankings, waiver pickups, scoring rules.
import {
  adviceWeek,
  optimizeLineup,
  rankings,
  startSit,
  waiverRecs,
  type WeekLine,
} from "../assistant/advice.js";
import type { LeagueState, ToolDef } from "./tools.js";

const r1 = (n: number) => Number(n.toFixed(1));
const lineJson = (l: WeekLine) => ({
  name: l.player.name,
  pos: l.player.position,
  nfl: l.player.team,
  proj: r1(l.points),
  opp: l.source === "bye" ? "BYE" : l.opp ? `${l.home ? "vs" : "@"} ${l.opp}` : null,
  ...(l.player.injuryStatus ? { injury: l.player.injuryStatus } : {}),
  ...(l.source === "none" ? { note: "no projection for this player" } : {}),
});

const NO_PROJ = "Projections aren't loaded right now. Say so, and fall back to trade values and injuries.";

export function adviceTools(state: () => LeagueState): ToolDef[] {
  return [
    {
      name: "optimize_lineup",
      description:
        "The user's best starting lineup for a week (default: this week) from projections, slot by slot, with the swaps needed from their current lineup and players who can't play (bye, out). Use for 'who should I start', 'is my lineup right', 'set my lineup'.",
      parameters: { type: "object", properties: { week: { type: "integer", description: "NFL week (optional)." } } },
      run: ({ week }) => {
        const s = state();
        const plan = optimizeLineup(s, week ?? null);
        if (!plan) return NO_PROJ;
        return JSON.stringify({
          week: plan.week,
          projected_best: r1(plan.best),
          projected_current: r1(plan.current),
          lineup: plan.slots.map((x) => ({ slot: x.slot, ...(x.line ? lineJson(x.line) : { name: null }) })),
          swaps: plan.changes.map((c) => `${c.player.name}: ${c.from} -> ${c.to}`),
          cant_play: plan.problems,
          can_set_in_app: !!s.provider.capabilities?.writes,
        });
      },
    },
    {
      name: "start_sit",
      description:
        "Compare 2 to 4 players for one week: projected points, opponent and injury, best first. Any NFL players, rostered or not. Use for 'start X or Y'.",
      parameters: {
        type: "object",
        properties: {
          players: { type: "array", items: { type: "string" }, description: "Player names." },
          week: { type: "integer", description: "NFL week (optional, default this week)." },
        },
        required: ["players"],
      },
      run: ({ players, week }) => {
        const s = state();
        if (!s.insights) return NO_PROJ;
        const a = startSit(s, players ?? [], week ?? null);
        if (a.missing.length) return `Couldn't find: ${a.missing.join(", ")}. Ask which player they mean.`;
        return JSON.stringify({ week: a.week, ranked: a.ranked.map(lineJson), coin_flip: a.close });
      },
    },
    {
      name: "position_rankings",
      description:
        "This week's projected rankings at one position across the whole NFL, with who owns each player in the league ('you', a team name, or 'FA'). Use for 'top WRs this week', 'where does X rank', streaming QB/TE/DEF questions.",
      parameters: {
        type: "object",
        properties: {
          position: { type: "string", enum: ["QB", "RB", "WR", "TE"] },
          week: { type: "integer" },
          free_agents_only: { type: "boolean", description: "Only unrostered players (streamers)." },
          limit: { type: "integer", minimum: 1, maximum: 30 },
        },
        required: ["position"],
      },
      run: ({ position, week, free_agents_only, limit }) => {
        const s = state();
        if (!s.insights) return NO_PROJ;
        const w = adviceWeek(s, week ?? null);
        const rows = rankings(s, position, { week: w, limit: limit ?? 12, freeAgentsOnly: !!free_agents_only });
        return JSON.stringify({ week: w, position, rows: rows.map((r) => ({ rank: r.rank, ...lineJson(r.line), owner: r.owner, ros_ppw: r1(r.ros) })) });
      },
    },
    {
      name: "waiver_recommendations",
      description:
        "Best free agents for THIS user: rest-of-season projected points per week, upgrade over their weakest player at the position, trending adds, a suggested drop, and a suggested FAAB bid when the league uses FAAB. Use for 'who should I pick up', 'is X worth adding', 'how much should I bid'.",
      parameters: {
        type: "object",
        properties: {
          position: { type: "string", enum: ["QB", "RB", "WR", "TE", "K", "DEF"] },
          limit: { type: "integer", minimum: 1, maximum: 10 },
        },
      },
      run: async ({ position, limit }) => {
        const s = state();
        const recs = await waiverRecs(s, { position: position ?? null, limit: limit ?? 5 });
        return JSON.stringify({
          faab_left: s.myTeam?.faabRemaining ?? null,
          projections_loaded: !!s.insights,
          picks: recs.map((x) => ({
            name: x.player.name,
            pos: x.player.position,
            nfl: x.player.team,
            ...(x.player.injuryStatus ? { injury: x.player.injuryStatus } : {}),
            ros_ppw: r1(x.ros),
            this_week: r1(x.thisWeek),
            upgrade_ppw: r1(x.upgrade),
            trending_adds: x.player.trendingAdds24h,
            suggested_drop: x.upgrade > 0 ? (x.drop?.name ?? null) : null,
            suggested_bid: x.upgrade > 0 ? x.bid : null,
          })),
        });
      },
    },
    {
      name: "scoring_rules",
      description:
        "The league's scoring and roster rules: points per reception, passing/rushing/receiving TD and yardage values, starting slots, superflex, playoff teams and start week, trade deadline, platform and whether the app can make moves there.",
      parameters: { type: "object", properties: {} },
      run: () => {
        const s = state();
        const st = s.ctx.settings;
        return JSON.stringify({
          platform: s.provider.platform,
          app_can_submit_moves: !!s.provider.capabilities?.writes,
          ppr: st.ppr,
          scoring: st.scoring ?? {},
          starting_slots: st.slots,
          superflex: st.superflex,
          teams: st.numTeams,
          playoff_teams: st.playoffTeams ?? null,
          playoff_start_week: st.playoffWeekStart,
          trade_deadline_week: st.tradeDeadlineWeek && st.tradeDeadlineWeek !== 99 ? st.tradeDeadlineWeek : null,
        });
      },
    },
  ];
}
