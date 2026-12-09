import { describe, expect, it } from "vitest";
import type { LeagueState } from "../src/ai/tools.js";
import { Engine } from "../src/texting/engine.js";
import { parse } from "../src/texting/parser.js";
import { fixtureLeague } from "./fixtureLeague.js";

describe("parser", () => {
  const cases: [string, Record<string, unknown>][] = [
    ["YES abcd", { kind: "confirm", code: "ABCD" }],
    ["yes", { kind: "confirm", code: null }],
    ["no", { kind: "cancel" }],
    ["help", { kind: "help" }],
    ["pick up Jaylen Warren drop Zay Jones", { kind: "add_drop", add: ["Jaylen Warren"], drop: ["Zay Jones"] }],
    ["add Rashee Rice", { kind: "add_drop", add: ["Rashee Rice"], drop: [] }],
    ["offer Tee Higgins and Zay Flowers for Mark Andrews to Mike", { kind: "trade_offer", give: ["Tee Higgins", "Zay Flowers"], get: ["Mark Andrews"], partner: "Mike" }],
    ["should I trade Chase for Bijan?", { kind: "evaluate", give: ["Chase"], get: ["Bijan"], partner: null }],
    ["is Chase for Bijan fair", { kind: "evaluate", give: ["Chase"], get: ["Bijan"] }],
    ["trades", { kind: "trade_ideas", partner: null, position: null }],
    ["find me trades for a WR", { kind: "trade_ideas", position: "WR" }],
    ["trade ideas with Mike", { kind: "trade_ideas", partner: "Mike" }],
    ["trade for Ja'Marr Chase", { kind: "trade_ideas", target: "Ja'Marr Chase" }],
    ["standings", { kind: "standings" }],
    ["matchup", { kind: "matchups", mine: true }],
    ["scores week 3", { kind: "matchups", week: 3, mine: false }],
    ["waivers rb", { kind: "available", position: "RB" }],
    ["who should I pick up at tight end", { kind: "waiver_recs", position: "TE" }],
    ["waivers te", { kind: "available", position: "TE" }],
    ["pick up Jaylen Warren drop Zay Jones bid $12", { kind: "add_drop", add: ["Jaylen Warren"], drop: ["Zay Jones"], bid: 12 }],
    ["claim Puka for Zay Jones", { kind: "add_drop", add: ["Puka"], drop: ["Zay Jones"] }],
    ["set my lineup", { kind: "lineup", apply: true, week: null }],
    ["lineup week 14", { kind: "lineup", apply: false, week: 14 }],
    ["start Pacheco or Warren?", { kind: "start_sit", names: ["Pacheco", "Warren"] }],
    ["WR rankings", { kind: "rankings", position: "WR" }],
    ["rank tight ends week 15", { kind: "rankings", position: "TE", week: 15 }],
    ["rankings", { kind: "standings" }],
    ["leagues", { kind: "leagues", select: null }],
    ["switch to yahoo", { kind: "leagues", select: "yahoo" }],
    ["roster Mike", { kind: "roster", team: "Mike" }],
    ["my team", { kind: "roster", team: "me" }],
    ["who has Bijan", { kind: "player", name: "Bijan" }],
    ["is it going to rain sunday", { kind: "unknown" }],
  ];
  for (const [text, want] of cases) it(text, () => expect(parse(text)).toMatchObject(want));
});

function engine(opts: { ai?: any; now?: () => number; aiTimeoutMs?: number } = {}) {
  const ctx = fixtureLeague();
  const me = ctx.teams[0];
  const all = ctx.teams.flatMap((t) => t.players.map((p) => ({ p, t })));
  const provider: any = {
    getLeague: async () => ({ id: ctx.settings.leagueId }),
    findTeam: async () => null,
    findPlayers: async (q: string) => {
      if (q.toLowerCase() === "free guy") return [{ id: "fa1", name: "Free Guy", position: "WR", team: "NYJ", injuryStatus: null, age: 24, ownedBy: null }];
      const hit = all.find(({ p }) => p.name.toLowerCase().includes(q.toLowerCase()));
      return hit ? [{ id: hit.p.id, name: hit.p.name, position: hit.p.position, team: null, injuryStatus: null, age: null, ownedBy: { teamId: String(hit.t.rosterId), teamName: hit.t.name } }] : [];
    },
  };
  const myTeam: any = { id: "1", name: me.name, ownerName: me.ownerName, starters: me.players, bench: [], reserve: [], taxi: [] };
  const state: LeagueState = { provider, myTeam, ctx, myRosterId: 1 };
  return { e: new Engine({ league: async () => state, ...opts }), ctx, me };
}

describe("engine", () => {
  it("stages a pickup and confirms only with the right code", async () => {
    const { e, me } = engine();
    const drop = me.players.at(-1)!.name;
    const r = await e.handle(`pick up free guy drop ${drop}`);
    expect(r).toContain(`Add Free Guy, drop ${drop}`);
    const code = r.match(/YES ([A-Z]{4})/)![1];
    expect(await e.handle("yes")).toContain(`reply YES ${code}`);
    const done = await e.handle(`yes ${code}`);
    expect(done).toContain("Confirmed");
    expect(done).toContain("https://sleeper.com/leagues/");
    expect(e.confirmed).toHaveLength(1);
    expect(await e.handle(`yes ${code}`)).toContain("nothing waiting");
  });

  it("refuses to pick up a rostered player or drop someone not on my team", async () => {
    const { e, ctx } = engine();
    const theirs = ctx.teams[3].players[0].name;
    expect(await e.handle(`add ${theirs}`)).toContain(`is on ${ctx.teams[3].name}`);
    expect(await e.handle(`add free guy drop ${theirs}`)).toContain("isn't on your roster");
    expect(e.pending).toBeNull();
  });

  it("expires pending moves after 10 minutes", async () => {
    let t = 0;
    const { e } = engine({ now: () => t });
    const r = await e.handle("add free guy");
    const code = r.match(/YES ([A-Z]{4})/)![1];
    t = 11 * 60 * 1000;
    expect(await e.handle(`yes ${code}`)).toContain("expired");
  });

  it("stages a trade with the owner found automatically", async () => {
    const { e, ctx, me } = engine();
    const mine = me.players[0].name;
    const theirs = ctx.teams[2].players[0].name;
    const r = await e.handle(`offer ${mine} for ${theirs}`);
    expect(r).toContain(`to ${ctx.teams[2].name}`);
    expect(r).toMatch(/You [+-]\d+, them [+-]\d+/);
    expect(e.pending?.kind).toBe("trade");
    expect(await e.handle("no")).toContain("Cancelled");
  });

  it("evaluates and finds trades without any AI", async () => {
    const { e, ctx, me } = engine();
    const ev = await e.handle(`should I trade ${me.players[0].name} for ${ctx.teams[1].players[0].name}`);
    expect(ev).toMatch(/fair\./);
    expect(e.pending).toBeNull();
    const ideas = await e.handle("trades for WR");
    expect(ideas).toMatch(/^1\. With /);
  });

  it("sends free-form questions to the AI only when one is set", async () => {
    expect(await engine().e.handle("who wins the title?")).toContain("not sure what you mean");
    const asked: string[] = [];
    const ai = { ask: async (t: string) => (asked.push(t), "AI says hi"), reset() {} };
    expect(await engine({ ai }).e.handle("who wins the title?")).toBe("AI says hi");
    expect(asked).toEqual(["who wins the title?"]);
  });
});

describe("everyday wording without AI", () => {
  it("guesses intent from keywords", async () => {
    const { parseLoose } = await import("../src/texting/parser.js");
    expect(parseLoose("any good running backs out there?")).toMatchObject({ kind: "available", position: "RB" });
    expect(parseLoose("who is in first place")).toMatchObject({ kind: "standings" });
    expect(parseLoose("am I winning this week")).toMatchObject({ kind: "matchups", mine: true });
    expect(parseLoose("anyone hurt on my team")).toMatchObject({ kind: "injuries" });
    expect(parseLoose("who should I start, Goff or Dak?")).toMatchObject({ kind: "start_sit", names: ["Goff", "Dak"] });
    expect(parseLoose("tell me a joke")).toBeNull();
  });
  it("routes the trade deadline and partner phrasing correctly", () => {
    expect(parse("what's the trade deadline")).toMatchObject({ kind: "league" });
    expect(parse("who can I trade with for a receiver")).toMatchObject({ kind: "trade_ideas", partner: null, position: "WR" });
  });
  it("answers loosely-worded questions with league data", async () => {
    const { e, ctx } = engine();
    const a = ctx.teams[0].players[0].name.split(" ").at(-1)!;
    const b = ctx.teams[0].players[1].name.split(" ").at(-1)!;
    expect(await e.handle(`who should I start, ${a} or ${b}?`)).toContain("valued higher");
    expect(await e.handle("tell me a joke")).toContain("not sure what you mean");
  });
});

describe("AI routing", () => {
  const fakeAi = () => {
    const asked: string[] = [];
    const remembered: string[][] = [];
    const ai = {
      ask: async (t: string) => (asked.push(t), "AI answer"),
      reset() {},
      remember: (u: string, r: string) => remembered.push([u, r]),
    };
    return { ai, asked, remembered };
  };
  it("sends plain-language questions to the AI, even ones the rules could parse", async () => {
    const { ai, asked } = fakeAi();
    const { e, me } = engine({ ai });
    const [a, b] = me.players.slice(0, 2).map((p) => p.name);
    for (const q of ["find me trades", `is ${a} for ${b} good?`, "is that good or bad for me", "no like that trade"]) {
      expect(await e.handle(q)).toBe("AI answer");
      expect(e.lastSource).toBe("ai");
    }
    expect(asked).toHaveLength(4);
  });
  it("answers button taps with rules and shares them with the AI for follow-ups", async () => {
    const { ai, asked, remembered } = fakeAi();
    const { e } = engine({ ai });
    const r = await e.handle("help");
    expect(r).not.toBe("AI answer");
    expect(e.lastSource).toBe("rules");
    expect(asked).toHaveLength(0);
    expect(remembered).toEqual([["help", r]]);
  });
  it("uses the strict rules when the AI fails on a command-like question", async () => {
    const { AiError } = await import("../src/ai/errors.js");
    const ai = { ask: async () => { throw new AiError("busy", 503); }, reset() {} };
    const { e } = engine({ ai });
    const r = await e.handle("show me my team");
    expect(e.lastSource).toBe("fallback");
    expect(r).toContain("AI is unavailable");
  });
});

describe("AI fallbacks", () => {
  it("answers with rules and a friendly note when the AI fails", async () => {
    const { GeminiError } = await import("../src/ai/gemini.js");
    const ai = { ask: async () => { throw new GeminiError("Gemini is busy right now", 503, "raw"); }, reset() {} };
    const { e, me } = engine({ ai });
    const [a, b] = me.players.slice(0, 2).map((p) => p.name.split(" ").at(-1));
    const r = await e.handle(`who should I start, ${a} or ${b}?`);
    expect(r).toContain("valued higher");
    expect(r).toContain("AI is unavailable: Gemini is busy right now");
    expect(r).not.toContain("raw");
  });
  it("falls back to rules when the AI is too slow", async () => {
    const ai = { ask: () => new Promise<string>(() => {}), reset() {} };
    const { e, me } = engine({ ai, aiTimeoutMs: 20 });
    const [a, b] = me.players.slice(0, 2).map((p) => p.name.split(" ").at(-1));
    const r = await e.handle(`who should I start, ${a} or ${b}?`);
    expect(r).toContain("AI is unavailable: the AI took too long");
    expect(r).toContain("valued higher");
  });
  it("answers pending-claims questions without the AI", async () => {
    const asked: string[] = [];
    const ai = { ask: async (t: string) => (asked.push(t), "ai"), reset() {} };
    const { e } = engine({ ai });
    (e as any).deps.league = async () => ({ ...(await (engine().e as any).deps.league()), provider: { ...(await (engine().e as any).deps.league()).provider, getLeague: async () => ({ id: "L", currentWeek: 12 }), getTransactions: async () => [] } });
    const r = await e.handle("what are my pending waivers");
    expect(r).toContain("can't see claims made outside this app");
    expect(asked).toEqual([]);
  });
});
