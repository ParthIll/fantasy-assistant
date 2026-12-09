// Loads "my league" on any platform and keeps it fresh, and holds several leagues
// (Sleeper, Yahoo, ESPN) with one of them active.
//
// Every platform goes through the same steps: the provider gives teams with players
// keyed by Sleeper id, trade values come from FantasyCalc, and projections/matchups
// come from the free NFL data sources. So the trade finder, insights and AI tools
// work the same on every platform.
import type { LeagueState } from "../ai/tools.js";
import { loadInsights } from "../insights/league.js";
import type { Insights } from "../insights/model.js";
import { fetchValues, type ValueEntry } from "../trade/values.js";
import type { LeagueContext, LeagueSettings, Player as TradePlayer, Team as TradeTeam } from "../trade/types.js";
import type { LeagueProvider, Platform, Team } from "./types.js";

export interface LeagueConnection {
  provider: LeagueProvider;
  /** League settings in Sleeper's vocabulary (slot names, scoring keys). */
  settings(): Promise<LeagueSettings>;
  /** The user's own team id (as in Team.id), or null if it can't be told. */
  myTeamId(): Promise<string | null>;
}

const REFRESH_MS = 10 * 60 * 1000;

/** Builds the trade context from any provider's teams. */
export function contextFromTeams(settings: LeagueSettings, teams: Team[], values: Map<string, ValueEntry>): LeagueContext {
  const toTrade = (p: Team["starters"][number]): TradePlayer => {
    const v = values.get(p.id);
    return {
      id: p.id,
      name: p.name,
      position: p.position,
      nflTeam: p.team,
      age: p.age ?? v?.age ?? null,
      injury: p.injuryStatus,
      value: v?.value ?? 0,
      trend30Day: v?.trend30Day ?? 0,
      ...(p.key ? { key: p.key } : {}),
    };
  };
  const out: TradeTeam[] = teams.map((t) => ({
    rosterId: Number(t.id),
    ...(t.key ? { key: t.key } : {}),
    ownerId: t.ownerId,
    ownerName: t.ownerName,
    name: t.name,
    wins: t.wins,
    losses: t.losses,
    players: [...t.starters, ...t.bench, ...t.reserve, ...t.taxi].map(toTrade),
  }));
  return { settings, teams: out };
}

export interface LoaderDeps {
  values?: typeof fetchValues;
  insights?: (ctx: LeagueContext) => Promise<Insights>;
  log?: (m: string) => void;
}

export class LeagueLoader {
  private state: LeagueState | null = null;
  private loadedAt = 0;
  private loading: Promise<LeagueState> | null = null;
  private conn: Promise<LeagueConnection> | null = null;

  constructor(
    private connect: () => Promise<LeagueConnection>,
    private deps: LoaderDeps = {},
  ) {}

  /** Current league data, reloaded at most every 10 minutes (or when forced). */
  async get(force = false): Promise<LeagueState> {
    if (this.state && !force && Date.now() - this.loadedAt < REFRESH_MS) return this.state;
    if (!this.loading) {
      this.loading = this.load(force)
        .then((s) => {
          this.state = s;
          this.loadedAt = Date.now();
          return s;
        })
        .finally(() => {
          this.loading = null;
        });
    }
    // Serve slightly stale data rather than block if a refresh fails.
    try {
      return await this.loading;
    } catch (e) {
      if (this.state) return this.state;
      throw e;
    }
  }

  /** Last loaded state, for synchronous use inside AI tools after get() has run. */
  current(): LeagueState {
    if (!this.state) throw new Error("League not loaded yet");
    return this.state;
  }

  private async load(force: boolean): Promise<LeagueState> {
    this.conn ??= this.connect().catch((e) => {
      this.conn = null; // try connecting again next time
      throw e;
    });
    const conn = await this.conn;
    if (force || this.state) conn.provider.refresh();
    const [settings, teams, myId] = await Promise.all([conn.settings(), conn.provider.getTeams(), conn.myTeamId()]);
    const values = await (this.deps.values ?? fetchValues)({
      dynasty: settings.dynasty,
      numQbs: settings.superflex ? 2 : 1,
      numTeams: settings.numTeams,
      ppr: settings.ppr,
    });
    const ctx = contextFromTeams(settings, teams, values);
    const myTeam = teams.find((t) => t.id === myId) ?? null;
    if (!myTeam) throw new Error(`Couldn't find your team in ${settings.name}.`);
    const insights = await this.loadInsights(ctx);
    return { provider: conn.provider, myTeam, ctx, myRosterId: Number(myTeam.id), insights };
  }

  /** Projections, matchups and form. Optional: on failure keep the last good copy (or none). */
  private async loadInsights(ctx: LeagueContext): Promise<Insights | null> {
    const previous = this.state?.insights ?? null;
    const log = this.deps.log ?? ((m: string) => console.warn(m));
    try {
      const ins = await Promise.race([
        (this.deps.insights ?? loadInsights)(ctx),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timed out after 60s")), 60_000).unref?.()),
      ]);
      for (const w of ins.warnings) log(`[insights] ${w}`);
      return ins;
    } catch (e) {
      log(`[insights] not loaded: ${e instanceof Error ? e.message : e}`);
      return previous;
    }
  }
}

export interface HubEntry {
  id: Platform;
  label: string;
  loader: { get(force?: boolean): Promise<LeagueState>; current(): LeagueState };
}

/** Several leagues, one active. The engine and AI always work on the active one. */
export class LeagueHub {
  private activeId: Platform;
  private listeners: ((id: Platform) => void)[] = [];

  constructor(
    private entries: HubEntry[],
    defaultId?: Platform | null,
  ) {
    if (!entries.length) throw new Error("No leagues configured. Set up Sleeper, Yahoo or ESPN (see .env.example).");
    this.activeId = entries.find((e) => e.id === defaultId)?.id ?? entries[0].id;
  }

  get active(): Platform {
    return this.activeId;
  }

  list(): { id: Platform; label: string; active: boolean }[] {
    return this.entries.map((e) => ({ id: e.id, label: e.label, active: e.id === this.activeId }));
  }

  has(id: string): id is Platform {
    return this.entries.some((e) => e.id === id);
  }

  /** Switch the active league. Returns false for a platform that isn't set up. */
  select(id: string): boolean {
    if (!this.has(id)) return false;
    if (id !== this.activeId) {
      this.activeId = id;
      for (const f of this.listeners) f(id);
    }
    return true;
  }

  onSwitch(f: (id: Platform) => void) {
    this.listeners.push(f);
  }

  private entry() {
    return this.entries.find((e) => e.id === this.activeId)!;
  }

  get(force = false): Promise<LeagueState> {
    return this.entry().loader.get(force);
  }

  current(): LeagueState {
    return this.entry().loader.current();
  }
}
