import { describe, expect, it } from "vitest";
import { GeminiChat } from "../src/ai/gemini.js";
import { makeTools } from "../src/ai/tools.js";
import { fixtureLeague } from "./fixtureLeague.js";

const ctx = fixtureLeague();
const tools = makeTools(() => ({ provider: {} as any, myTeam: null, ctx, myRosterId: 1 }));

function fake(script: any[]) {
  const requests: any[] = [];
  const fetchImpl = (async (url: string, init: any) => {
    requests.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    const next = script.shift();
    if (typeof next === "number") return new Response("{}", { status: next });
    return new Response(JSON.stringify(next), { status: 200 });
  }) as typeof fetch;
  return { fetchImpl, requests };
}
const reply = (parts: any[]) => ({ candidates: [{ content: { role: "model", parts } }] });

describe("trade tools", () => {
  const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
  it("find_trades flags unknown names", async () => {
    const out = JSON.parse(await byName.find_trades.run({ targets: ["Nobody McFake"], want_positions: ["WR"] }));
    expect(out.unrecognized_players).toEqual(["Nobody McFake"]);
    expect(out.count).toBeGreaterThan(0);
  });
  it("evaluate_trade resolves names on each roster", async () => {
    const out = JSON.parse(
      await byName.evaluate_trade.run({ partner: "Owner2", give: [ctx.teams[0].players[0].name], get: [ctx.teams[1].players[0].name] }),
    );
    expect(out.partner).toBe("Owner2");
  });
});

describe("GeminiChat", () => {
  it("runs a tool, returns the answer, and keeps history with signatures", async () => {
    const { fetchImpl, requests } = fake([
      reply([{ functionCall: { id: "c1", name: "find_trades", args: { want_positions: ["WR"] } }, thoughtSignature: "sig1" }]),
      reply([{ text: "Two WR trades look good." }]),
      reply([{ text: "Sure." }]),
    ]);
    const chat = new GeminiChat({ apiKey: "k", system: () => "sys", tools, fetchImpl });
    expect(await chat.ask("find me a WR")).toBe("Two WR trades look good.");

    const first = requests[0];
    expect(first.url).toContain("/models/gemini-3.8-flash:generateContent");
    expect(first.headers["x-goog-api-key"]).toBe("k");
    expect(first.body.systemInstruction.parts[0].text).toBe("sys");
    expect(first.body.tools[0].functionDeclarations.map((d: any) => d.name)).toContain("evaluate_trade");

    const second = requests[1].body.contents;
    expect(second[1].parts[0].thoughtSignature).toBe("sig1");
    const fr = second[2].parts[0].functionResponse;
    expect(fr).toMatchObject({ name: "find_trades", id: "c1" });
    expect(JSON.parse(fr.response.result).count).toBeGreaterThan(0);

    await chat.ask("thanks");
    const third = requests[2].body.contents;
    expect(third.map((c: any) => c.role)).toEqual(["user", "model", "user"]);
    expect(third[1].parts[0].text).toBe("Two WR trades look good.");
  });

  it("explains a used-up free quota", async () => {
    const { fetchImpl } = fake([429, 429, 429, 429, 429]);
    const chat = new GeminiChat({ apiKey: "k", system: () => "", tools, fetchImpl, sleep: async () => {} });
    await expect(chat.ask("hi")).rejects.toThrow(/quota/);
  });
});

describe("GeminiChat when Gemini is busy", () => {
  it("retries, then falls back to a lighter model", async () => {
    const { fetchImpl, requests } = fake([503, 503, 503, reply([{ text: "From the lite model." }])]);
    const chat = new GeminiChat({ apiKey: "k", system: () => "", tools, fetchImpl, sleep: async () => {} });
    expect(await chat.ask("hi")).toBe("From the lite model.");
    expect(requests.map((r) => r.url.split("/models/")[1])).toEqual([
      "gemini-3.8-flash:generateContent",
      "gemini-3.8-flash:generateContent",
      "gemini-3.8-flash:generateContent",
      "gemini-3.5-flash-lite:generateContent",
    ]);
  });
  it("doesn't retry a bad request", async () => {
    const { fetchImpl, requests } = fake([400]);
    const chat = new GeminiChat({ apiKey: "k", system: () => "", tools, fetchImpl, sleep: async () => {} });
    await expect(chat.ask("hi")).rejects.toThrow(/error \(400\)/);
    expect(requests).toHaveLength(1);
  });
});
