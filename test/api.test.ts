// The JSON API the iOS app uses, against the fake Yahoo league.
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppConfig } from "../src/config.js";
import { createApp } from "../src/server/main.js";
import { Engine } from "../src/texting/engine.js";
import { buildWorld, WEEK } from "./world.js";

const cfg: AppConfig = {
  port: 0,
  publicUrl: "https://example.test",
  sleeperUsername: null,
  yahoo: null,
  espn: null,
  defaultLeague: null,
  groqApiKey: null,
  groqModels: [],
  geminiApiKey: null,
  twilioAccountSid: null,
  twilioAuthToken: null,
  twilioPhoneNumber: null,
  ownerPhones: [],
  appPassword: "pw",
  allowUnsignedSms: false,
};
const w = buildWorld({ liveMoves: true });
const engine = new Engine({ league: () => w.loader.get() });
const server = createApp(cfg, engine, () => {}, { league: () => w.loader.get() });
let base = "";
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

async function api(path: string, body?: unknown, token = "pw") {
  const res = await fetch(base + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as any };
}

describe("app API", () => {
  it("needs the app password", async () => {
    expect((await api("/api/overview", undefined, "nope")).status).toBe(401);
  });

  it("gives the home screen summary", async () => {
    const { status, json } = await api("/api/overview");
    expect(status).toBe(200);
    expect(json).toMatchObject({ platform: "yahoo", canSubmitMoves: true, league: { week: WEEK, teams: 12 }, team: { name: w.facts.myTeamName, rank: 1 }, projections: true });
    expect(json.lineup.best).toBeGreaterThan(json.lineup.projected);
    expect(json.lineup.problems.join(" ")).toContain(w.facts.injuredStarter);
  });

  it("serves the roster, lineup, rankings, start/sit and waivers", async () => {
    const team = (await api("/api/team")).json;
    expect(team.starters.length).toBe(8);
    expect(team.starters[0]).toHaveProperty("proj");
    const lineup = (await api("/api/lineup")).json;
    expect(lineup.changes.map((c: any) => c.name)).toContain(w.facts.benchedStud);
    const ranks = (await api("/api/rankings?pos=RB&limit=10")).json;
    expect(ranks.rows).toHaveLength(10);
    expect(ranks.rows[0].rank).toBe(1);
    expect((await api("/api/rankings?pos=K")).status).toBe(400);
    const ss = (await api("/api/startsit", { players: [w.facts.flexStarter, w.facts.benchedStud] })).json;
    expect(ss.ranked[0].name).toBe(w.facts.benchedStud);
    const wv = (await api("/api/waivers")).json;
    expect(wv.recs[0].name).toBe(w.facts.hotFreeAgent);
    expect(wv.recs[0].bid).toBeGreaterThan(0);
  });

  it("evaluates a trade", async () => {
    const team = (await api("/api/team")).json;
    const r = await api("/api/trade/evaluate", { give: [team.bench.at(-1).name], get: [w.facts.otherTeamPlayer] });
    expect(r.status).toBe(200);
    expect(["bad", "good_but_lopsided"]).toContain(r.json.verdict);
  });

  it("stages a claim and only sends it on confirm with the right code", async () => {
    const staged = (await api("/api/claim", { add: [w.facts.hotFreeAgent], drop: [w.facts.flexStarter], bid: 6 })).json;
    expect(staged.pending.code).toMatch(/^[A-Z]{4}$/);
    expect(w.transport.sent).toHaveLength(0);
    const wrong = await api("/api/confirm", { code: "ZZZZ" });
    expect(w.transport.sent).toHaveLength(0);
    expect(wrong.json.pending).not.toBeNull();
    const ok = await api("/api/confirm", { code: staged.pending.code });
    expect(ok.json.last).toMatchObject({ outcome: "submitted", platform: "yahoo" });
    expect(w.transport.sent).toHaveLength(1);
  });
});
