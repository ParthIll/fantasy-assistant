// Plain-text formatting shared by the CLI, the chat tools and (later) SMS replies.
// Kept compact so it fits in a text message.

import type {
  AvailablePlayer,
  LeagueInfo,
  Matchup,
  Player,
  PlayerSearchResult,
  Standing,
  Team,
  Transaction,
} from "../platform/types.js";

const pl = (p: Player) =>
  `${p.name} (${p.position}${p.team ? `, ${p.team}` : ", FA"}${p.injuryStatus ? `, ${p.injuryStatus}` : ""})`;

export function formatLeague(l: LeagueInfo): string {
  return [
    `${l.name} (${l.platform}, ${l.season}, ${l.status})`,
    `${l.numTeams} teams, ${l.scoringType.replace("_", "-").toUpperCase()} scoring, week ${l.currentWeek}`,
    `Lineup: ${l.rosterPositions.filter((p) => p !== "BN").join(", ")}`,
    l.usesFaab ? `Waivers: FAAB, $${l.faabBudget} budget` : "Waivers: rolling/priority",
    l.playoffWeekStart ? `Playoffs start week ${l.playoffWeekStart}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function formatStandings(rows: Standing[]): string {
  return rows
    .map(
      (r) =>
        `${r.rank}. ${r.teamName} ${r.wins}-${r.losses}${r.ties ? `-${r.ties}` : ""}  PF ${r.pointsFor.toFixed(1)}  PA ${r.pointsAgainst.toFixed(1)}`,
    )
    .join("\n");
}

export function formatTeam(t: Team): string {
  const lines = [
    `${t.name}${t.name !== t.ownerName ? ` (${t.ownerName})` : ""}: ${t.wins}-${t.losses}${t.ties ? `-${t.ties}` : ""}, PF ${t.pointsFor.toFixed(1)}`,
  ];
  if (t.faabRemaining !== null) lines.push(`FAAB left: $${t.faabRemaining}`);
  if (t.waiverPosition !== null) lines.push(`Waiver position: ${t.waiverPosition}`);
  lines.push("Starters:", ...t.starters.map((p) => `  ${pl(p)}`));
  if (t.bench.length) lines.push("Bench:", ...t.bench.map((p) => `  ${pl(p)}`));
  if (t.reserve.length) lines.push("IR:", ...t.reserve.map((p) => `  ${pl(p)}`));
  if (t.taxi.length) lines.push("Taxi:", ...t.taxi.map((p) => `  ${pl(p)}`));
  return lines.join("\n");
}

export function formatMatchups(ms: Matchup[], detail = false): string {
  if (!ms.length) return "No matchups found for that week.";
  const out = [`Week ${ms[0].week}`];
  for (const m of ms) {
    if (!m.away) {
      out.push(`${m.home.teamName} ${m.home.points.toFixed(2)} (no opponent)`);
      continue;
    }
    out.push(
      `${m.home.teamName} ${m.home.points.toFixed(2)} vs ${m.away.teamName} ${m.away.points.toFixed(2)}`,
    );
    if (detail) {
      for (const side of [m.home, m.away]) {
        // Yahoo and ESPN scoreboards don't list each starter's points; skip the empty header.
        if (!side.starters.length) continue;
        out.push(`  ${side.teamName}:`);
        for (const s of side.starters)
          out.push(`    ${pl(s.player)} ${s.points === null ? "-" : s.points.toFixed(2)}`);
      }
    }
  }
  return out.join("\n");
}

export function formatAvailable(ps: AvailablePlayer[]): string {
  if (!ps.length) return "No available players matched.";
  return ps
    .map(
      (p, i) =>
        `${i + 1}. ${pl(p)}${p.trendingAdds24h ? `  +${p.trendingAdds24h.toLocaleString()} adds/24h` : ""}`,
    )
    .join("\n");
}

export function formatPlayerSearch(ps: PlayerSearchResult[]): string {
  if (!ps.length) return "No players matched.";
  return ps
    .map((p) => `${pl(p)}: ${p.ownedBy ? `on ${p.ownedBy.teamName}` : "available (not rostered)"}`)
    .join("\n");
}

export const PENDING_NOTE =
  "Waiver claims stay private until they process, so I can't see claims made outside this app. Check them in your league's app under Waivers.";

export function describeTx(t: Transaction, myTeamId?: string): string {
  const day = new Date(t.at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const list = (ps: { name: string }[]) => ps.map((p) => p.name).join(", ");
  const kind = t.type === "waiver" ? "Waiver" : t.type === "free_agent" ? "Free agent" : t.type === "trade" ? "Trade" : t.type;
  if (t.type === "trade") return `${day} ${kind}: ` + t.teams.map((x) => `${x.teamName} got ${list(x.adds) || "nothing"}`).join("; ");
  const side = (myTeamId && t.teams.find((x) => x.teamId === myTeamId)) || t.teams[0];
  const who = myTeamId ? "" : `${side?.teamName}: `;
  const parts = [side?.adds.length ? `added ${list(side.adds)}` : "", side?.drops.length ? `dropped ${list(side.drops)}` : ""].filter(Boolean);
  const bid = t.bid ? ` ($${t.bid})` : "";
  const failed = t.status === "failed" ? " (claim failed)" : "";
  return `${day} ${kind}${bid}: ${who}${parts.join(", ") || "no players"}${failed}`;
}
