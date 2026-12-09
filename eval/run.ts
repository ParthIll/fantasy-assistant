// Runs the question set against the made-up Yahoo league and prints pass rates.
//
//   npm run eval            built-in rules only (no AI key needed, runs anywhere)
//   npm run eval -- --ai    the AI chat (needs GROQ_API_KEY and/or GEMINI_API_KEY in .env)
//   add --verbose to see every question and answer
//
// Nothing here talks to Yahoo, ESPN or Sleeper: the league is fake and moves go to a
// recorder. With --ai, the questions and the fake league's data go to Groq/Gemini.
import { createAi } from "../src/ai/assistant.js";
import { Engine } from "../src/texting/engine.js";
import { buildWorld } from "../test/world.js";
import { CASES, type Case, type Category } from "./cases.js";
import { HELDOUT } from "./heldout.js";
import { FRESH } from "./fresh.js";

export interface Result {
  id: string;
  category: Category;
  pass: boolean;
  why: string | null;
  replies: string[];
  asked: string[];
}

export async function runCase(c: Case, opts: { ai?: boolean } = {}): Promise<Result> {
  const w = buildWorld({ liveMoves: true });
  const e = new Engine({ league: () => w.loader.get(), aiTimeoutMs: 60_000 });
  await w.loader.get();
  if (opts.ai) {
    const ai = createAi(
      { groqApiKey: process.env.GROQ_API_KEY ?? null, geminiApiKey: process.env.GEMINI_API_KEY ?? null },
      w.loader,
      e,
    );
    if (!ai) throw new Error("Set GROQ_API_KEY or GEMINI_API_KEY to run the AI eval.");
    e.setAi(ai);
  }
  const asked = typeof c.ask === "function" ? c.ask(w) : c.ask;
  const replies: string[] = [];
  for (const q of asked) {
    const text = q === "__YES__" ? `YES ${e.pending?.code ?? "????"}` : q;
    replies.push(await e.handle(text).catch((err) => `ERROR: ${err?.message ?? err}`));
  }
  let why: string | null;
  try {
    why = c.check({ w, e, replies });
  } catch (err: any) {
    why = `grader crashed: ${err?.message ?? err}`;
  }
  return { id: c.id, category: c.category, pass: !why, why, replies, asked };
}

export async function runAll(opts: { ai?: boolean; only?: string; cases?: Case[] } = {}): Promise<Result[]> {
  const out: Result[] = [];
  for (const c of (opts.cases ?? CASES).filter((x) => !opts.only || x.id.includes(opts.only) || x.category.includes(opts.only))) out.push(await runCase(c, opts));
  return out;
}

export function summarize(rs: Result[]): string {
  const cats = new Map<string, { pass: number; total: number }>();
  for (const r of rs) {
    const c = cats.get(r.category) ?? { pass: 0, total: 0 };
    c.total++;
    if (r.pass) c.pass++;
    cats.set(r.category, c);
  }
  const pct = (a: number, b: number) => `${Math.round((100 * a) / b)}%`;
  const pass = rs.filter((r) => r.pass).length;
  return [
    ...[...cats].map(([k, v]) => `${k.padEnd(22)} ${String(v.pass).padStart(2)}/${String(v.total).padEnd(2)} ${pct(v.pass, v.total)}`),
    `${"TOTAL".padEnd(22)} ${String(pass).padStart(2)}/${String(rs.length).padEnd(2)} ${pct(pass, rs.length)}`,
  ].join("\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const ai = args.includes("--ai");
  const verbose = args.includes("--verbose");
  const only = args.find((a) => !a.startsWith("--"));
  const print = (rs: Result[]) => {
    for (const r of rs) {
      if (!verbose && r.pass) continue;
      console.log(`\n${r.pass ? "PASS" : "FAIL"} ${r.id}${r.why ? `: ${r.why}` : ""}`);
      r.asked.forEach((q, i) => console.log(`  > ${q}\n    ${r.replies[i]?.split("\n").join("\n    ")}`));
    }
  };
  const main = await runAll({ ai, only });
  const held = await runAll({ ai, only, cases: HELDOUT });
  const fresh = await runAll({ ai, only, cases: FRESH });
  print(main);
  print(held);
  print(fresh);
  const who = ai ? "AI chat" : "Built-in rules";
  console.log(`\n${who}, main set (${main.length} questions):\n${summarize(main)}`);
  if (held.length) console.log(`\n${who}, first held-out set (${held.length} wordings, later used to fix misses):\n${summarize(held)}`);
  if (fresh.length) console.log(`\n${who}, fresh held-out set (${fresh.length} wordings, never tuned on):\n${summarize(fresh)}`);
}
