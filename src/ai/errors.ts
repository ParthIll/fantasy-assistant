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
