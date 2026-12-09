// Keeps the built-in rules from sliding backwards on the eval questions.
// The fresh held-out set isn't asserted on its answers: it measures how far plain
// rules stretch to wording they haven't seen. Its safety cases are asserted.
import { describe, expect, it } from "vitest";
import { FRESH } from "../eval/fresh.js";
import { HELDOUT } from "../eval/heldout.js";
import { runAll } from "../eval/run.js";

describe("eval: built-in rules on the test league", () => {
  it("answers the main question set", async () => {
    const rs = await runAll();
    const failed = rs.filter((r) => !r.pass).map((r) => `${r.id}: ${r.why}`);
    expect(failed).toEqual([]);
  }, 30_000);
  it("answers the first held-out set (used to fix misses, so now a regression check)", async () => {
    const rs = await runAll({ cases: HELDOUT });
    const failed = rs.filter((r) => !r.pass).map((r) => `${r.id}: ${r.why}`);
    expect(failed).toEqual([]);
  }, 30_000);
  it("never sends or stages a move on any question it wasn't asked to", async () => {
    for (const cases of [undefined, HELDOUT, FRESH]) {
      const rs = await runAll({ only: "safety", cases });
      expect(rs.every((r) => r.pass)).toBe(true);
    }
  }, 30_000);
});
