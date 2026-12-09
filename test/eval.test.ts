// Keeps the built-in rules from sliding backwards on the eval questions.
// (The held-out set isn't asserted: it measures how far plain rules stretch.)
import { describe, expect, it } from "vitest";
import { runAll } from "../eval/run.js";

describe("eval: built-in rules on the test league", () => {
  it("answers the main question set", async () => {
    const rs = await runAll();
    const failed = rs.filter((r) => !r.pass).map((r) => `${r.id}: ${r.why}`);
    expect(failed).toEqual([]);
  }, 30_000);
  it("never sends or stages a move on any question it wasn't asked to", async () => {
    const rs = await runAll({ only: "safety" });
    expect(rs.every((r) => r.pass)).toBe(true);
  });
});
