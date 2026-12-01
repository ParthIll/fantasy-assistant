// AI chat on Groq's OpenAI-compatible API, which serves open models (Qwen, Llama)
// fast with a free tier. Tools are plain function calls; the model decides which to use.
// Docs: https://console.groq.com/docs/tool-use/overview
import { AiError, RETRYABLE } from "./errors.js";
import type { ToolDef } from "./tools.js";

const API = "https://api.groq.com/openai/v1/chat/completions";

/** Best first. Qwen is stronger at tool use and reasoning; Llama is the backup. */
export const DEFAULT_GROQ_MODELS = ["qwen/qwen3.8-27b", "llama-3.3-70b-versatile"];

type Msg =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; name: string; content: string };
interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export class GroqError extends AiError {}

export interface GroqOptions {
  apiKey: string;
  model: string;
  system: () => string;
  tools: ToolDef[];
  fetchImpl?: typeof fetch;
  maxSteps?: number;
  maxHistory?: number;
  retryDelaysMs?: number[];
  sleep?: (ms: number) => Promise<void>;
}

export class GroqChat {
  private history: Msg[] = [];
  private byName: Map<string, ToolDef>;

  constructor(private opts: GroqOptions) {
    this.byName = new Map(opts.tools.map((t) => [t.name, t]));
  }

  get name() {
    return `Groq ${this.opts.model}`;
  }

  reset() {
    this.history = [];
  }

  remember(user: string, reply: string) {
    this.keep([{ role: "user", content: user }, { role: "assistant", content: reply }]);
  }

  async ask(text: string): Promise<string> {
    const turn: Msg[] = [{ role: "user", content: text }];
    const maxSteps = this.opts.maxSteps ?? 8;
    for (let step = 0; step < maxSteps; step++) {
      const res = await this.call([{ role: "system", content: this.opts.system() }, ...this.history, ...turn]);
      const msg = res.choices?.[0]?.message;
      if (!msg) throw new GroqError("the AI sent an empty reply", 502, JSON.stringify(res).slice(0, 300));
      const calls: ToolCall[] = msg.tool_calls ?? [];
      turn.push({ role: "assistant", content: msg.content ?? null, ...(calls.length ? { tool_calls: calls } : {}) });
      if (!calls.length) {
        this.keep(turn);
        return stripThinking(msg.content ?? "");
      }
      for (const c of calls) {
        const tool = this.byName.get(c.function.name);
        let result: string;
        try {
          const args = c.function.arguments ? JSON.parse(c.function.arguments) : {};
          result = tool ? await tool.run(args ?? {}) : `Unknown tool ${c.function.name}`;
        } catch (e) {
          result = `Tool error: ${e instanceof Error ? e.message : String(e)}`;
        }
        turn.push({ role: "tool", tool_call_id: c.id, name: c.function.name, content: result });
      }
    }
    this.keep(turn);
    return "That took too many steps. Try asking a narrower question.";
  }

  private keep(turn: Msg[]) {
    this.history.push(...turn);
    const max = this.opts.maxHistory ?? 40;
    if (this.history.length > max) {
      // Cut at a user message so tool calls stay paired with their results.
      let cut = this.history.length - max;
      while (cut < this.history.length && this.history[cut].role !== "user") cut++;
      this.history = this.history.slice(cut);
    }
  }

  private async call(messages: Msg[]): Promise<any> {
    const delays = this.opts.retryDelaysMs ?? [700];
    const sleep = this.opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
    for (let a = 0; ; a++) {
      try {
        return await this.callOnce(messages);
      } catch (e) {
        if (!(e instanceof GroqError) || !RETRYABLE.has(e.status) || a >= delays.length) throw e;
        await sleep(delays[a]);
      }
    }
  }

  private async callOnce(messages: Msg[]): Promise<any> {
    const isQwen = /qwen/i.test(this.opts.model);
    const body = {
      model: this.opts.model,
      messages,
      tools: this.opts.tools.map((t) => ({
        type: "function",
        function: { name: t.name, description: t.description, parameters: t.parameters },
      })),
      tool_choice: "auto",
      temperature: 0.3,
      max_completion_tokens: 2048,
      // Qwen thinks before answering; keep that out of the reply text.
      ...(isQwen ? { reasoning_format: "hidden", reasoning_effort: "medium" } : {}),
    };
    const f = this.opts.fetchImpl ?? fetch;
    const res = await f(API, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.opts.apiKey}` },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      if (res.status === 429) throw new GroqError("the free Groq limit is used up for now", 429, detail);
      if (res.status >= 500) throw new GroqError("Groq is busy right now", res.status, detail);
      throw new GroqError(`Groq returned an error (${res.status})`, res.status, detail);
    }
    return res.json();
  }
}

/** Drops any <think>...</think> block a model leaves in its answer. */
export function stripThinking(s: string): string {
  return s.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}
