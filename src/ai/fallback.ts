// Tries each AI backend in order. A busy or rate-limited model hands the
// question to the next one; the last resort (rules) lives in the engine.
import { AiError, isRetryable } from "./errors.js";

export interface ChatBackend {
  name: string;
  ask(text: string): Promise<string>;
  reset(): void;
  remember?(user: string, reply: string): void;
}

export class FallbackChat implements ChatBackend {
  constructor(
    private backends: ChatBackend[],
    private log: (m: string) => void = (m) => console.error(m),
  ) {
    if (!backends.length) throw new Error("FallbackChat needs at least one backend");
  }

  get name() {
    return this.backends.map((b) => b.name).join(" > ");
  }

  reset() {
    for (const b of this.backends) b.reset();
  }

  remember(user: string, reply: string) {
    for (const b of this.backends) b.remember?.(user, reply);
  }

  async ask(text: string): Promise<string> {
    let last: unknown;
    for (const b of this.backends) {
      try {
        return await b.ask(text);
      } catch (e) {
        last = e;
        const why = e instanceof AiError ? `${e.status} ${e.detail.slice(0, 160)}` : String(e);
        this.log(`AI ${b.name} failed: ${why}`);
        // A bad request (our bug) or a wrong key won't get better on another model of the same
        // provider, but another provider may still work, so keep going either way.
        if (!isRetryable(e) && !(e instanceof AiError)) throw e;
      }
    }
    throw last;
  }
}
