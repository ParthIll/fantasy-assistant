/** An AI provider error with a short, user-safe message. `detail` holds the raw response for logs. */
export class AiError extends Error {
  constructor(
    message: string,
    public status: number,
    public detail = "",
  ) {
    super(message);
  }
}

/** Errors worth trying again or handing to the next model: rate limits and server trouble. */
export const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);

export const isRetryable = (e: unknown) => e instanceof AiError && RETRYABLE.has(e.status);

/** One line of the conversation: what the user said, or the final answer they saw. */
export interface Turn {
  role: "user" | "assistant";
  text: string;
}

/** Adds an exchange and keeps the last `max` lines, always starting on a user line. */
export function addTurns(history: Turn[], user: string, reply: string, max = 24): Turn[] {
  const out = [...history, { role: "user" as const, text: user }, { role: "assistant" as const, text: reply }];
  let cut = Math.max(0, out.length - max);
  while (cut < out.length && out[cut].role !== "user") cut++;
  return out.slice(cut);
}
