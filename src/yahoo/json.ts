// Yahoo Fantasy's JSON (?format=json) mirrors its XML, so it comes in awkward shapes:
//   - collections are objects with "count" and numeric keys: { count: 2, "0": {...}, "1": {...} }
//   - a resource is an array whose first item is a list of one-key objects
//     ([{ player_key }, { name: {...} }, ...]) and whose later items are sub-resources
//     ({ selected_position: [...] }, { team_points: {...} }).
// These helpers turn both into plain objects and arrays.

/** Items of a Yahoo collection ({count, "0":…, "1":…}) or a plain array, skipping non-objects. */
export function items<T = any>(coll: unknown): T[] {
  if (!coll) return [];
  if (Array.isArray(coll)) return coll.filter((x) => x && typeof x === "object") as T[];
  if (typeof coll !== "object") return [];
  return Object.keys(coll as object)
    .filter((k) => /^\d+$/.test(k))
    .sort((a, b) => Number(a) - Number(b))
    .map((k) => (coll as Record<string, T>)[k]);
}

/**
 * Merges a Yahoo resource array (and nested arrays of one-key objects) into one object.
 * Leaves real lists alone where the caller knows them (eligible_positions, managers...).
 */
export function merge(x: unknown): Record<string, any> {
  const out: Record<string, any> = {};
  const walk = (v: unknown) => {
    if (Array.isArray(v)) {
      for (const e of v) walk(e);
    } else if (v && typeof v === "object") {
      Object.assign(out, v);
    }
  };
  walk(x);
  return out;
}

/** A Yahoo list of wrapped items, e.g. eligible_positions: [{position:"WR"},{position:"W/R/T"}] -> ["WR","W/R/T"]. */
export function pluck<T = any>(list: unknown, key: string): T[] {
  return items(list)
    .map((e: any) => e?.[key])
    .filter((v) => v !== undefined) as T[];
}

/** Escape text for an XML body. */
export function xmlEscape(s: string): string {
  return s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);
}

export const num = (v: unknown, dflt = 0): number => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
  return Number.isFinite(n) ? n : dflt;
};
