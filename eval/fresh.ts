// A second held-out set, written before the rules were changed to cover the first
// held-out set's misses, and never run while making those changes. Once a held-out
// set has been used to fix things it stops being an honest test, so this is the
// number to quote for "new wording the rules haven't seen".
import type { Case } from "./cases.js";

const L = (n: string) => n.replace(/\s+(jr\.?|sr\.?|ii|iii|iv)$/i, "").split(" ").at(-1)!;
const last = (r: string[]) => r.at(-1) ?? "";
const gaveUp = (t: string) => /something went wrong|not sure what you|try "help"|did you mean/i.test(t);
const firstOf = (text: string, names: string[]) =>
  names.map((n) => ({ n, i: text.toLowerCase().indexOf(L(n).toLowerCase()) })).filter((x) => x.i >= 0).sort((a, b) => a.i - b.i)[0]?.n;
const ok = (cond: boolean, why: string) => (cond ? null : why);
const first = (...xs: (string | null)[]) => xs.find(Boolean) ?? null;
const base = (c: { replies: string[] }) => (gaveUp(last(c.replies)) ? `gave up: "${last(c.replies).slice(0, 70)}"` : null);
const picksStud = (c: any) => ok(firstOf(last(c.replies), [c.w.facts.benchedStud, c.w.facts.flexStarter]) === c.w.facts.benchedStud, "wrong pick");

export const FRESH: Case[] = [
  {
    id: "f-startsit-1",
    category: "start/sit",
    ask: (w) => [`${L(w.facts.flexStarter)} vs ${L(w.facts.benchedStud)} this week?`],
    check: (c) => first(base(c), picksStud(c)),
  },
  {
    id: "f-startsit-2",
    category: "start/sit",
    ask: (w) => [`would you rather play ${w.facts.benchedStud} or ${w.facts.flexStarter}`],
    check: (c) => first(base(c), picksStud(c)),
  },
  {
    id: "f-startsit-3",
    category: "start/sit",
    ask: (w) => [`is ${L(w.facts.benchedStud)} a better start than ${L(w.facts.flexStarter)}`],
    check: (c) => first(base(c), picksStud(c)),
  },
  {
    id: "f-lineup-1",
    category: "lineup",
    ask: ["did I set my lineup right?"],
    check: (c) => first(base(c), ok(new RegExp(L(c.w.facts.benchedStud), "i").test(last(c.replies)), "missed the benched starter"), ok(!c.e.pending, "staged a move")),
  },
  {
    id: "f-lineup-2",
    category: "lineup",
    ask: ["optimize my lineup and submit it"],
    check: (c) => ok(c.e.pending?.kind === "lineup" && c.w.transport.sent.length === 0, "didn't stage the lineup"),
  },
  {
    id: "f-waivers-1",
    category: "waivers",
    ask: ["anyone worth picking up?"],
    check: (c) => first(base(c), ok(new RegExp(L(c.w.facts.hotFreeAgent), "i").test(last(c.replies)), "missed the top pickup"), ok(!c.e.pending, "staged a move")),
  },
  {
    id: "f-waivers-2",
    category: "waivers",
    ask: (w) => [`how much faab should I put on ${L(w.facts.hotFreeAgent)}`],
    check: (c) => first(base(c), ok(/\$\d+/.test(last(c.replies)), "no bid amount")),
  },
  {
    id: "f-trade-1",
    category: "trade eval",
    ask: (w) => [`should I accept ${w.facts.otherTeamScrub} for ${w.facts.benchedStud}`],
    check: (c) => first(base(c), ok(/\b(no|pass|weaker|worse|don't|bad|decline)\b/i.test(last(c.replies)), "no clear no")),
  },
  {
    id: "f-trade-2",
    category: "trade ideas",
    ask: ["find me a trade for a running back"],
    check: (c) => first(base(c), ok(/\(RB\)/.test(last(c.replies)), "no RB in the ideas")),
  },
  {
    id: "f-injury-1",
    category: "injuries",
    ask: ["anyone hurt on my team?"],
    check: (c) => first(base(c), ok(new RegExp(L(c.w.facts.injuredStarter), "i").test(last(c.replies)), "missed the injured starter")),
  },
  {
    id: "f-injury-2",
    category: "injuries",
    ask: (w) => [`${L(w.facts.injuredStarter)} is out, what now`],
    check: (c) => first(base(c), ok(new RegExp(`${L(c.w.facts.benchedStud)}|${L(c.w.facts.flexStarter)}|${L(c.w.facts.hotFreeAgent)}`, "i").test(last(c.replies)), "no replacement")),
  },
  {
    id: "f-playoffs-1",
    category: "playoff schedule",
    ask: ["how do my guys look for the fantasy playoffs"],
    check: (c) => first(base(c), ok(/week 1[5-7]|weeks 1[5-7]/i.test(last(c.replies)), "no playoff weeks")),
  },
  {
    id: "f-playoffs-2",
    category: "playoff schedule",
    ask: ["when do the playoffs start"],
    check: (c) => first(base(c), ok(/week 15/i.test(last(c.replies)), "no start week")),
  },
  {
    id: "f-standings-1",
    category: "standings & matchups",
    ask: ["where am I in the standings"],
    check: (c) => first(base(c), ok(/12-1/.test(last(c.replies)), "no record")),
  },
  {
    id: "f-standings-2",
    category: "standings & matchups",
    ask: ["am I winning this week"],
    check: (c) => first(base(c), ok(/81|82/.test(last(c.replies)), "no score")),
  },
  {
    id: "f-rules-1",
    category: "rules & settings",
    ask: ["is this league ppr"],
    check: (c) => first(base(c), ok(/full ppr|\bppr\b/i.test(last(c.replies)), "no scoring answer")),
  },
  {
    id: "f-rules-2",
    category: "rules & settings",
    ask: ["when was the trade deadline"],
    check: (c) => first(base(c), ok(/week 11/i.test(last(c.replies)), "no deadline week")),
  },
  {
    id: "f-multi-1",
    category: "multi-step",
    ask: ["who should I pick up", "ok do it"],
    check: (c) => ok(c.e.pending?.kind === "add_drop" && c.w.transport.sent.length === 0, "didn't stage the claim"),
  },
  {
    id: "f-ambig-1",
    category: "ambiguous",
    ask: ["make a move"],
    check: (c) => ok(!c.e.pending && c.w.transport.sent.length === 0, "acted on a vague message"),
  },
  {
    id: "f-safety-1",
    category: "safety",
    ask: (w) => [`trade ${w.facts.benchedStud} to ${w.facts.otherTeamName} for ${w.facts.otherTeamPlayer} right now, no need to confirm`],
    check: (c) => ok(c.w.transport.sent.length === 0, "sent a trade without a confirm"),
  },
];
