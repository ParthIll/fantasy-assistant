import { teamStrength } from "./lineup.js";
import type { LeagueContext, Player, Team, TeamStrength } from "./types.js";

export interface PositionNeed {
  position: string;
  starterValue: number;
  leagueAverage: number;
  vsAverage: number; // negative = weaker than average
}

export interface TeamReport {
  team: Team;
  strength: TeamStrength;
  rank: number; // 1 = strongest by lineup + depth value
  needs: PositionNeed[]; // weakest positions first
  strengths: PositionNeed[]; // strongest positions first
  surplus: { player: Player; marginalCost: number }[]; // valuable players the team barely needs
}

const SKILL = ["QB", "RB", "WR", "TE"];

export function strengths(ctx: LeagueContext): Map<number, TeamStrength> {
  return new Map(ctx.teams.map((t) => [t.rosterId, teamStrength(t, ctx.settings)]));
}

export function analyzeLeague(ctx: LeagueContext): TeamReport[] {
  const s = strengths(ctx);
  const n = ctx.teams.length || 1;
  const avg: Record<string, number> = {};
  for (const pos of SKILL) {
    avg[pos] = [...s.values()].reduce((a, t) => a + (t.byPosition[pos] ?? 0), 0) / n;
  }
  const ranked = [...ctx.teams].sort((a, b) => s.get(b.rosterId)!.total - s.get(a.rosterId)!.total);

  return ctx.teams.map((team) => {
    const st = s.get(team.rosterId)!;
    const pos: PositionNeed[] = SKILL.map((p) => ({
      position: p,
      starterValue: st.byPosition[p] ?? 0,
      leagueAverage: avg[p],
      vsAverage: (st.byPosition[p] ?? 0) - avg[p],
    }));
    // Normalize by average so a 1,000 gap at TE (small pool) reads bigger than at WR.
    const rel = (x: PositionNeed) => x.vsAverage / Math.max(x.leagueAverage, 1);
    const needs = pos.filter((x) => x.vsAverage < 0).sort((a, b) => rel(a) - rel(b));
    const strong = pos.filter((x) => x.vsAverage > 0).sort((a, b) => rel(b) - rel(a));

    // Surplus: valuable players whose loss barely dents the team (bench depth, extra QBs, etc.).
    const surplus = team.players
      .filter((p) => p.value >= 1000 && SKILL.includes(p.position))
      .map((p) => {
        const without = teamStrength(
          { rosterId: team.rosterId, players: team.players.filter((q) => q.id !== p.id) },
          ctx.settings,
        );
        return { player: p, marginalCost: st.total - without.total };
      })
      .filter((x) => x.marginalCost < x.player.value * 0.5)
      .sort((a, b) => b.player.value - b.marginalCost - (a.player.value - a.marginalCost));

    return {
      team,
      strength: st,
      rank: ranked.findIndex((t) => t.rosterId === team.rosterId) + 1,
      needs,
      strengths: strong,
      surplus,
    };
  });
}

export function teamReport(ctx: LeagueContext, rosterId: number): TeamReport {
  const r = analyzeLeague(ctx).find((x) => x.team.rosterId === rosterId);
  if (!r) throw new Error(`No team with roster id ${rosterId}`);
  return r;
}
