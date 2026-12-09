// Talks to your fantasy-assistant server (the one on Render). The server address and
// app password live in the iPhone's keychain (SecureStore), never in the code.
import * as SecureStore from "expo-secure-store";

const URL_KEY = "server_url";
const PW_KEY = "app_password";

export interface Conn {
  url: string;
  password: string;
}

export async function loadConn(): Promise<Conn | null> {
  const [url, password] = await Promise.all([SecureStore.getItemAsync(URL_KEY), SecureStore.getItemAsync(PW_KEY)]);
  return url && password ? { url, password } : null;
}

export async function saveConn(c: Conn): Promise<void> {
  const url = c.url.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//.test(url)) throw new Error("The server address starts with https://");
  await SecureStore.setItemAsync(URL_KEY, url);
  await SecureStore.setItemAsync(PW_KEY, c.password);
}

export async function clearConn(): Promise<void> {
  await SecureStore.deleteItemAsync(URL_KEY);
  await SecureStore.deleteItemAsync(PW_KEY);
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function call<T>(path: string, body?: unknown, conn?: Conn | null): Promise<T> {
  const c = conn ?? (await loadConn());
  if (!c) throw new ApiError(0, "Add your server in Settings first.");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60_000);
  try {
    const res = await fetch(c.url + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${c.password}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      throw new ApiError(res.status, "The server sent something unexpected. Check the address in Settings.");
    }
    if (!res.ok) throw new ApiError(res.status, json?.error ?? `Server error ${res.status}`);
    return json as T;
  } catch (e: any) {
    if (e instanceof ApiError) throw e;
    // Render's free plan sleeps; the first request can take ~a minute to wake it.
    throw new ApiError(0, e?.name === "AbortError" ? "The server took too long. If it was asleep, try again." : "Couldn't reach the server.");
  } finally {
    clearTimeout(timer);
  }
}

// ----- shapes the server returns (see src/server/api.ts) -----

export interface PlayerRow {
  id: string;
  name: string;
  pos: string;
  nfl: string | null;
  injury: string | null;
  slot: string | null;
  proj: number | null;
  opp: string | null;
  ros: number | null;
  value: number | null;
  trend: number | null;
}

export interface PendingMove {
  code: string;
  kind: "add_drop" | "trade" | "lineup";
  summary: string;
  expiresAt: number;
  platform: string | null;
}

export interface Staged {
  reply: string;
  pending: PendingMove | null;
}

export interface Overview {
  platform: string;
  canSubmitMoves: boolean;
  league: { name: string; season: string; week: number; teams: number; scoring: string; url: string | null };
  team: { name: string; record: string; rank: number | null; pointsFor: number; faab: number | null; waiver: number | null } | null;
  matchup: { week: number; me: number; opponent: string | null; them: number | null } | null;
  lineup: { projected: number; best: number; swaps: number; problems: string[] } | null;
  projections: boolean;
  pending: PendingMove | null;
}

export interface TeamView {
  week: number;
  name: string;
  owner: string;
  record: string;
  starters: PlayerRow[];
  bench: PlayerRow[];
  ir: PlayerRow[];
}

export interface LineupView {
  week: number;
  current: number;
  best: number;
  slots: { slot: string; player: PlayerRow | null }[];
  changes: { name: string; from: string; to: string }[];
  problems: string[];
  canSubmit: boolean;
}

export interface RankingsView {
  week: number;
  pos: string;
  projections: boolean;
  rows: (PlayerRow & { rank: number; owner: string })[];
}

export interface WaiverRec extends PlayerRow {
  trendingAdds: number;
  upgrade: number;
  why: string;
  drop: { name: string; pos: string } | null;
  bid: number | null;
}

export interface WaiversView {
  faab: number | null;
  projections: boolean;
  canSubmit: boolean;
  recs: WaiverRec[];
}

export interface TradePlayer {
  name: string;
  pos: string;
  nfl: string | null;
  value: number;
}

export interface TradeView {
  partner: string;
  you_give: TradePlayer[];
  you_get: TradePlayer[];
  your_value_gain: number;
  their_value_gain: number;
  market_fairness: number;
  your_proj_pts_per_week?: number;
  their_proj_pts_per_week?: number;
  your_playoff_weeks_pts?: number;
  outlook?: string[];
  notes?: string[];
}

export interface League {
  id: string;
  label: string;
  active: boolean;
}

export const api = {
  overview: () => call<Overview>("/api/overview"),
  team: (team?: string) => call<TeamView>(`/api/team${team ? `?team=${encodeURIComponent(team)}` : ""}`),
  lineup: (week?: number) => call<LineupView>(`/api/lineup${week ? `?week=${week}` : ""}`),
  proposeLineup: (week?: number) => call<Staged>("/api/lineup/propose", { week: week ?? null }),
  rankings: (pos: string, opts: { week?: number; fa?: boolean } = {}) =>
    call<RankingsView>(`/api/rankings?pos=${pos}${opts.week ? `&week=${opts.week}` : ""}${opts.fa ? "&fa=1" : ""}&limit=50`),
  startSit: (players: string[]) =>
    call<{ week: number; coinFlip: boolean; projections: boolean; ranked: PlayerRow[] }>("/api/startsit", { players }),
  waivers: (pos?: string) => call<WaiversView>(`/api/waivers${pos ? `?pos=${pos}` : ""}`),
  claim: (add: string[], drop: string[], bid: number | null) => call<Staged>("/api/claim", { add, drop, bid }),
  evaluate: (give: string[], get: string[], partner?: string) =>
    call<{ verdict: "good" | "good_but_lopsided" | "even" | "bad"; trade: TradeView }>("/api/trade/evaluate", { give, get, partner }),
  tradeIdeas: (pos?: string) => call<{ trades: TradeView[] }>(`/api/trade/ideas${pos ? `?pos=${pos}` : ""}`),
  proposeTrade: (give: string[], get: string[], partner: string | null, note?: string) =>
    call<Staged>("/api/trade/propose", { give, get, partner, note }),
  search: (q: string) => call<{ players: (PlayerRow & { ownedBy: string | null; mine: boolean })[] }>(`/api/players/search?q=${encodeURIComponent(q)}`),
  confirm: (code: string) => call<{ reply: string; pending: PendingMove | null; last: { outcome?: string } | null }>("/api/confirm", { code }),
  cancel: () => call<{ reply: string }>("/api/cancel", {}),
  chat: (text: string) => call<{ reply: string; source: string; ai: boolean; pending: PendingMove | null }>("/api/chat", { text }),
  leagues: () => call<{ leagues: League[] }>("/api/leagues"),
  selectLeague: (id: string) => call<{ reply: string; leagues: League[] }>("/api/leagues/select", { id }),
  yahooStatus: () => call<{ configured: boolean; connected: boolean }>("/api/yahoo/status"),
  yahooConnect: () => call<{ url: string; manualCode: boolean }>("/api/yahoo/connect", {}),
  yahooCode: (code: string) => call<{ connected: boolean }>("/api/yahoo/code", { code }),
};
