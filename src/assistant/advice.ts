// Weekly advice built on the projections in Insights: lineup optimizer, start/sit,
// position rankings, and waiver recommendations with a suggested drop and FAAB bid.
//
// Everything here is pure given a LeagueState (no network except the provider's
// free-agent list for waivers), so the engine, the AI tools, the app API and the
// eval suite all give the same answers.
import type { LeagueState } from "../ai/tools.js";
import { SLOT_ELIGIBILITY } from "../trade/lineup.js";
import type { AvailablePlayer, Move, Player } from "../platform/types.js";
import { normName } from "../sleeper/provider.js";

const SKILL = new Set(["QB", "RB", "WR", "TE"]);
const OUT = /^(out|ir|pup|sus|nfi|doubtful)$/i;

export interface WeekLine {
  player: Player;
  points: number;
  opp: string | null;
  home: boolean | null;
  /** "sleeper" projection, our "model", "bye", or "none" (kickers, defenses, unknown ids). */
  source: string;
}

/** Name of the week we give advice for: the insights' current week, else the league's. */
export function adviceWeek(s: LeagueState, week?: number | null): number {
  return week ?? s.insights?.currentWeek ?? 1;
}

/** One player's projection for one week. */
export function weekLine(s: LeagueState, p: Player, week?: number | null): WeekLine {
  const w = adviceWeek(s, week);
  const ins = s.insights;
  const hit = ins?.weekly(p.id).find((x) => x.week === w);
  if (!hit) {
    // No model for this player (K, DEF, unknown id): fall back to his market value as a rough tiebreak.
    const opp = ins?.opponent(p.team, w) ?? null;
    return { player: p, points: 0, opp: opp?.opp ?? null, home: opp?.home ?? null, source: "none" };
  }
  let points = hit.points;
  // Out and Doubtful are about this week. IR, PUP and suspensions keep a player out of later weeks too.
  const thisWeek = w === (ins?.currentWeek ?? w);
  if (thisWeek && OUT.test(p.injuryStatus ?? "")) points = /doubtful/i.test(p.injuryStatus ?? "") ? Math.min(points, hit.points * 0.3) : 0;
  else if (!thisWeek && /^(ir|pup|sus|nfi)$/i.test(p.injuryStatus ?? "")) points = 0;
  return { player: p, points, opp: hit.opp, home: hit.home, source: hit.source };
}

const rosterOf = (s: LeagueState) => (s.myTeam ? [...s.myTeam.starters, ...s.myTeam.bench, ...s.myTeam.reserve] : []);

export interface LineupPlan {
  week: number;
  /** Best lineup, slot by slot (skill slots only; K and DEF stay as they are). */
  slots: { slot: string; line: WeekLine | null }[];
  /** Players to move, in the platform's slot names. */
  changes: { player: Player; from: string; to: string }[];
  current: number;
  best: number;
  /** Starters with no game or ruled out this week. */
  problems: string[];
}

/** Best skill-position lineup for the week, and the moves to get there from the current one. */
export function optimizeLineup(s: LeagueState, week?: number | null): LineupPlan | null {
  if (!s.myTeam || !s.insights) return null;
  const w = adviceWeek(s, week);
  const slots = s.ctx.settings.slots.filter((x) => (SLOT_ELIGIBILITY[x] ?? [x]).every((p) => SKILL.has(p)));
  const pool = [...s.myTeam.starters, ...s.myTeam.bench].filter((p) => SKILL.has(p.position));
  const lines = new Map(pool.map((p) => [p.id, weekLine(s, p, w)]));
  const used = new Set<string>();
  // Most restrictive slots first, best projection that fits.
  const order = slots.map((slot, i) => ({ slot, i, n: (SLOT_ELIGIBILITY[slot] ?? [slot]).length })).sort((a, b) => a.n - b.n);
  const filled: (WeekLine | null)[] = new Array(slots.length).fill(null);
  const sorted = [...lines.values()].sort((a, b) => b.points - a.points);
  for (const { slot, i } of order) {
    const elig = SLOT_ELIGIBILITY[slot] ?? [slot];
    const pick = sorted.find((l) => !used.has(l.player.id) && elig.includes(l.player.position));
    if (pick) {
      used.add(pick.player.id);
      filled[i] = pick;
    }
  }
  const currentStarters = s.myTeam.starters.filter((p) => SKILL.has(p.position));
  const current = currentStarters.reduce((t, p) => t + (lines.get(p.id)?.points ?? 0), 0);
  const best = filled.reduce((t, l) => t + (l?.points ?? 0), 0);

  // Moves: compare slot names. A player keeps his spot if he stays in a slot of the same name.
  const newSlot = new Map<string, string>();
  filled.forEach((l, i) => l && newSlot.set(l.player.id, slots[i]));
  const changes: LineupPlan["changes"] = [];
  for (const p of pool) {
    const from = p.slot ?? (s.myTeam.starters.includes(p) ? p.position : "BN");
    const to = newSlot.get(p.id) ?? "BN";
    if (from !== to && !(from === "BN" && to === "BN")) changes.push({ player: p, from, to });
  }
  const problems = currentStarters
    .map((p) => lines.get(p.id)!)
    .filter((l) => l.source === "bye" || (l.points === 0 && OUT.test(l.player.injuryStatus ?? "")))
    .map((l) => `${l.player.name} (${l.source === "bye" ? "bye" : l.player.injuryStatus})`);
  return { week: w, slots: slots.map((slot, i) => ({ slot, line: filled[i] })), changes, current, best, problems };
}

export function lineupMove(plan: LineupPlan): Move | null {
  if (!plan.changes.length) return null;
  return { kind: "lineup", week: plan.week, changes: plan.changes };
}

const vs = (l: WeekLine) => (l.source === "bye" ? "bye" : l.opp ? `${l.home ? "vs" : "@"} ${l.opp}` : "");

export function formatLineupPlan(p: LineupPlan): string {
  const out = [`Best lineup for week ${p.week}: ${p.best.toFixed(1)} projected pts (current ${p.current.toFixed(1)}).`];
  for (const { slot, line } of p.slots)
    out.push(`  ${slot.replace("SUPER_FLEX", "SFLEX")}: ${line ? `${line.player.name} ${line.points.toFixed(1)} ${vs(line)}`.trim() : "(empty)"}`);
  if (p.problems.length) out.push(`Can't play: ${p.problems.join(", ")}.`);
  if (!p.changes.length) out.push("Your lineup is already set right.");
  else out.push("Moves: " + p.changes.filter((c) => c.to !== "BN").map((c) => `${c.player.name} to ${c.to}`).join(", ") + ".");
  return out.join("\n");
}

/** Resolves names against the user's roster first, then the whole league. */
function findAnywhere(s: LeagueState, name: string): Player | null {
  const q = normName(name);
  const mine = rosterOf(s);
  const all = s.ctx.teams.flatMap((t) => t.players);
  const hit =
    mine.find((p) => normName(p.name) === q) ??
    mine.find((p) => normName(p.name).includes(q)) ??
    all.find((p) => normName(p.name) === q) ??
    all.find((p) => normName(p.name).includes(q));
  if (!hit) return null;
  if ("injuryStatus" in hit) return hit as Player;
  const tp = hit as any;
  return { id: tp.id, name: tp.name, position: tp.position, team: tp.nflTeam, injuryStatus: tp.injury, age: tp.age };
}

export interface StartSitAnswer {
  week: number;
  ranked: WeekLine[];
  missing: string[];
  /** True when the top two are within 1.5 points: a coin flip. */
  close: boolean;
}

export function startSit(s: LeagueState, names: string[], week?: number | null): StartSitAnswer {
  const w = adviceWeek(s, week);
  const missing: string[] = [];
  const lines: WeekLine[] = [];
  for (const n of names) {
    const p = findAnywhere(s, n);
    if (p) lines.push(weekLine(s, p, w));
    else missing.push(n);
  }
  const ranked = lines.sort((a, b) => b.points - a.points);
  return { week: w, ranked, missing, close: ranked.length > 1 && ranked[0].points - ranked[1].points < 1.5 };
}

export function formatStartSit(a: StartSitAnswer): string {
  if (a.missing.length) return `I couldn't find ${a.missing.join(", ")}.`;
  if (a.ranked.length < 2) return "Name at least two players, like: start Pacheco or Warren?";
  const [top, next] = a.ranked;
  const head = a.ranked.every((l) => l.source === "none")
    ? `I don't have projections for these players this week.`
    : a.close
      ? `Coin flip, slight lean ${top.player.name}.`
      : `Start ${top.player.name}.`;
  const why = (l: WeekLine) =>
    `  ${l.player.name} (${l.player.position}${l.player.injuryStatus ? `, ${l.player.injuryStatus}` : ""}): ${l.points.toFixed(1)} pts ${vs(l)}`.trimEnd();
  const tail = top.source === "bye" || next.source === "bye" ? "" : a.close ? "\nWithin 1.5 points, so go with your gut or the later game for news." : "";
  return [`Week ${a.week}: ${head}`, ...a.ranked.map(why)].join("\n") + tail;
}

export interface RankRow {
  rank: number;
  line: WeekLine;
  /** "you", another team's name, or "FA". */
  owner: string;
  /** Rest-of-season points per week. */
  ros: number;
}

/** This week's rankings at a position across every player the model knows. */
export function rankings(s: LeagueState, pos: string, opts: { week?: number | null; limit?: number; freeAgentsOnly?: boolean } = {}): RankRow[] {
  const ins = s.insights;
  if (!ins) return [];
  const w = adviceWeek(s, opts.week);
  const owner = new Map<string, string>();
  for (const t of s.ctx.teams) for (const p of t.players) owner.set(p.id, t.rosterId === s.myRosterId ? "you" : t.name);
  const P = pos.toUpperCase();
  return ins
    .allPlayers()
    .filter((m) => m.pos === P && m.team)
    .filter((m) => !opts.freeAgentsOnly || !owner.has(m.id))
    .map((m) => {
      const p: Player = { id: m.id, name: m.name, position: m.pos, team: m.team, injuryStatus: m.injury, age: null };
      return { line: weekLine(s, p, w), owner: owner.get(m.id) ?? "FA", ros: ins.projected(m.id).perWeek };
    })
    .filter((r) => r.line.points > 0)
    .sort((a, b) => b.line.points - a.line.points)
    .slice(0, opts.limit ?? 20)
    .map((r, i) => ({ rank: i + 1, ...r }));
}

export function formatRankings(pos: string, rows: RankRow[], week: number): string {
  if (!rows.length) return `No ${pos} projections loaded for week ${week}.`;
  return [`Week ${week} ${pos} rankings:`, ...rows.map((r) => `${r.rank}. ${r.line.player.name} ${r.line.points.toFixed(1)} ${vs(r.line)}${r.owner === "FA" ? " (FA)" : r.owner === "you" ? " (yours)" : ""}`.trimEnd())].join("\n");
}

export interface WaiverRec {
  player: AvailablePlayer;
  /** Rest-of-season projected points per week. */
  ros: number;
  thisWeek: number;
  /** Points per week over the player he'd replace in your lineup or bench (positive = upgrade). */
  upgrade: number;
  drop: Player | null;
  /** Suggested FAAB bid in dollars, when the league uses FAAB. */
  bid: number | null;
  why: string;
}

/**
 * Free agents worth adding: projected rest-of-season points vs your weakest player at the
 * same position, with a suggested drop (your lowest-projected bench player) and FAAB bid.
 */
export async function waiverRecs(s: LeagueState, opts: { position?: string | null; limit?: number } = {}): Promise<WaiverRec[]> {
  if (!s.myTeam) return [];
  const ins = s.insights;
  const avail = await s.provider.getAvailablePlayers({ position: opts.position ?? undefined, limit: 40 });
  const ros = (id: string) => ins?.projected(id).perWeek ?? 0;
  const mine = [...s.myTeam.starters, ...s.myTeam.bench].filter((p) => SKILL.has(p.position));
  const bench = s.myTeam.bench.filter((p) => !s.myTeam!.starters.includes(p));
  const dropPool = (bench.length ? bench : mine).filter((p) => p.position !== "K" && p.position !== "DEF");
  const drop = [...dropPool].sort((a, b) => ros(a.id) - ros(b.id))[0] ?? null;
  const teamFaab = s.myTeam.faabRemaining;
  const budget = Math.max(teamFaab ?? 0, 1);
  const recs = avail
    .filter((p) => SKILL.has(p.position) || opts.position)
    .map((p): WaiverRec => {
      const same = mine.filter((m) => m.position === p.position).sort((a, b) => ros(a.id) - ros(b.id));
      const worst = same[0];
      const base = worst ? ros(worst.id) : 0;
      const r = ros(p.id);
      const upgrade = r - base;
      const thisWeek = ins ? weekLine(s, p).points : 0;
      // GUESS: bid scales with weekly upgrade; 3+ pts/wk is a must-add (~25% of what's left).
      const share = Math.max(0, Math.min(0.35, upgrade / 12));
      const bid = teamFaab != null ? Math.max(upgrade > 0 ? 1 : 0, Math.round(budget * share)) : null;
      const why = ins
        ? `${r.toFixed(1)} pts/wk rest of season${worst ? `, ${upgrade >= 0 ? "+" : ""}${upgrade.toFixed(1)} over ${worst.name}` : ""}${p.trendingAdds24h ? `, ${p.trendingAdds24h.toLocaleString()} adds today` : ""}`
        : `${p.trendingAdds24h ? `${p.trendingAdds24h.toLocaleString()} adds today` : "top available"}`;
      return { player: p, ros: r, thisWeek, upgrade, drop: drop && drop.position !== p.position ? drop : (same[0] ?? drop), bid, why };
    });
  const sorted = ins ? recs.sort((a, b) => b.upgrade - a.upgrade || b.ros - a.ros) : recs;
  return sorted.slice(0, opts.limit ?? 5);
}

export function formatWaiverRecs(recs: WaiverRec[]): string {
  if (!recs.length) return "No free agents worth a move right now.";
  const line = (r: WaiverRec, i: number) =>
    `${i + 1}. ${r.player.name} (${r.player.position}${r.player.team ? `, ${r.player.team}` : ""}): ${r.why}.` +
    (r.drop && r.upgrade > 0 ? ` Drop ${r.drop.name}.` : "") +
    (r.bid != null && r.upgrade > 0 ? ` Bid $${r.bid}.` : "");
  // Only real upgrades are worth a claim; anything within 0.3 pts/wk is noise.
  const real = recs.filter((r) => r.upgrade > 0.3);
  if (real.length) {
    const out = ["Best pickups for you:", ...real.map(line)];
    if (real.length < recs.length) out.push("Nobody else on the wire beats what you have.");
    return out.join("\n");
  }
  if (recs.every((r) => Number.isFinite(r.upgrade) && r.upgrade !== 0))
    return ["No free agent beats your roster right now. Closest:", ...recs.slice(0, 3).map(line)].join("\n");
  return ["Best pickups for you:", ...recs.map(line)].join("\n");
}

// ---------- playoffs ----------

export interface PlayoffOutlook {
  start: number;
  weeks: number[];
  rows: { player: Player; lines: WeekLine[]; total: number }[];
  byes: { player: Player; week: number }[];
}

/** Each starter's opponents and projected points in the fantasy playoff weeks. */
export function playoffOutlook(s: LeagueState): PlayoffOutlook | null {
  if (!s.myTeam) return null;
  const start = s.ctx.settings.playoffWeekStart || 15;
  const weeks = [start, start + 1, start + 2].filter((w) => w <= 18);
  const players = s.myTeam.starters.filter((p) => SKILL.has(p.position));
  const rows = players.map((p) => {
    const lines = weeks.map((w) => weekLine(s, p, w));
    return { player: p, lines, total: lines.reduce((a, l) => a + l.points, 0) };
  });
  const byes = rows.flatMap((r) => r.lines.filter((l) => l.source === "bye").map((l, _i) => ({ player: r.player, week: weeks[r.lines.indexOf(l)] })));
  return { start, weeks, rows: rows.sort((a, b) => b.total - a.total), byes };
}

export function formatPlayoffs(o: PlayoffOutlook, hasProjections: boolean): string {
  const span = `weeks ${o.weeks[0]}-${o.weeks.at(-1)}`;
  const out = [`Playoffs start week ${o.start} (${span}).`];
  if (o.byes.length) out.push(`Byes: ${o.byes.map((b) => `${b.player.name} week ${b.week}`).join(", ")}.`);
  else if (hasProjections) out.push("None of your starters has a bye in the playoffs.");
  if (!hasProjections) return out.join("\n") + "\nProjections aren't loaded, so I can't show matchups yet.";
  out.push("Your starters:");
  for (const r of o.rows)
    out.push(`  ${r.player.name}: ${r.lines.map((l) => vs(l) || "?").join(", ")} (${r.total.toFixed(1)} pts)`);
  return out.join("\n");
}

// ---------- league rules ----------

const KEY_NAMES: [string, string][] = [
  ["rec", "reception"],
  ["pass_td", "passing TD"],
  ["rush_td", "rushing TD"],
  ["rec_td", "receiving TD"],
  ["pass_int", "interception"],
  ["fum_lost", "fumble lost"],
  ["pass_yd", "passing yard"],
  ["rush_yd", "rushing yard"],
  ["rec_yd", "receiving yard"],
];

/** Scoring and roster rules in plain words. */
export function formatRules(s: LeagueState): string {
  const st = s.ctx.settings;
  const sc = st.scoring ?? {};
  const ppr = st.ppr === 1 ? "Full PPR (1 pt per catch)" : st.ppr === 0.5 ? "Half PPR (0.5 per catch)" : st.ppr === 0 ? "Standard (no points per catch)" : `${st.ppr} pts per catch`;
  const flex = st.slots.filter((x) => x === "FLEX").length;
  const sflex = st.slots.filter((x) => x === "SUPER_FLEX").length;
  const counts = new Map<string, number>();
  for (const x of st.slots) counts.set(x, (counts.get(x) ?? 0) + 1);
  const pts = (v: number) => (Math.abs(v) < 1 ? `${v} (${(v === 0 ? 0 : 1 / v).toFixed(0)} yds a point)` : `${v}`);
  const scoring = KEY_NAMES.filter(([k]) => sc[k] != null && k !== "rec").map(([k, n]) => `${n} ${pts(sc[k])}`);
  const dl = st.tradeDeadlineWeek && st.tradeDeadlineWeek !== 99 ? st.tradeDeadlineWeek : null;
  const week = s.insights?.currentWeek ?? null;
  return [
    `${ppr}, ${st.numTeams} teams.`,
    `Lineup: ${[...counts].map(([k, n]) => `${n} ${k.replace("SUPER_FLEX", "superflex")}`).join(", ")}${flex ? ` (${flex} flex spot${flex > 1 ? "s" : ""})` : ""}${sflex ? ", superflex league" : ""}.`,
    scoring.length ? `Scoring: ${scoring.join(", ")}.` : "",
    `Playoffs start week ${st.playoffWeekStart}${st.playoffTeams ? ` with ${st.playoffTeams} teams` : ""}.`,
    dl ? `Trade deadline: week ${dl}${week && week > dl ? " (passed)" : ""}.` : "No trade deadline.",
  ]
    .filter(Boolean)
    .join("\n");
}

// ---------- replacing a player ----------

/** Who should take a player's spot this week: best bench option and best free agent. */
export async function replacement(s: LeagueState, name: string, week?: number | null): Promise<string> {
  if (!s.myTeam) return "I couldn't find your team.";
  const w = adviceWeek(s, week);
  const roster = rosterOf(s);
  const out = roster.find((p) => normName(p.name) === normName(name)) ?? roster.find((p) => normName(p.name).includes(normName(name)));
  if (!out) return `${name} isn't on your roster.`;
  const slot = out.slot && out.slot !== "BN" && out.slot !== "IR" ? out.slot : out.position;
  const fits = (p: Player) => (SLOT_ELIGIBILITY[slot] ?? [out.position]).includes(p.position);
  const bench = s.myTeam.bench.filter((p) => p.id !== out.id && fits(p)).map((p) => weekLine(s, p, w)).sort((a, b) => b.points - a.points);
  const recs = await waiverRecs(s, { position: out.position, limit: 3 });
  const fa = recs[0];
  const lines: string[] = [];
  const best = bench[0];
  // If he starts, the best fix can be a shuffle (a flex moving over, a bench RB into flex),
  // which the lineup optimizer finds and a same-position swap would miss.
  const plan = out.slot && out.slot !== "BN" ? optimizeLineup(s, w) : null;
  const ins = plan?.changes.filter((c) => c.to !== "BN") ?? [];
  if (plan && ins.length && plan.changes.some((c) => c.player.id === out.id)) {
    const byId = new Map(plan.slots.filter((x) => x.line).map((x) => [x.line!.player.id, x.line!]));
    lines.push(
      `Best fix: ${ins.map((c) => `${c.player.name} to ${c.to}${byId.get(c.player.id) ? ` (${byId.get(c.player.id)!.points.toFixed(1)} pts)` : ""}`).join(", ")}. That's +${(plan.best - plan.current).toFixed(1)} pts. Say "set my lineup" to line it up.`,
    );
  } else if (best && best.points > 0) lines.push(`Start ${best.player.name} (${best.points.toFixed(1)} pts ${vs(best)}) in ${out.name}'s spot.`.replace(" )", ")"));
  else lines.push(`Nobody on your bench fits ${out.name}'s spot (${slot}).`);
  if (fa && (!best || weekLine(s, fa.player, w).points > best.points + 1))
    lines.push(`Better: pick up ${fa.player.name} (${weekLine(s, fa.player, w).points.toFixed(1)} pts this week).${fa.drop ? ` Text "pick up ${fa.player.name} drop ${fa.drop.name}" to line it up.` : ""}`);
  else if (fa) lines.push(`Best free agent there: ${fa.player.name} (${weekLine(s, fa.player, w).points.toFixed(1)} pts this week).`);
  return lines.join("\n");
}

// ---------- one player's FAAB bid ----------

export async function bidAdvice(s: LeagueState, name: string): Promise<{ text: string; rec: WaiverRec | null }> {
  const found = await s.provider.findPlayers(name, 3);
  const p = found[0];
  if (!p) return { text: `I couldn't find ${name}.`, rec: null };
  if (p.ownedBy) return { text: `${p.name} is on ${p.ownedBy.teamName}'s roster, so there's nothing to bid on.`, rec: null };
  const recs = await waiverRecs(s, { position: p.position, limit: 60 });
  const rec = recs.find((r) => r.player.id === p.id) ?? null;
  if (!rec) return { text: `${p.name} doesn't show up as available on the wire right now.`, rec: null };
  if (rec.bid == null) return { text: `${p.name}: ${rec.why}. Your league doesn't use FAAB, so it's a waiver claim, no bid.`, rec };
  if (rec.upgrade <= 0.3)
    return { text: `${p.name}: ${rec.why}. He doesn't beat what you have, so I'd pass, or bid $${Math.min(1, rec.bid)} at most.`, rec };
  const left = s.myTeam?.faabRemaining;
  return {
    text: `Bid $${rec.bid} on ${p.name}${left != null ? ` (of your $${left})` : ""}: ${rec.why}.${rec.drop ? ` Drop ${rec.drop.name}.` : ""}\nThat bid is a rule of thumb from his weekly upgrade, not what others will bid. Text "do it" to line up the claim.`,
    rec,
  };
}

// ---------- weekly to-do ----------

export async function weeklyTodo(s: LeagueState): Promise<{ text: string; plan: LineupPlan | null; rec: WaiverRec | null }> {
  if (!s.myTeam) return { text: "I couldn't find your team.", plan: null, rec: null };
  const plan = optimizeLineup(s);
  const recs = await waiverRecs(s, { limit: 3 });
  const rec = recs.find((r) => r.upgrade > 0.3) ?? null;
  const todo: string[] = [];
  if (plan?.problems.length) todo.push(`Fix your lineup: ${plan.problems.join("; ")}.`);
  if (plan && plan.changes.some((c) => c.to !== "BN"))
    todo.push(`Lineup swaps worth +${(plan.best - plan.current).toFixed(1)} pts: ${plan.changes.filter((c) => c.to !== "BN").map((c) => `${c.player.name} to ${c.to}`).join(", ")}. Text "set my lineup".`);
  if (rec) todo.push(`Waivers: ${rec.player.name} (${rec.why})${rec.drop ? `, drop ${rec.drop.name}` : ""}${rec.bid ? `, bid about $${rec.bid}` : ""}.`);
  const q = s.myTeam.starters.filter((p) => /questionable/i.test(p.injuryStatus ?? ""));
  if (q.length) todo.push(`Watch the injury news on ${q.map((p) => p.name).join(", ")} before kickoff.`);
  if (!todo.length) return { text: "You're set: best lineup in, nobody hurt, and nothing on the wire beats your roster.", plan, rec };
  return { text: [`This week (${adviceWeek(s)}):`, ...todo.map((t, i) => `${i + 1}. ${t}`)].join("\n"), plan, rec };
}
