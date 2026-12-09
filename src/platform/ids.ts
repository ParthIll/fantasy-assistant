// Maps Yahoo and ESPN player ids to Sleeper player ids.
//
// Trade values (FantasyCalc) and projections are keyed by Sleeper ids, so every
// platform reports players by Sleeper id. Order of attempts:
//   1. the DynastyProcess id table (yahoo_id / espn_id -> sleeper_id)
//   2. name + position (+ NFL team when there are several) in Sleeper's player list
//   3. team defenses use the team abbreviation, which is Sleeper's DEF id
// Anything still unmatched keeps a platform-prefixed id ("yahoo:12345"): it shows up
// fine, it just has no trade value or projection.
import { normTeam } from "../insights/sources.js";
import { normName } from "../sleeper/provider.js";
import type { SleeperPlayersMap } from "../sleeper/types.js";

export interface PlayerHint {
  name: string;
  position: string;
  team: string | null;
}

export class IdMapper {
  private byName = new Map<string, string[]>();

  constructor(
    private platform: "yahoo" | "espn",
    private table: Record<string, string>,
    private players: SleeperPlayersMap = {},
  ) {
    for (const [id, p] of Object.entries(players)) {
      const name = p.full_name ?? [p.first_name, p.last_name].filter(Boolean).join(" ");
      const pos = p.position ?? p.fantasy_positions?.[0];
      if (!name || !pos) continue;
      const k = `${normName(name)}|${pos}`;
      this.byName.set(k, [...(this.byName.get(k) ?? []), id]);
    }
  }

  toSleeper(nativeId: string, hint: PlayerHint): string {
    if (hint.position === "DEF") return normTeam(hint.team) ?? `${this.platform}:${nativeId}`;
    const mapped = this.table[nativeId];
    if (mapped) return mapped;
    const hits = this.byName.get(`${normName(hint.name)}|${hint.position}`) ?? [];
    if (hits.length === 1) return hits[0];
    if (hits.length > 1 && hint.team) {
      const t = normTeam(hint.team);
      const same = hits.filter((id) => normTeam(this.players[id]?.team) === t);
      if (same.length === 1) return same[0];
    }
    return `${this.platform}:${nativeId}`;
  }
}
