import { describe, expect, it } from "vitest";
import { loadPromptTemplate, systemPrompt } from "../src/ai/assistant.js";
import { AiError } from "../src/ai/errors.js";
import { FallbackChat } from "../src/ai/fallback.js";
import { GroqChat, stripThinking } from "../src/ai/groq.js";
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
const msg = (m: any) => ({ choices: [{ message: { role: "assistant", content: null, ...m } }] });

describe("GroqChat", () => {
  it("calls tools, answers, and keeps the conversation", async () => {
    const { fetchImpl, requests } = fake([
      msg({ tool_calls: [{ id: "c1", type: "function", function: { name: "find_trades", arguments: '{"want_positions":["WR"]}' } }] }),
      msg({ content: "<think>hmm</think>Two good WR trades." }),
      msg({ content: "Sure." }),
    ]);
    const chat = new GroqChat({ apiKey: "k", model: "qwen/qwen3.8-27b", system: () => "sys", tools, fetchImpl });
    expect(await chat.ask("find me a WR")).toBe("Two good WR trades.");
    const first = requests[0];
    expect(first.url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(first.headers.authorization).toBe("Bearer k");
    expect(first.body.model).toBe("qwen/qwen3.8-27b");
    expect(first.body.reasoning_format).toBe("hidden");
    expect(first.body.messages[0]).toEqual({ role: "system", content: "sys" });
    const toolMsg = requests[1].body.messages.at(-1);
    expect(toolMsg).toMatchObject({ role: "tool", tool_call_id: "c1", name: "find_trades" });
    expect(JSON.parse(toolMsg.content).count).toBeGreaterThan(0);

    await chat.ask("thanks");
    expect(requests[2].body.messages.map((m: any) => m.role)).toEqual(["system", "user", "assistant", "user"]);
  });

  it("doesn't send Qwen-only reasoning settings to Llama", async () => {
    const { fetchImpl, requests } = fake([msg({ content: "hi" })]);
    await new GroqChat({ apiKey: "k", model: "llama-3.3-70b-versatile", system: () => "", tools, fetchImpl }).ask("hi");
    expect(requests[0].body.reasoning_format).toBeUndefined();
  });

  it("retries once on a busy error, then gives up with a friendly message", async () => {
    const { fetchImpl, requests } = fake([503, 503]);
    const chat = new GroqChat({ apiKey: "k", model: "m", system: () => "", tools, fetchImpl, sleep: async () => {} });
    await expect(chat.ask("hi")).rejects.toThrow("Groq is busy right now");
    expect(requests).toHaveLength(2);
  });

  it("strips leftover thinking tags", () => {
    expect(stripThinking("<think>a\nb</think>\nAnswer")).toBe("Answer");
  });
});

describe("FallbackChat", () => {
  const ok = (name: string) => ({ name, ask: async () => `from ${name}`, reset() {} });
  const busy = (name: string) => ({ name, ask: async () => { throw new AiError("busy", 503); }, reset() {} });
  it("uses the first backend that answers", async () => {
    expect(await new FallbackChat([busy("qwen"), ok("llama"), ok("gemini")], () => {}).ask("x")).toBe("from llama");
  });
  it("throws the last error when every backend fails", async () => {
    await expect(new FallbackChat([busy("a"), busy("b")], () => {}).ask("x")).rejects.toThrow("busy");
  });
});

describe("system prompt file", () => {
  it("loads prompts/system.md, drops comments and fills placeholders", () => {
    const t = loadPromptTemplate();
    expect(t).not.toContain("<!--");
    expect(t).toContain("{{team}}");
    const filled = systemPrompt(t, { provider: {} as any, myTeam: { name: "The Hand", ownerName: "P1ll" } as any, ctx, myRosterId: 1 }, 12);
    expect(filled).toContain('"The Hand"');
    expect(filled).toContain("week 12");
    expect(filled).not.toMatch(/\{\{\w+\}\}/);
  });
});

describe("shared conversation", () => {
  it("a backup model sees what the main model said earlier", async () => {
    const { AiError } = await import("../src/ai/errors.js");
    const seen: any[] = [];
    let mainUp = true;
    const main = { name: "main", reset() {}, ask: async (t: string, h: any) => { if (!mainUp) throw new AiError("busy", 503); seen.push(["main", t, h]); return "Trade 1: Dak for Purdy"; } };
    const backup = { name: "backup", reset() {}, ask: async (t: string, h: any) => (seen.push(["backup", t, h]), "It's close") };
    const chat = new FallbackChat([main, backup], () => {});
    await chat.ask("find me trades");
    mainUp = false;
    expect(await chat.ask("is the first one good?")).toBe("It's close");
    expect(seen[1][2]).toEqual([
      { role: "user", text: "find me trades" },
      { role: "assistant", text: "Trade 1: Dak for Purdy" },
    ]);
  });
  it("keeps earlier turns even after a reply that used many tools", async () => {
    const { addTurns } = await import("../src/ai/errors.js");
    let h: any[] = [];
    for (let i = 0; i < 30; i++) h = addTurns(h, `q${i}`, `a${i}`);
    expect(h.length).toBe(24);
    expect(h[0]).toEqual({ role: "user", text: "q18" });
    expect(h.at(-1)).toEqual({ role: "assistant", text: "a29" });
  });
});
