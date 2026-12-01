// HTTP server: Twilio SMS webhook (POST /sms), the web chat app (GET /), and a health check.
//
// Security:
//  * /sms only accepts requests signed by Twilio (X-Twilio-Signature) and only
//    answers texts from OWNER_PHONE. Everyone else gets no reply.
//  * The web app needs APP_PASSWORD. Without it the web app is turned off.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { createAi } from "../ai/assistant.js";
import { loadConfig, normPhone, type AppConfig } from "../config.js";
import { Engine } from "../texting/engine.js";
import { MyLeague } from "../texting/league.js";
import { clipForSms, sendSms, twiml, validTwilioSignature } from "./twilio.js";
import { ICON_SVG, MANIFEST, WEB_APP_HTML } from "./webapp.js";

// Twilio waits 15 seconds for a webhook reply. Slower answers (AI) are sent separately.
const SMS_INLINE_BUDGET_MS = 11_000;

async function readBody(req: IncomingMessage, limit = 64 * 1024): Promise<string> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new Error("body too large");
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function send(res: ServerResponse, status: number, type: string, body: string) {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  res.end(body);
}

const sameSecret = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

const pendingJson = (e: Engine) =>
  e.pending ? { code: e.pending.code, kind: e.pending.kind, summary: e.pending.summary, expiresAt: e.pending.expires } : null;

export function createApp(cfg: AppConfig, engine: Engine, log: (m: string) => void = console.log) {
  async function handleSms(req: IncomingMessage, res: ServerResponse) {
    const params = Object.fromEntries(new URLSearchParams(await readBody(req)));
    if (cfg.twilioAuthToken && cfg.publicUrl) {
      const url = cfg.publicUrl + (req.url ?? "/sms");
      if (!validTwilioSignature(cfg.twilioAuthToken, url, params, req.headers["x-twilio-signature"] as string | undefined)) {
        log("sms: rejected, bad Twilio signature");
        return send(res, 403, "text/plain", "forbidden");
      }
    } else if (!cfg.allowUnsignedSms) {
      log("sms: rejected, TWILIO_AUTH_TOKEN or PUBLIC_URL not set");
      return send(res, 503, "text/plain", "sms not configured");
    }
    const from = normPhone(params.From ?? "");
    if (!cfg.ownerPhones.includes(from)) {
      log("sms: ignored a text from a number that isn't OWNER_PHONE");
      return send(res, 200, "text/xml", twiml(null));
    }

    const work = engine.handle(params.Body ?? "");
    const timer = new Promise<null>((r) => setTimeout(() => r(null), SMS_INLINE_BUDGET_MS).unref());
    const reply = await Promise.race([work, timer]);
    if (reply !== null) return send(res, 200, "text/xml", twiml(clipForSms(reply)));

    // Too slow for the webhook: answer now with nothing, then text the reply when it's ready.
    send(res, 200, "text/xml", twiml(null));
    const { twilioAccountSid: sid, twilioAuthToken: token, twilioPhoneNumber: fromNum } = cfg;
    const late = await work;
    if (sid && token && fromNum) {
      await sendSms({ accountSid: sid, authToken: token, from: fromNum }, params.From, clipForSms(late)).catch((e) =>
        log(`sms: late reply failed: ${e instanceof Error ? e.message : e}`),
      );
    } else {
      log("sms: reply was too slow and TWILIO_ACCOUNT_SID / TWILIO_PHONE_NUMBER aren't set, so it was dropped");
    }
  }

  function authed(req: IncomingMessage): boolean {
    const h = req.headers.authorization ?? "";
    return !!cfg.appPassword && h.startsWith("Bearer ") && sameSecret(h.slice(7), cfg.appPassword);
  }

  async function handleChat(req: IncomingMessage, res: ServerResponse) {
    if (!cfg.appPassword) return send(res, 404, "application/json", JSON.stringify({ error: "Web app is off. Set APP_PASSWORD." }));
    if (!authed(req)) return send(res, 401, "application/json", JSON.stringify({ error: "Wrong password." }));
    let text = "";
    try {
      text = String(JSON.parse(await readBody(req)).text ?? "").slice(0, 1000);
    } catch {
      return send(res, 400, "application/json", JSON.stringify({ error: "Bad request." }));
    }
    const reply = await engine.handle(text);
    send(res, 200, "application/json", JSON.stringify({ reply, source: engine.aiEnabled ? engine.lastSource : "rules", ai: engine.aiEnabled, pending: pendingJson(engine) }));
  }

  async function handleStatus(req: IncomingMessage, res: ServerResponse) {
    if (!authed(req)) return send(res, 401, "application/json", JSON.stringify({ error: "Wrong password." }));
    const who = await engine.whoami().catch(() => null);
    send(
      res,
      200,
      "application/json",
      JSON.stringify({ ai: engine.aiEnabled, league: who?.league ?? null, team: who?.team ?? null, pending: pendingJson(engine), confirmed: engine.confirmed.slice(-20) }),
    );
  }

  return createServer(async (req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    try {
      if (req.method === "POST" && path === "/sms") return await handleSms(req, res);
      if (req.method === "POST" && path === "/api/chat") return await handleChat(req, res);
      if (req.method === "GET" && path === "/api/status") return await handleStatus(req, res);
      if (req.method === "GET" && path === "/manifest.webmanifest") return send(res, 200, "application/manifest+json", MANIFEST);
      if (req.method === "GET" && path === "/icon.svg") return send(res, 200, "image/svg+xml", ICON_SVG);
      if (req.method === "GET" && path === "/health") return send(res, 200, "text/plain", "ok");
      if (req.method === "GET" && path === "/health/data")
        return send(res, 200, "application/json", JSON.stringify(await engine.dataStatus()));
      if (req.method === "GET" && path === "/") return send(res, 200, "text/html; charset=utf-8", WEB_APP_HTML);
      send(res, 404, "text/plain", "not found");
    } catch (e) {
      log(`error on ${path}: ${e instanceof Error ? e.message : e}`);
      if (!res.headersSent) send(res, 500, "text/plain", "error");
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cfg = loadConfig();
  const league = new MyLeague({ username: cfg.sleeperUsername, leagueId: cfg.sleeperLeagueId, leagueName: cfg.sleeperLeagueName });
  const engine = new Engine({ league: () => league.get(), refresh: () => league.get(true) });
  const ai = createAi(cfg, league, engine);
  engine.setAi(ai);
  createApp(cfg, engine).listen(cfg.port, () => {
    console.log(`Fantasy assistant on port ${cfg.port}. AI chat: ${ai ? ai.name : "off (rules only)"}. SMS: ${cfg.twilioAuthToken ? "on" : "off"}. Web app: ${cfg.appPassword ? "on" : "off"}.`);
  });
  // Warm the league cache so the first text is quick.
  league.get().then(
    (s) => console.log(`Loaded ${s.ctx.settings.name}, team ${s.myTeam?.name ?? "?"}.`),
    (e) => console.error(`League load failed: ${e instanceof Error ? e.message : e}`),
  );
}
