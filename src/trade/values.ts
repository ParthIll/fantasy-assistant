// Player trade values from FantasyCalc's public API (crowd-sourced from real trades).
// Chosen as a free default; any source producing sleeperId -> value works.
export interface ValueOptions {
  dynasty: boolean;
  numQbs: 1 | 2;
  numTeams: number;
  ppr: number;
}

export interface ValueEntry {
  sleeperId: string;
  name: string;
  position: string;
  team: string | null;
  age: number | null;
  value: number;
  trend30Day: number;
}

const cache = new Map<string, { at: number; data: Map<string, ValueEntry> }>();
// FantasyCalc's terms: cache and refresh each query at most once every 3 hours.
const TTL_MS = 6 * 60 * 60 * 1000;

export async function fetchValues(opts: ValueOptions, fetchImpl = fetch): Promise<Map<string, ValueEntry>> {
  const key = JSON.stringify(opts);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.data;

  const qs = new URLSearchParams({
    isDynasty: String(opts.dynasty),
    numQbs: String(opts.numQbs),
    numTeams: String(opts.numTeams),
    ppr: String(opts.ppr),
  });
  const res = await fetchImpl(`https://api.fantasycalc.com/values/current?${qs}`);
  if (!res.ok) throw new Error(`FantasyCalc: HTTP ${res.status}`);
  const rows = (await res.json()) as any[];
  const data = parseValues(rows);
  cache.set(key, { at: Date.now(), data });
  return data;
}

export function parseValues(rows: any[]): Map<string, ValueEntry> {
  const out = new Map<string, ValueEntry>();
  for (const r of rows) {
    const p = r.player ?? {};
    if (!p.sleeperId) continue; // draft picks and unmapped players
    out.set(String(p.sleeperId), {
      sleeperId: String(p.sleeperId),
      name: p.name,
      position: p.position,
      team: p.maybeTeam ?? null,
      age: p.maybeAge ?? null,
      value: r.value ?? 0,
      trend30Day: r.trend30Day ?? 0,
    });
  }
  return out;
}
