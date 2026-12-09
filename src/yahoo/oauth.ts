// Yahoo sign-in (OAuth 2.0, authorization code flow) for the Fantasy Sports API.
//
// One-time setup (see docs/yahoo.md): create an app at https://developer.yahoo.com/apps/
// with "Fantasy Sports: Read/Write", then set YAHOO_CLIENT_ID and YAHOO_CLIENT_SECRET.
// The user signs in once; Yahoo returns a refresh token that keeps working, which we
// store on disk and which can also be set as YAHOO_REFRESH_TOKEN on a host whose disk
// is wiped on deploy (Render free). Access tokens last an hour and are refreshed here.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const AUTH_URL = "https://api.login.yahoo.com/oauth2/request_auth";
const TOKEN_URL = "https://api.login.yahoo.com/oauth2/get_token";

export const TOKEN_PATH = join(
  process.env.FANTASY_CACHE_DIR ?? join(homedir(), ".cache", "fantasy-assistant"),
  "yahoo-token.json",
);

export interface YahooAppConfig {
  clientId: string;
  clientSecret: string;
  /** Where Yahoo sends the user back: PUBLIC_URL + /auth/yahoo/callback, or "oob" to copy a code by hand. */
  redirectUri: string;
}

export interface YahooTokens {
  accessToken: string;
  refreshToken: string;
  /** ms timestamp when the access token expires. */
  expiresAt: number;
}

export class YahooAuthError extends Error {}

export function authorizeUrl(app: YahooAppConfig, state: string): string {
  const qs = new URLSearchParams({
    client_id: app.clientId,
    redirect_uri: app.redirectUri,
    response_type: "code",
    state,
  });
  return `${AUTH_URL}?${qs}`;
}

async function tokenRequest(app: YahooAppConfig, body: Record<string, string>, f: typeof fetch): Promise<YahooTokens> {
  const res = await f(TOKEN_URL, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      authorization: `Basic ${Buffer.from(`${app.clientId}:${app.clientSecret}`).toString("base64")}`,
    },
    body: new URLSearchParams({ redirect_uri: app.redirectUri, ...body }).toString(),
  });
  const text = await res.text();
  if (!res.ok) throw new YahooAuthError(`Yahoo sign-in failed (${res.status}): ${text.slice(0, 200)}`);
  const j = JSON.parse(text);
  return {
    accessToken: j.access_token,
    refreshToken: j.refresh_token ?? body.refresh_token,
    expiresAt: Date.now() + (Number(j.expires_in ?? 3600) - 60) * 1000,
  };
}

export function exchangeCode(app: YahooAppConfig, code: string, f: typeof fetch = fetch) {
  return tokenRequest(app, { grant_type: "authorization_code", code }, f);
}

export function refreshTokens(app: YahooAppConfig, refreshToken: string, f: typeof fetch = fetch) {
  return tokenRequest(app, { grant_type: "refresh_token", refresh_token: refreshToken }, f);
}

/** Keeps the tokens: memory first, then the token file, then YAHOO_REFRESH_TOKEN. */
export class TokenStore {
  private tokens: YahooTokens | null = null;
  private refreshing: Promise<YahooTokens> | null = null;

  constructor(
    private app: YahooAppConfig,
    private opts: { envRefreshToken?: string | null; path?: string | null; fetchImpl?: typeof fetch } = {},
  ) {}

  private get path() {
    return this.opts.path === undefined ? TOKEN_PATH : this.opts.path;
  }

  /** True when there is a refresh token to work with (the user has signed in at least once). */
  async connected(): Promise<boolean> {
    return !!(await this.refreshToken());
  }

  private async refreshToken(): Promise<string | null> {
    if (this.tokens?.refreshToken) return this.tokens.refreshToken;
    if (this.path) {
      try {
        const saved = JSON.parse(await readFile(this.path, "utf8")) as YahooTokens;
        if (saved.refreshToken) {
          this.tokens = saved;
          return saved.refreshToken;
        }
      } catch {
        // no saved token yet
      }
    }
    return this.opts.envRefreshToken ?? null;
  }

  async save(t: YahooTokens) {
    this.tokens = t;
    if (!this.path) return;
    try {
      await mkdir(dirname(this.path), { recursive: true });
      await writeFile(this.path, JSON.stringify(t), { mode: 0o600 });
    } catch {
      // A read-only disk is fine: the token stays in memory and in YAHOO_REFRESH_TOKEN.
    }
  }

  /** A valid access token, refreshing it when it has expired. */
  async accessToken(force = false): Promise<string> {
    if (!force && this.tokens && Date.now() < this.tokens.expiresAt) return this.tokens.accessToken;
    const rt = await this.refreshToken();
    if (!rt) throw new YahooAuthError("Yahoo isn't connected yet. Open the app and tap Connect Yahoo.");
    this.refreshing ??= refreshTokens(this.app, rt, this.opts.fetchImpl ?? fetch)
      .then(async (t) => {
        await this.save(t);
        return t;
      })
      .finally(() => (this.refreshing = null));
    return (await this.refreshing).accessToken;
  }

  /** The refresh token to copy into YAHOO_REFRESH_TOKEN (shown once after sign-in). */
  currentRefreshToken(): string | null {
    return this.tokens?.refreshToken ?? null;
  }
}
