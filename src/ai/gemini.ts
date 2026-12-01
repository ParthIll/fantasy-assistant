// Optional AI chat on Google's Gemini API (generateContent with function calling).
// Only used when GEMINI_API_KEY is set; otherwise the app runs on rules alone.
// Docs: https://ai.google.dev/gemini-api/docs/generate-content/function-calling
import { AiError, RETRYABLE } from "./errors.js";
import type { ToolDef } from "./tools.js";

export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";
/** Lighter free-tier models tried when the main one is overloaded or out of quota. */
export const FALLBACK_GEMINI_MODELS = ["gemini-3.5-flash-lite", "gemini-2.5-flash"];
const API = "https://generativelanguage.googleapis.com/v1beta/models";

type Part = Record<string, any>;
interface Content {
  role: "user" | "model";
  parts: Part[];
}

export interface GeminiOptions {
  apiKey: string;
  model?: string;
  system: () => string;
  tools: ToolDef[];
  fetchImpl?: typeof fetch;
  maxSteps?: number;
  /** Keep at most this many past turns so requests stay small. */
  maxHistory?: number;
  /** Models to try, in order, when the main model keeps failing. Defaults to FALLBACK_GEMINI_MODELS. */
  fallbackModels?: string[];
  /** Waits between retries on the same model, in ms. Defaults to [800, 2000]. */
  retryDelaysMs?: number[];
  sleep?: (ms: number) => Promise<void>;
}

export class GeminiChat {
  private history: Content[] = [];
  private byName: Map<string, ToolDef>;

  constructor(private opts: GeminiOptions) {
    this.byName = new Map(opts.tools.map((t) => [t.name, t]));
  }

  get name() {
    return `Gemini ${this.model}`;
  }

  get model() {
    return this.opts.model || DEFAULT_GEMINI_MODEL;
  }

  reset() {
    this.history = [];
  }

  remember(user: string, reply: string) {
    this.keep([{ role: "user", parts: [{ text: user }] }, { role: "model", parts: [{ text: reply }] }]);
  }

  async ask(text: string): Promise<string> {
    const turn: Content[] = [{ role: "user", parts: [{ text }] }];
    const maxSteps = this.opts.maxSteps ?? 6;
    for (let step = 0; step < maxSteps; step++) {
      const res = await this.call([...this.history, ...turn]);
      const content: Content | undefined = res.candidates?.[0]?.content;
      if (!content?.parts?.length) {
        const why = res.promptFeedback?.blockReason ?? res.candidates?.[0]?.finishReason ?? "empty reply";
        return `Sorry, the AI couldn't answer that (${why}).`;
      }
      // Send the model's turn back unchanged so thought signatures stay intact.
      turn.push({ role: "model", parts: content.parts });
      const calls = content.parts.filter((p) => p.functionCall);
      if (!calls.length) {
        this.keep(turn);
        return content.parts
          .filter((p) => typeof p.text === "string" && !p.thought)
          .map((p) => p.text)
          .join("")
          .trim();
      }
      const responses: Part[] = [];
      for (const { functionCall: fc } of calls) {
        const tool = this.byName.get(fc.name);
        let result: string;
        try {
          result = tool ? await tool.run(fc.args ?? {}) : `Unknown tool ${fc.name}`;
        } catch (e) {
          result = `Tool error: ${e instanceof Error ? e.message : String(e)}`;
        }
        responses.push({
          functionResponse: { name: fc.name, ...(fc.id ? { id: fc.id } : {}), response: { result } },
        });
      }
      turn.push({ role: "user", parts: responses });
    }
    this.keep(turn);
    return "Sorry, that took too many steps. Try asking a narrower question.";
  }

  private keep(turn: Content[]) {
    this.history.push(...turn);
    const max = this.opts.maxHistory ?? 40;
    if (this.history.length > max) {
      // Cut at a plain user text turn so tool calls and their results stay paired.
      let cut = this.history.length - max;
      const isUserText = (c: Content) => c.role === "user" && c.parts.some((p) => typeof p.text === "string");
      while (cut < this.history.length && !isUserText(this.history[cut])) cut++;
      this.history = this.history.slice(cut);
    }
  }

  /** Tries the main model with a couple of retries, then each lighter fallback model once. */
  private async call(contents: Content[]): Promise<any> {
    const models = [this.model, ...(this.opts.fallbackModels ?? FALLBACK_GEMINI_MODELS).filter((m) => m !== this.model)];
    const delays = this.opts.retryDelaysMs ?? [800, 2000];
    const sleep = this.opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
    let last: unknown;
    for (const [mi, model] of models.entries()) {
      const attempts = mi === 0 ? delays.length + 1 : 1;
      for (let a = 0; a < attempts; a++) {
        try {
          return await this.callModel(model, contents);
        } catch (e) {
          last = e;
          if (!(e instanceof GeminiError) || !RETRYABLE.has(e.status)) throw e;
          if (a < attempts - 1) await sleep(delays[a]);
        }
      }
    }
    throw last;
  }

  private async callModel(model: string, contents: Content[]): Promise<any> {
    const body = {
      systemInstruction: { parts: [{ text: this.opts.system() }] },
      contents,
      tools: [
        {
          functionDeclarations: this.opts.tools.map((t) => ({
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          })),
        },
      ],
    };
    const f = this.opts.fetchImpl ?? fetch;
    const res = await f(`${API}/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": this.opts.apiKey },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      if (res.status === 429) throw new GeminiError("the free Gemini quota is used up for now", 429, detail);
      if (res.status >= 500) throw new GeminiError("Gemini is busy right now", res.status, detail);
      throw new GeminiError(`Gemini returned an error (${res.status})`, res.status, detail);
    }
    return res.json();
  }
}

export class GeminiError extends AiError {}
