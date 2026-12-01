// Usage:
//   npx tsx src/trade/cli.ts <sleeper-username> [--league <league_id>] [--partner <team>] [--want WR,RB]
// Prints your team report and the best mutually beneficial trades.
import * as sleeper from "../sleeper/client.js";
import { teamReport } from "./analysis.js";
import { findTrades } from "./finder.js";
import { loadLeague } from "./league.js";
import type { LeagueContext } from "./types.js";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

export async function resolveMyLeague(username: string, leagueId?: string): Promise<{ ctx: LeagueContext; myRosterId: number }> {
  const user = await sleeper.getUser(username);
  if (!user) throw new Error(`Sleeper user "${username}" not found`);
  if (!leagueId) {
    const state = await sleeper.getState();
    const leagues = await sleeper.getUserLeagues(user.user_id, state.season);
    if (!leagues.length) throw new Error(`${username} has no NFL leagues this season`);
    if (leagues.length > 1) {
      console.log(`${username} is in ${leagues.length} leagues; using the first. Pass --league to choose:`);
      for (const l of leagues) console.log(`  ${l.league_id}  ${l.name}`);
    }
    leagueId = leagues[0].league_id;
  }
  const ctx = await loadLeague(leagueId);
  const mine = ctx.teams.find((t) => t.ownerId === user.user_id);
  if (!mine) throw new Error(`${username} has no roster in league ${leagueId}`);
  return { ctx, myRosterId: mine.rosterId };
}

async function main() {
  const username = process.argv[2];
  if (!username || username.startsWith("--")) {
    console.error("Usage: npx tsx src/trade/cli.ts <sleeper-username> [--league id] [--partner team] [--want WR,RB]");
    process.exit(1);
  }
  const { ctx, myRosterId } = await resolveMyLeague(username, arg("league"));
  const rep = teamReport(ctx, myRosterId);
  const s = ctx.settings;
  console.log(`\n${s.name} (${s.numTeams} teams, ${s.ppr} PPR, ${s.superflex ? "SF" : "1QB"}, ${s.dynasty ? "dynasty" : "redraft"})`);
  if (s.tradeDeadlineWeek && s.tradeDeadlineWeek !== 99) console.log(`Trade deadline: week ${s.tradeDeadlineWeek}. Playoffs start week ${s.playoffWeekStart}.`);
  console.log(`${rep.team.name}: strength rank ${rep.rank}/${ctx.teams.length}`);
  console.log(`Needs: ${rep.needs.map((n) => `${n.position} (${Math.round(n.vsAverage)} vs avg)`).join(", ") || "none"}`);
  console.log(`Surplus: ${rep.surplus.slice(0, 4).map((x) => x.player.name).join(", ") || "none"}`);

  const partnerQ = arg("partner")?.toLowerCase();
  const partner = partnerQ
    ? ctx.teams.find((t) => t.name.toLowerCase().includes(partnerQ) || t.ownerName.toLowerCase().includes(partnerQ))
    : undefined;
  const trades = findTrades(ctx, myRosterId, {
    partnerRosterIds: partner ? [partner.rosterId] : undefined,
    wantPositions: arg("want")?.split(","),
  });
  console.log(`\nTop trades:`);
  trades.forEach((t, i) => {
    const names = (ps: typeof t.give) => ps.map((p) => `${p.name} (${p.position})`).join(" + ");
    console.log(`\n${i + 1}. With ${t.partnerName}: give ${names(t.give)}, get ${names(t.get)}`);
    console.log(`   You +${Math.round(t.myGain)}, them +${Math.round(t.theirGain)}, fairness ${(t.fairness * 100).toFixed(0)}%`);
    for (const r of t.reasons) console.log(`   ${r}`);
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
