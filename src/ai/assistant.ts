// Builds the optional AI chat. Returns null when no GEMINI_API_KEY is set,
// and the app then answers with rules only.
import { GeminiChat } from "./gemini.js";
import { makeTools, type LeagueState } from "./tools.js";

export function systemPrompt(s: LeagueState | null): string {
  const me = s?.myTeam;
  return [
    "You are a fantasy football assistant connected to the user's Sleeper league, chatting by text message.",
    me ? `The user's team is "${me.name}" (owner ${me.ownerName}).` : "",
    s ? `League: ${s.ctx.settings.name} (${s.ctx.settings.season}).` : "",
    "Use the tools for every fact about rosters, standings, matchups, free agents and trades. Never guess league data.",
    "Trade values are FantasyCalc market values (higher is better, about 0 to 11,000). They ignore schedule and very recent news; say so when it matters.",
    "For trade ideas call find_trades and present the best 2 or 3. For a proposed trade call evaluate_trade and give a clear verdict: accept, decline, or counter.",
    "Sleeper's public data does not show pending waiver claims; for questions about pending claims, say that, then show recent processed moves with get_transactions.",
    "If a question is unclear, ask a short clarifying question instead of guessing.",
    "You cannot make moves yourself. To make a move, tell the user to text, for example, \"pick up NAME drop NAME\" or \"offer NAME for NAME\"; the app will then ask them to confirm with a code.",
    "Keep replies short and plain for a phone: a few sentences or a short list, no markdown tables or headers.",
  ]
    .filter(Boolean)
    .join("\n");
}

export function createAi(opts: { apiKey: string | null; model?: string; state: () => LeagueState | null }) {
  if (!opts.apiKey) return null;
  return new GeminiChat({
    apiKey: opts.apiKey,
    model: opts.model,
    system: () => systemPrompt(opts.state()),
    tools: makeTools(() => {
      const s = opts.state();
      if (!s) throw new Error("League not loaded yet");
      return s;
    }),
  });
}
