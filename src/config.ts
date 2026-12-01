// All settings come from environment variables (host secrets in production,
// a local .env file in development). Nothing secret is ever stored in code.

export interface AppConfig {
  port: number;
  publicUrl: string | null;
  sleeperUsername: string;
  sleeperLeagueId?: string;
  sleeperLeagueName?: string;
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

/** Keep digits and a leading + so "+1 (555) 123-4567" matches "+15551234567". */
export const normPhone = (p: string) => p.replace(/[^\d+]/g, "");

export function loadConfig(): AppConfig {
  const username = env("SLEEPER_USERNAME");
  if (!username) throw new Error("Set SLEEPER_USERNAME (your Sleeper username).");
  return {
    port: Number(env("PORT") ?? 8080),
    publicUrl: env("PUBLIC_URL")?.replace(/\/+$/, "") ?? null,
    sleeperUsername: username,
    sleeperLeagueId: env("SLEEPER_LEAGUE_ID") ?? undefined,
    sleeperLeagueName: env("SLEEPER_LEAGUE_NAME") ?? undefined,
    groqApiKey: env("GROQ_API_KEY"),
    groqModels: (env("GROQ_MODELS") ?? "").split(",").map((m) => m.trim()).filter(Boolean),
    geminiApiKey: env("GEMINI_API_KEY"),
    geminiModel: env("GEMINI_MODEL") ?? undefined,
    twilioAccountSid: env("TWILIO_ACCOUNT_SID"),
    twilioAuthToken: env("TWILIO_AUTH_TOKEN"),
    twilioPhoneNumber: env("TWILIO_PHONE_NUMBER"),
    ownerPhones: (env("OWNER_PHONE") ?? "").split(",").map(normPhone).filter(Boolean),
    appPassword: env("APP_PASSWORD"),
    allowUnsignedSms: env("ALLOW_UNSIGNED_SMS") === "1",
  };
}
