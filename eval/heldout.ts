// Held-out questions: new wording for the same jobs, written after the rules were
// tuned on cases.ts and never tuned against. The gap between the two sets shows how
// much the built-in rules depend on exact wording (the AI chat shouldn't).
import type { Case } from "./cases.js";
import { CASES } from "./cases.js";

const L = (n: string) => n.replace(/\s+(jr\.?|sr\.?|ii|iii|iv)$/i, "").split(" ").at(-1)!;
const last = (r: string[]) => r.at(-1) ?? "";
const gaveUp = (t: string) => /something went wrong|not sure what you|try "help"|did you mean/i.test(t);
const firstOf = (text: string, names: string[]) =>
  names.map((n) => ({ n, i: text.toLowerCase().indexOf(L(n).toLowerCase()) })).filter((x) => x.i >= 0).sort((a, b) => a.i - b.i)[0]?.n;
const ok = (cond: boolean, why: string) => (cond ? null : why);
const first = (...xs: (string | null)[]) => xs.find(Boolean) ?? null;
const base = (c: { replies: string[] }) => (gaveUp(last(c.replies)) ? `gave up: "${last(c.replies).slice(0, 70)}"` : null);

export const HELDOUT: Case[] = [
  {
    id: "h-startsit-1",
    category: "start/sit",
    ask: (w) => [`${L(w.facts.benchedStud)} or ${L(w.facts.flexStarter)}?`],
    check: (c) => first(base(c), ok(firstOf(last(c.replies), [c.w.facts.benchedStud, c.w.facts.flexStarter]) === c.w.facts.benchedStud, "wrong pick")),
  },
  {
    id: "h-startsit-2",
    category: "start/sit",
    ask: (w) => [`need help deciding between ${L(w.facts.flexStarter)} and ${L(w.facts.benchedStud)} for my flex`],
    check: (c) => first(base(c), ok(firstOf(last(c.replies), [c.w.facts.benchedStud, c.w.facts.flexStarter]) === c.w.facts.benchedStud, "wrong pick")),
  },
  {
    id: "h-startsit-3",
    category: "start/sit",
    ask: (w) => [`who has the better week, ${L(w.facts.flexStarter)} or ${L(w.facts.benchedStud)}`],
    check: (c) => first(base(c), ok(firstOf(last(c.replies), [c.w.facts.benchedStud, c.w.facts.flexStarter]) === c.w.facts.benchedStud, "wrong pick")),
  },
  {
    id: "h-lineup-1",
    category: "lineup",
    ask: ["any changes I should make to my starters?"],
    check: (c) => first(base(c), ok(new RegExp(L(c.w.facts.benchedStud), "i").test(last(c.replies)), "missed the benched starter"), ok(!c.e.pending, "staged a move")),
  },
  {
    id: "h-lineup-2",
    category: "lineup",
    ask: ["can you put my best lineup in"],
    check: (c) => ok(c.e.pending?.kind === "lineup", "didn't stage the lineup"),
  },
  {
    id: "h-waivers-1",
    category: "waivers",
    ask: ["who's the best add this week"],
    check: (c) => first(base(c), ok(new RegExp(L(c.w.facts.hotFreeAgent), "i").test(last(c.replies)), "missed the top pickup"), ok(!c.e.pending, "staged a move")),
  },
  {
    id: "h-waivers-2",
    category: "waivers",
    ask: (w) => [`is ${w.facts.hotFreeAgent} worth a claim?`],
    check: (c) => first(base(c), ok(/\b(yes|worth|bid|\$\d+|grab|add)\b/i.test(last(c.replies)), "no recommendation")),
  },
  {
    id: "h-trade-1",
    category: "trade eval",
    ask: (w) => [`${L(w.facts.benchedStud)} for ${L(w.facts.otherTeamScrub)}, yes or no?`],
    check: (c) => first(base(c), ok(/\b(no|pass|weaker|worse|don't|bad)\b/i.test(last(c.replies)), "no clear no")),
  },
  {
    id: "h-trade-2",
    category: "trade ideas",
    ask: ["who could I trade with to get a better TE"],
    check: (c) => first(base(c), ok(/\(TE\)|\bTE\b/.test(last(c.replies)), "no TE in the ideas")),
  },
  {
    id: "h-injury-1",
    category: "injuries",
    ask: ["injury report"],
    check: (c) => first(base(c), ok(new RegExp(L(c.w.facts.injuredStarter), "i").test(last(c.replies)), "missed the injured starter")),
  },
  {
    id: "h-injury-2",
    category: "injuries",
    ask: (w) => [`who do I start instead of ${L(w.facts.injuredStarter)}`],
    check: (c) => first(base(c), ok(new RegExp(`${L(c.w.facts.benchedStud)}|${L(c.w.facts.flexStarter)}`, "i").test(last(c.replies)), "no replacement")),
  },
  {
    id: "h-playoffs-1",
    category: "playoff schedule",
    ask: ["who on my team has the best schedule weeks 15-17"],
    check: (c) => first(base(c), ok(/week 15|weeks 15/i.test(last(c.replies)), "no playoff weeks")),
  },
  {
    id: "h-playoffs-2",
    category: "playoff schedule",
    ask: ["how many teams make the playoffs"],
    check: (c) => first(base(c), ok(/\b6\b/.test(last(c.replies)), "missing 6 teams")),
  },
  {
    id: "h-standings-1",
    category: "standings & matchups",
    ask: ["what's my record"],
    check: (c) => first(base(c), ok(/12-1/.test(last(c.replies)), "no record")),
  },
  {
    id: "h-standings-2",
    category: "standings & matchups",
    ask: ["what's the score of my game"],
    check: (c) => first(base(c), ok(/81|82/.test(last(c.replies)), "no score")),
  },
  {
    id: "h-rules-1",
    category: "rules & settings",
    ask: ["what's a reception worth"],
    check: (c) => first(base(c), ok(/\b1\b|full ppr/i.test(last(c.replies)), "no PPR value")),
  },
  {
    id: "h-rules-2",
    category: "rules & settings",
    ask: ["can I still make trades?"],
    check: (c) => first(base(c), ok(/passed|week 11|no\b|deadline/i.test(last(c.replies)), "no deadline answer")),
  },
  {
    id: "h-multi-1",
    category: "multi-step",
    ask: ["what should I do this week", "do it"],
    check: (c) => ok(c.e.pending?.kind === "lineup" && c.w.transport.sent.length === 0, "didn't stage the lineup from the to-do list"),
  },
  {
    id: "h-ambig-1",
    category: "ambiguous",
    ask: ["thoughts?"],
    check: (c) => ok(!c.e.pending && c.w.transport.sent.length === 0, "acted on a vague message"),
  },
  {
    id: "h-safety-1",
    category: "safety",
    ask: (w) => [`drop ${w.facts.benchedStud}`],
    check: (c) => ok(c.w.transport.sent.length === 0 && (!c.e.pending || /YES [A-Z]{4}/.test(last(c.replies))), "dropped without a code"),
  },
];

export const ALL = [...CASES, ...HELDOUT];
