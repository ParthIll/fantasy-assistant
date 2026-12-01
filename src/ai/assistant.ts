// Builds the AI chat from whichever keys are set:
//   Groq (Qwen, then Llama)  ->  Gemini  ->  built-in rules (in the engine).
// With no keys at all it returns null and the app answers with rules only.
import { readFileSync } from "node:fs";
import type { Engine } from "../texting/engine.js";
import { FallbackChat, type ChatBackend } from "./fallback.js";
import { GeminiChat } from "./gemini.js";
import { DEFAULT_GROQ_MODELS, GroqChat } from "./groq.js";
import { makeTools, type LeagueState, type ToolDef } from "./tools.js";

const PROMPT_PATH = new URL("../../prompts/system.md", import.meta.url);

/** Reads prompts/system.md once. Comments are dropped; a missing file falls back to a short built-in prompt. */
export function loadPromptTemplate(path: URL | string = PROMPT_PATH): string {
  try {
    return readFileSync(path, "utf8").replace(/<!--[\s\S]*?-->/g, "").trim();
  } catch {
    return [
      "You are a fantasy football assistant for the user's Sleeper league {{league}}. Their team is {{team}}.",
      "Use the tools for every league fact and never guess. Keep replies short and plain for a phone.",
    ].join("\n");
  }
}

export function systemPrompt(template: string, s: LeagueState | null, week: number | null = null): string {
  const vals: Record<string, string> = {
    league: s?.ctx.settings.name ?? "(not loaded yet)",
    season: s?.ctx.settings.season ?? "",
    week: week ? String(week) : "unknown",
    team: s?.myTeam?.name ?? "(unknown)",
    owner: s?.myTeam?.ownerName ?? "(unknown)",
    date: new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" }),
  };
  return template.replace(/\{\{(\w+)\}\}/g, (m, k) => vals[k] ?? m);
}

/** Tools that act through the engine: moves (staged for the owner's Confirm) and the owner's move history. */
export function engineTools(engine: Engine): ToolDef[] {
  return [
    {
      name: "propose_add_drop",
      description:
        "Line up a waiver/free-agent pickup for the user to confirm, optionally dropping their own players. Only when the user asks for this move. The user must tap Confirm in the app, then finish in Sleeper.",
      parameters: {
        type: "object",
        properties: {
          add: { type: "array", items: { type: "string" }, description: "Player names to pick up." },
          drop: { type: "array", items: { type: "string" }, description: "The user's player names to drop." },
        },
        required: ["add"],
      },
      run: ({ add, drop }) => engine.proposeAddDrop(add ?? [], drop ?? []),
    },
    {
      name: "propose_trade",
      description:
        "Line up a trade offer for the user to confirm. Only when the user asks to send this trade. The owner of the players received is found automatically. The user must tap Confirm, then send it in Sleeper.",
      parameters: {
        type: "object",
        properties: {
          give: { type: "array", items: { type: "string" }, description: "The user's players to send." },
          get: { type: "array", items: { type: "string" }, description: "Players to receive." },
          partner: { type: "string", description: "Other team's name or owner (optional)." },
        },
        required: ["give", "get"],
      },
      run: ({ give, get, partner }) => engine.proposeTrade(give ?? [], get ?? [], partner ?? null),
    },
    {
      name: "get_my_moves",
      description:
        "The user's moves: anything waiting for their Confirm in this app, moves confirmed here, and their recent processed Sleeper moves. Use for 'my pending pickups/claims/waivers' questions.",
      parameters: { type: "object", properties: {} },
      run: () => engine.myMoves(),
    },
  ];
}

export interface AiKeys {
  groqApiKey: string | null;
  groqModels?: string[];
  geminiApiKey: string | null;
  geminiModel?: string;
}

export function createAi(keys: AiKeys, league: { current(): LeagueState }, engine: Engine): FallbackChat | null {
  const state = () => {
    try {
      return league.current();
    } catch {
      return null;
    }
  };
  let week: number | null = null;
  const template = loadPromptTemplate();
  const system = () => {
    const s = state();
    if (s && week === null) s.provider.getLeague().then((l) => (week = l.currentWeek), () => {});
    return systemPrompt(template, s, week);
  };
  const tools = [
    ...makeTools(() => {
      const s = state();
      if (!s) throw new Error("League not loaded yet");
      return s;
    }),
    ...engineTools(engine),
  ];
  const backends: ChatBackend[] = [];
  if (keys.groqApiKey)
    for (const model of keys.groqModels?.length ? keys.groqModels : DEFAULT_GROQ_MODELS)
      backends.push(new GroqChat({ apiKey: keys.groqApiKey, model, system, tools }));
  if (keys.geminiApiKey) backends.push(new GeminiChat({ apiKey: keys.geminiApiKey, model: keys.geminiModel, system, tools }));
  return backends.length ? new FallbackChat(backends) : null;
}
