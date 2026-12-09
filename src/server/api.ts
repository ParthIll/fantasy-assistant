// JSON API for the iOS app (mobile/). Every route needs the APP_PASSWORD bearer token.
// Moves never happen here directly: propose routes stage a move in the engine and the
// app must call /api/confirm with the code the engine returned.
import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  adviceWeek,
  optimizeLineup,
  rankings,
  startSit,
  waiverRecs,
  weekLine,
  type WeekLine,
} from "../assistant/advice.js";
import type { LeagueState } from "../ai/tools.js";
import { resolvePlayers, resolveTeam, tradeJson } from "../ai/tools.js";
import type { LeagueHub } from "../platform/league.js";
import type { Player } from "../platform/types.js";
import type { Engine } from "../texting/engine.js";
import { evaluateTrade, findPlayerByName, findTeam, findTrades } from "../trade/finder.js";
import { authorizeUrl, exchangeCode, type TokenStore, type YahooAppConfig } from "../yahoo/oauth.js";

export interface ApiDeps {
  engine: Engine;
  league: () => Promise<LeagueState>;
  hub?: LeagueHub | null;
  yahoo?: { app: YahooAppConfig; tokens: TokenStore } | null;
  publicUrl?: string | null;
  fetchImpl?: typeof fetch;
}

type Json = Record<string, unknown> | unknown[];
type Handler = (q: URLSearchParams, body: any) => Promise<Json>;

const r1 = (n: number) => Math.round(n * 10) / 10;

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function playerJson(s: LeagueState, p: Player, line?: WeekLine) {
  const l = line ?? weekLine(s, p);
  const v = s.ctx.teams.flatMap((t) => t.players).find((x) => x.id === p.id);
  return {
    id: p.id,
    name: p.name,
    pos: p.position,
    nfl: p.team,
    injury: p.injuryStatus,
    slot: p.slot ?? null,
    proj: s.insights ? r1(l.points) : null,
    opp: l.source === "bye" ? "BYE" : l.opp ? `${l.home ? "vs" : "@"} ${l.opp}` : null,
    ros: s.insights ? r1(s.insights.projected(p.id).perWeek) : null,
    value: v?.value ?? null,
    trend: v?.trend30Day ?? null,
  };
}

const pendingJson = (e: Engine) =>
  e.pending ? { code: e.pending.code, kind: e.pending.kind, summary: e.pending.summary, expiresAt: e.pending.expires, platform: e.pending.platform ?? null } : null;

/** Stage something through the engine and report the result plus the pending card. */
async function staged(e: Engine, run: () => Promise<string>) {
  const before = e.pending;
  const reply = await run();
  const pending = e.pending !== before ? pendingJson(e) : null;
  return { reply, pending };
}

export function apiRoutes(d: ApiDeps) {
  const yahooStates = new Map<string, number>();
  const s = () => d.league();

  const routes: Record<string, Handler> = {
    "GET /api/leagues": async () => ({ leagues: d.hub?.list() ?? [] }),

    "POST /api/leagues/select": async (_q, b) => {
      if (!d.hub) throw new HttpError(400, "Only one league is set up.");
      const reply = await d.engine.handle(`switch to ${String(b?.id ?? "")}`);
      return { reply, leagues: d.hub.list() };
    },

    "GET /api/overview": async () => {
      const st = await s();
      const league = await st.provider.getLeague();
      const standings = await st.provider.getStandings();
      const me = st.myTeam;
      const rank = me ? standings.find((x) => x.teamId === me.id)?.rank ?? null : null;
      const ms = await st.provider.getMatchups().catch(() => []);
      const m = me ? ms.find((x) => x.home.teamId === me.id || x.away?.teamId === me.id) : undefined;
      const mine = m && me ? (m.home.teamId === me.id ? m.home : m.away) : null;
      const opp = m && me ? (m.home.teamId === me.id ? m.away : m.home) : null;
      const plan = optimizeLineup(st);
      return {
        platform: st.provider.platform,
        canSubmitMoves: !!st.provider.capabilities?.writes,
        league: { name: league.name, season: league.season, week: league.currentWeek, teams: league.numTeams, scoring: league.scoringType, url: st.provider.leagueUrl?.() ?? null },
        team: me ? { name: me.name, record: `${me.wins}-${me.losses}${me.ties ? `-${me.ties}` : ""}`, rank, pointsFor: me.pointsFor, faab: me.faabRemaining, waiver: me.waiverPosition } : null,
        matchup: mine ? { week: m!.week, me: mine.points, opponent: opp?.teamName ?? null, them: opp?.points ?? null } : null,
        lineup: plan ? { projected: r1(plan.current), best: r1(plan.best), swaps: plan.changes.filter((c) => c.to !== "BN").length, problems: plan.problems } : null,
        projections: !!st.insights,
        pending: pendingJson(d.engine),
      };
    },

    "GET /api/team": async (q) => {
      const st = await s();
      const team = q.get("team") ? await st.provider.findTeam(q.get("team")!) : st.myTeam;
      if (!team) throw new HttpError(404, "Team not found.");
      const w = adviceWeek(st, q.get("week") ? Number(q.get("week")) : null);
      const row = (p: Player) => playerJson(st, p, weekLine(st, p, w));
      return {
        week: w,
        name: team.name,
        owner: team.ownerName,
        record: `${team.wins}-${team.losses}`,
        starters: team.starters.map(row),
        bench: team.bench.map(row),
        ir: team.reserve.map(row),
      };
    },

    "GET /api/standings": async () => ({ standings: await (await s()).provider.getStandings() }),

    "GET /api/matchups": async (q) => ({ matchups: await (await s()).provider.getMatchups(q.get("week") ? Number(q.get("week")) : undefined) }),

    "GET /api/lineup": async (q) => {
      const st = await s();
      const plan = optimizeLineup(st, q.get("week") ? Number(q.get("week")) : null);
      if (!plan) throw new HttpError(503, "Projections aren't loaded right now.");
      return {
        week: plan.week,
        current: r1(plan.current),
        best: r1(plan.best),
        slots: plan.slots.map((x) => ({ slot: x.slot, player: x.line ? playerJson(st, x.line.player, x.line) : null })),
        changes: plan.changes.map((c) => ({ name: c.player.name, from: c.from, to: c.to })),
        problems: plan.problems,
        canSubmit: !!st.provider.capabilities?.writes,
      };
    },

    "POST /api/lineup/propose": async (_q, b) => staged(d.engine, () => d.engine.proposeLineup(b?.week ?? null)),

    "GET /api/rankings": async (q) => {
      const st = await s();
      const pos = (q.get("pos") ?? "WR").toUpperCase();
      if (!["QB", "RB", "WR", "TE"].includes(pos)) throw new HttpError(400, "pos must be QB, RB, WR or TE.");
      const w = adviceWeek(st, q.get("week") ? Number(q.get("week")) : null);
      const rows = rankings(st, pos, { week: w, limit: Math.min(60, Number(q.get("limit") ?? 40)), freeAgentsOnly: q.get("fa") === "1" });
      return {
        week: w,
        pos,
        projections: !!st.insights,
        rows: rows.map((r) => ({ rank: r.rank, owner: r.owner, ...playerJson(st, r.line.player, r.line) })),
      };
    },

    "POST /api/startsit": async (_q, b) => {
      const st = await s();
      const names: string[] = Array.isArray(b?.players) ? b.players.map(String).slice(0, 4) : [];
      if (names.length < 2) throw new HttpError(400, "Send 2 to 4 player names.");
      const a = startSit(st, names, b?.week ?? null);
      if (a.missing.length) throw new HttpError(404, `Couldn't find ${a.missing.join(", ")}.`);
      return { week: a.week, coinFlip: a.close, projections: !!st.insights, ranked: a.ranked.map((l) => playerJson(st, l.player, l)) };
    },

    "GET /api/waivers": async (q) => {
      const st = await s();
      const recs = await waiverRecs(st, { position: q.get("pos"), limit: Math.min(20, Number(q.get("limit") ?? 10)) });
      return {
        faab: st.myTeam?.faabRemaining ?? null,
        projections: !!st.insights,
        canSubmit: !!st.provider.capabilities?.writes,
        recs: recs.map((x) => ({
          ...playerJson(st, x.player),
          trendingAdds: x.player.trendingAdds24h,
          upgrade: r1(x.upgrade),
          why: x.why,
          drop: x.upgrade > 0 && x.drop ? { name: x.drop.name, pos: x.drop.position } : null,
          bid: x.upgrade > 0 ? x.bid : null,
        })),
      };
    },

    "POST /api/claim": async (_q, b) =>
      staged(d.engine, () => d.engine.proposeClaim(arr(b?.add), arr(b?.drop), b?.bid != null ? Number(b.bid) : null)),

    "POST /api/trade/evaluate": async (_q, b) => {
      const st = await s();
      const { ctx, myRosterId } = st;
      const me = findTeam(ctx, myRosterId);
      const g = resolvePlayers(ctx, arr(b?.give), me);
      if (g.missing.length) throw new HttpError(404, `${g.missing.join(", ")} not on your roster.`);
      let partner = b?.partner ? resolveTeam(ctx, String(b.partner)) : undefined;
      const get = [];
      for (const n of arr(b?.get)) {
        const hit = findPlayerByName(ctx, n).find((h) => h.team.rosterId !== myRosterId && (!partner || h.team.rosterId === partner.rosterId));
        if (!hit) throw new HttpError(404, `Couldn't find ${n} on another team.`);
        partner ??= hit.team;
        get.push(hit.player);
      }
      if (!partner || !g.ok.length || !get.length) throw new HttpError(400, "Send give, get and (optionally) partner.");
      const t = evaluateTrade(ctx, myRosterId, partner.rosterId, g.ok, get, st.insights);
      const pts = t.outlook?.me.perWeek ?? null;
      const verdict =
        pts != null
          ? pts >= 1 && t.fairness >= 0.8 ? "good" : pts >= 1 ? "good_but_lopsided" : pts <= -1 ? "bad" : "even"
          : t.myGain > 150 && t.fairness >= 0.8 ? "good" : t.myGain > 150 ? "good_but_lopsided" : t.myGain < -150 ? "bad" : "even";
      return { verdict, trade: tradeJson(t) };
    },

    "GET /api/trade/ideas": async (q) => {
      const st = await s();
      const partner = q.get("partner") ? resolveTeam(st.ctx, q.get("partner")!) : undefined;
      const pos = q.get("pos")?.toUpperCase();
      const trades = findTrades(st.ctx, st.myRosterId, {
        partnerRosterIds: partner ? [partner.rosterId] : undefined,
        wantPositions: pos ? [pos] : undefined,
        perPartnerLimit: partner ? 4 : 1,
        limit: 8,
        insights: st.insights,
      });
      return { trades: trades.map(tradeJson) };
    },

    "POST /api/trade/propose": async (_q, b) =>
      staged(d.engine, () => d.engine.proposeTrade(arr(b?.give), arr(b?.get), b?.partner ? String(b.partner) : null, b?.note ? String(b.note).slice(0, 300) : undefined)),

    "GET /api/players/search": async (q) => {
      const st = await s();
      const found = await st.provider.findPlayers(q.get("q") ?? "", 8);
      return { players: found.map((p) => ({ ...playerJson(st, p), ownedBy: p.ownedBy?.teamName ?? null, mine: !!p.ownedBy && p.ownedBy.teamId === st.myTeam?.id })) };
    },

    "POST /api/confirm": async (_q, b) => {
      if (!d.engine.pending) throw new HttpError(409, "Nothing is waiting for a confirm.");
      const reply = await d.engine.confirmPending(String(b?.code ?? ""));
      return { reply, pending: pendingJson(d.engine), last: d.engine.confirmed.at(-1) ?? null };
    },

    "POST /api/cancel": async () => ({ reply: await d.engine.handle("cancel"), pending: null }),

    "GET /api/moves": async () => ({ pending: pendingJson(d.engine), confirmed: d.engine.confirmed.slice(-30) }),

    // ----- Yahoo sign-in -----
    "GET /api/yahoo/status": async () => ({ configured: !!d.yahoo, connected: d.yahoo ? await d.yahoo.tokens.connected() : false }),

    "POST /api/yahoo/connect": async () => {
      if (!d.yahoo) throw new HttpError(400, "Yahoo isn't set up. Add YAHOO_CLIENT_ID and YAHOO_CLIENT_SECRET.");
      const state = randomBytes(16).toString("hex");
      yahooStates.set(state, Date.now() + 10 * 60_000);
      return { url: authorizeUrl(d.yahoo.app, state), manualCode: d.yahoo.app.redirectUri === "oob" };
    },

    /** For setups without PUBLIC_URL: Yahoo shows a code, the user pastes it in the app. */
    "POST /api/yahoo/code": async (_q, b) => {
      if (!d.yahoo) throw new HttpError(400, "Yahoo isn't set up.");
      const code = String(b?.code ?? "").trim();
      if (!/^[\w-]{4,200}$/.test(code)) throw new HttpError(400, "That code doesn't look right.");
      await finishYahoo(code);
      return { connected: true };
    },
  };

  async function finishYahoo(code: string) {
    const t = await exchangeCode(d.yahoo!.app, code, d.fetchImpl ?? fetch);
    await d.yahoo!.tokens.save(t);
    // Load the Yahoo league now that we can.
    if (d.hub?.has("yahoo")) d.hub.select("yahoo");
    await d.league().catch(() => null);
  }

  /** The browser lands here after Yahoo sign-in. No bearer token: the state value is the proof. */
  async function yahooCallback(q: URLSearchParams, res: ServerResponse) {
    const page = (title: string, body: string) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" });
      res.end(
        `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>` +
          `<body style="font:16px -apple-system,sans-serif;max-width:560px;margin:40px auto;padding:0 16px"><h2>${title}</h2>${body}</body>`,
      );
    };
    const state = q.get("state") ?? "";
    const exp = yahooStates.get(state);
    yahooStates.delete(state);
    if (!d.yahoo || !exp || exp < Date.now()) return page("Link expired", "<p>Start again from the app: Settings, Connect Yahoo.</p>");
    if (q.get("error")) return page("Yahoo sign-in cancelled", "<p>Nothing changed. You can try again from the app.</p>");
    try {
      await finishYahoo(q.get("code") ?? "");
      const rt = d.yahoo.tokens.currentRefreshToken();
      return page(
        "Yahoo connected",
        "<p>You can go back to the app.</p>" +
          (rt
            ? `<p>Your host may wipe its disk when it redeploys. To stay connected, add this as <b>YAHOO_REFRESH_TOKEN</b> in your host's secret settings. Treat it like a password.</p><textarea readonly rows="4" style="width:100%">${esc(rt)}</textarea>`
            : ""),
      );
    } catch (e) {
      return page("Yahoo sign-in failed", `<p>${esc(e instanceof Error ? e.message : String(e))}</p>`);
    }
  }

  return { routes, yahooCallback };
}

const arr = (x: unknown): string[] => (Array.isArray(x) ? x.map(String).filter(Boolean).slice(0, 6) : typeof x === "string" && x ? [x] : []);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
