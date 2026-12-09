// Thin client for the Yahoo Fantasy Sports API v2.
// Reads use ?format=json; writes (transactions, lineup) send XML, which is the only
// body format Yahoo accepts for them.
// Docs: https://developer.yahoo.com/fantasysports/guide/
import type { TokenStore } from "./oauth.js";

export const YAHOO_API = "https://fantasysports.yahooapis.com/fantasy/v2";

export class YahooApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public detail = "",
  ) {
    super(message);
  }
}

/** Anything that can answer Yahoo API calls: the real client, or a fake in tests. */
export interface YahooTransport {
  get(path: string): Promise<any>;
  send(method: "POST" | "PUT", path: string, xml: string): Promise<string>;
}

/** Pulls Yahoo's error text out of a JSON or XML error body. */
function errorText(body: string): string {
  try {
    const j = JSON.parse(body);
    return j?.error?.description ?? j?.error?.["xml:lang"] ?? body;
  } catch {
    return body.match(/<description>([\s\S]*?)<\/description>/)?.[1] ?? body;
  }
}

export class YahooClient implements YahooTransport {
  constructor(
    private tokens: TokenStore,
    private fetchImpl: typeof fetch = fetch,
  ) {}

  private async call(method: string, path: string, body?: string, retried = false): Promise<Response> {
    const token = await this.tokens.accessToken(retried);
    const url = `${YAHOO_API}/${path.replace(/^\//, "")}`;
    const res = await this.fetchImpl(method === "GET" ? `${url}${url.includes("?") ? "&" : "?"}format=json` : url, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: method === "GET" ? "application/json" : "application/xml",
        ...(body ? { "content-type": "application/xml" } : {}),
      },
      body,
    });
    // Expired or revoked access token: refresh once and try again.
    if (res.status === 401 && !retried) return this.call(method, path, body, true);
    return res;
  }

  async get(path: string): Promise<any> {
    const res = await this.call("GET", path);
    const text = await res.text();
    if (!res.ok) throw new YahooApiError(`Yahoo said: ${errorText(text).slice(0, 200)}`, res.status, text.slice(0, 500));
    return JSON.parse(text).fantasy_content;
  }

  async send(method: "POST" | "PUT", path: string, xml: string): Promise<string> {
    const res = await this.call(method, path, xml);
    const text = await res.text();
    if (!res.ok) throw new YahooApiError(`Yahoo said: ${errorText(text).slice(0, 300)}`, res.status, text.slice(0, 500));
    return text;
  }
}
