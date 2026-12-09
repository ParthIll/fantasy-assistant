import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppConfig } from "../src/config.js";
import { createApp } from "../src/server/main.js";
import { twilioSignature } from "../src/server/twilio.js";
import { Engine } from "../src/texting/engine.js";

const cfg: AppConfig = {
  port: 0,
  publicUrl: "https://example.test",
  sleeperUsername: "P1ll",
  yahoo: null,
  espn: null,
  defaultLeague: null,
  groqApiKey: null,
  groqModels: [],
  geminiApiKey: null,
  twilioAccountSid: null,
  twilioAuthToken: "token123",
  twilioPhoneNumber: null,
  ownerPhones: ["+15550001111"],
  appPassword: "pw",
  allowUnsignedSms: false,
};
const engine = new Engine({ league: async () => { throw new Error("no league in this test"); } });
const server = createApp(cfg, engine, () => {});
let base = "";
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

function sms(params: Record<string, string>, sig?: string) {
  return fetch(base + "/sms", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...(sig ? { "x-twilio-signature": sig } : {}) },
    body: new URLSearchParams(params).toString(),
  });
}

describe("SMS webhook", () => {
  it("answers the owner when Twilio's signature is valid", async () => {
    const p = { From: "+15550001111", Body: "help", To: "+15559990000" };
    const res = await sms(p, twilioSignature("token123", "https://example.test/sms", p));
    expect(res.status).toBe(200);
    const xml = await res.text();
    expect(xml).toContain("<Message>Text me things like:");
  });
  it("rejects unsigned or forged requests", async () => {
    const p = { From: "+15550001111", Body: "help" };
    expect((await sms(p)).status).toBe(403);
    expect((await sms(p, "bogus")).status).toBe(403);
  });
  it("stays silent for other numbers", async () => {
    const p = { From: "+15552223333", Body: "help" };
    const res = await sms(p, twilioSignature("token123", "https://example.test/sms", p));
    expect(await res.text()).not.toContain("<Message>");
  });
});

describe("web app", () => {
  it("needs the password", async () => {
    const bad = await fetch(base + "/api/chat", { method: "POST", body: '{"text":"help"}', headers: { authorization: "Bearer nope" } });
    expect(bad.status).toBe(401);
    const ok = await fetch(base + "/api/chat", { method: "POST", body: '{"text":"help"}', headers: { authorization: "Bearer pw" } });
    expect((await ok.json()).reply).toContain("Text me things like");
    expect((await fetch(base + "/")).status).toBe(200);
  });
});
