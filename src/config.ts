// All settings come from environment variables (host secrets in production,
// a local .env file in development). Nothing secret is ever stored in code.

export interface YahooConfig {
  clientId: string;
  clientSecret: string;
  /** Saved after the first sign-in (the app shows it once). Optional: a token file works locally. */
  refreshToken: string | null;
  leagueId: string | null;
  leagueName: string | null;
  /** Submit confirmed moves to Yahoo. Off by default: confirmed moves are a dry run. */
  liveMoves: boolean;
}

export interface EspnConfig {
  leagueId: string;
  season: string;
  /** Cookies from a signed-in browser; only needed for private leagues. */
  espnS2: string | null;
  swid: string | null;
  /** Which team is yours, by name or id, when there's no SWID to tell. */
  team: string | null;
}

export interface AppConfig {
  port: number;
  publicUrl: string | null;
  sleeperUsername: string | null;
  sleeperLeagueId?: string;
  sleeperLeagueName?: string;
  yahoo: YahooConfig | null;
  espn: EspnConfig | null;
  /** sleeper, yahoo or espn: which league opens first. */
  defaultLeague: string | null;
  groqApiKey: string | null;
  groqModels: string[];
  geminiApiKey: string | null;
  geminiModel?: string;
  twilioAccountSid: string | null;
  twilioAuthToken: string | null;
  twilioPhoneNumber: string | null;
  ownerPhones: string[];
  appPassword: string | null;
  allowUnsignedSms: boolean;
}

const env = (k: string) => {
  const v = process.env[k]?.trim();
  return v ? v : null;
};

const on = (k: string) => /^(1|true|yes|on)$/i.test(env(k) ?? "");

/** Keep digits and a leading + so "+1 (555) 123-4567" matches "+15551234567". */
export const normPhone = (p: string) => p.replace(/[^\d+]/g, "");

/** NFL season for a date: January and February belong to the season that started the September before. */
export function nflSeason(d = new Date()): string {
  return String(d.getMonth() < 2 ? d.getFullYear() - 1 : d.getFullYear());
}

export function loadConfig(): AppConfig {
  const username = env("SLEEPER_USERNAME");
  const yahooId = env("YAHOO_CLIENT_ID");
  const yahooSecret = env("YAHOO_CLIENT_SECRET");
  const espnLeague = env("ESPN_LEAGUE_ID");
  if (!username && !(yahooId && yahooSecret) && !espnLeague)
    throw new Error("Set up at least one league: SLEEPER_USERNAME, YAHOO_CLIENT_ID + YAHOO_CLIENT_SECRET, or ESPN_LEAGUE_ID (see .env.example).");
  if (!!yahooId !== !!yahooSecret) throw new Error("Yahoo needs both YAHOO_CLIENT_ID and YAHOO_CLIENT_SECRET.");
  return {
    port: Number(env("PORT") ?? 8080),
    publicUrl: env("PUBLIC_URL")?.replace(/\/+$/, "") ?? null,
    sleeperUsername: username,
    sleeperLeagueId: env("SLEEPER_LEAGUE_ID") ?? undefined,
    sleeperLeagueName: env("SLEEPER_LEAGUE_NAME") ?? undefined,
    yahoo:
      yahooId && yahooSecret
        ? {
            clientId: yahooId,
            clientSecret: yahooSecret,
            refreshToken: env("YAHOO_REFRESH_TOKEN"),
            leagueId: env("YAHOO_LEAGUE_ID"),
            leagueName: env("YAHOO_LEAGUE_NAME"),
            liveMoves: on("YAHOO_LIVE_MOVES"),
          }
        : null,
    espn: espnLeague
      ? {
          leagueId: espnLeague,
          season: env("ESPN_SEASON") ?? nflSeason(),
          espnS2: env("ESPN_S2"),
          swid: env("ESPN_SWID"),
          team: env("ESPN_TEAM"),
        }
      : null,
    defaultLeague: env("DEFAULT_LEAGUE")?.toLowerCase() ?? null,
    groqApiKey: env("GROQ_API_KEY"),
    groqModels: (env("GROQ_MODELS") ?? "").split(",").map((m) => m.trim()).filter(Boolean),
    geminiApiKey: env("GEMINI_API_KEY"),
    geminiModel: env("GEMINI_MODEL") ?? undefined,
    twilioAccountSid: env("TWILIO_ACCOUNT_SID"),
    twilioAuthToken: env("TWILIO_AUTH_TOKEN"),
    twilioPhoneNumber: env("TWILIO_PHONE_NUMBER"),
    ownerPhones: (env("OWNER_PHONE") ?? "").split(",").map(normPhone).filter(Boolean),
    appPassword: env("APP_PASSWORD"),
    allowUnsignedSms: on("ALLOW_UNSIGNED_SMS"),
  };
}
