// Turns a text message into an intent with plain rules (no AI needed).
// Anything the rules don't recognize becomes "unknown", which goes to the
// optional AI chat if one is configured.

export type Intent =
  | { kind: "confirm"; code: string | null }
  | { kind: "cancel" }
  | { kind: "help" }
  | { kind: "reset" }
  | { kind: "refresh" }
  | { kind: "add_drop"; add: string[]; drop: string[] }
  | { kind: "trade_offer"; give: string[]; get: string[]; partner: string | null }
  | { kind: "evaluate"; give: string[]; get: string[]; partner: string | null }
  | { kind: "trade_ideas"; partner: string | null; position: string | null; target: string | null }
  | { kind: "standings" }
  | { kind: "league" }
  | { kind: "roster"; team: string }
  | { kind: "matchups"; week: number | null; mine: boolean }
  | { kind: "available"; position: string | null }
  | { kind: "trending" }
  | { kind: "player"; name: string }
  | { kind: "unknown"; text: string };

const POS: Record<string, string> = {
  qb: "QB", qbs: "QB", quarterback: "QB", quarterbacks: "QB",
  rb: "RB", rbs: "RB", "running back": "RB", "running backs": "RB",
  wr: "WR", wrs: "WR", receiver: "WR", receivers: "WR", "wide receiver": "WR", "wide receivers": "WR",
  te: "TE", tes: "TE", "tight end": "TE", "tight ends": "TE",
  k: "K", kicker: "K", kickers: "K",
  def: "DEF", dst: "DEF", "d/st": "DEF", defense: "DEF", defenses: "DEF",
};
const POS_RE = new RegExp(`\\b(${Object.keys(POS).sort((a, b) => b.length - a.length).map((k) => k.replace("/", "\\/")).join("|")})\\b`, "i");

export function findPosition(text: string): string | null {
  const m = text.match(POS_RE);
  return m ? POS[m[1].toLowerCase()] : null;
}

export function splitNames(chunk: string | undefined): string[] {
  if (!chunk) return [];
  return chunk
    .split(/,|\band\b|&|\+/i)
    .map((s) => s.trim().replace(/^(the|my)\s+/i, "").replace(/[.!?]+$/, "").trim())
    .filter(Boolean);
}

export function parse(raw: string): Intent {
  const t = raw.trim().replace(/\s+/g, " ");
  const low = t.toLowerCase().replace(/[.!?]+$/, "");

  let m = low.match(/^(?:yes|y|yep|confirm|ok)(?:\s+([a-z]{4}))?$/);
  if (m) return { kind: "confirm", code: m[1] ? m[1].toUpperCase() : null };
  if (/^(no|n|nope|cancel|nevermind|never mind)$/.test(low)) return { kind: "cancel" };
  if (/^(help|\?|commands|menu|hi|hello|hey)$/.test(low)) return { kind: "help" };
  if (/^(reset|new chat|start over)$/.test(low)) return { kind: "reset" };
  if (/^(refresh|reload|update)$/.test(low)) return { kind: "refresh" };

  // "should I trade A for B (with Team)", "is A for B fair", "rate A for B"
  m = t.match(/^(?:should i (?:trade|accept|do|take)|would you (?:trade|do|accept)|is|rate|evaluate|grade|thoughts on)\s+(.+?)\s+for\s+(.+?)(?:\s+(?:with|from|to)\s+(.+?))?(?:\s+(?:a )?(?:good|fair|worth it|ok)(?: (?:trade|deal))?)?\??$/i);
  if (m) return { kind: "evaluate", give: splitNames(m[1]), get: splitNames(m[2]), partner: m[3]?.trim() || null };

  // "offer A for B (to Team)", "trade A and B for C with Team", "propose A for B"
  m = t.match(/^(?:offer|trade|propose|send)\s+(.+?)\s+for\s+(.+?)(?:\s+(?:to|with)\s+(.+?))?[.!]?$/i);
  if (m && !/^(ideas|targets|partners|options)$/i.test(m[1].trim()))
    return { kind: "trade_offer", give: splitNames(m[1]), get: splitNames(m[2]), partner: m[3]?.trim() || null };

  // "pick up X (and) drop Y", "add X", "claim X for Y", "grab X"
  m = t.match(/^(?:pick ?up|add|claim|grab|get)\s+(.+?)(?:\s*,?\s+(?:and\s+)?(?:drop|for|cut|release)\s+(.+))?[.!]?$/i);
  if (m && !/^get\s+(trade|me)/i.test(t)) return { kind: "add_drop", add: splitNames(m[1]), drop: splitNames(m[2]) };

  if (/\bdeadline\b/.test(low)) return { kind: "league" };

  // Trade ideas: "trades", "trade ideas with Mike", "find me a WR trade", "who can I trade for a WR"
  if (/\btrades?\b/.test(low) || /\btrade (ideas|targets|partners)\b/.test(low)) {
    let partner: string | null = t.match(/\b(?:with|from)\s+(.+?)(?:\s+for\b.*)?[?.!]*$/i)?.[1]?.trim() ?? null;
    if (partner && /^(for\b.*|a|an|someone|anyone|somebody|anybody|who|me)$/i.test(partner)) partner = null;
    const target = t.match(/\btrade for\s+(?!an?\s)(.+?)(?:\s+(?:with|from)\s+.+)?$/i)?.[1]?.trim() ?? null;
    const position = findPosition(partner ? low.replace(partner.toLowerCase(), "") : low);
    return { kind: "trade_ideas", partner, position, target: target && !findPosition(target) ? target : null };
  }

  if (/^(standings|rankings|ranks|table|leaderboard)$/.test(low) || /\bstandings\b/.test(low)) return { kind: "standings" };
  if (/^(league|settings|league info|rules)$/.test(low)) return { kind: "league" };
  if (/^trending\b/.test(low) || /\bwho(?:'s| is) trending\b/.test(low)) return { kind: "trending" };

  m = low.match(/^(?:matchups?|scores?|scoreboard)(?:\s+(?:week|wk)\s*(\d{1,2}))?$/);
  if (m) return { kind: "matchups", week: m[1] ? Number(m[1]) : null, mine: /^(matchup|score)$/.test(low) };
  if (/^(how am i doing|my matchup|my score)$/.test(low)) return { kind: "matchups", week: null, mine: true };

  if (/^(?:waivers?|wire|free agents?|fa|available|pickups?|adds?)\b/.test(low) || /\bwho should i (?:pick ?up|add|grab)\b/.test(low))
    return { kind: "available", position: findPosition(low) };

  if (/^(roster|my team|my roster|team)$/.test(low)) return { kind: "roster", team: "me" };
  m = t.match(/^(?:roster|team|show)\s+(.+)$/i);
  if (m) return { kind: "roster", team: m[1].trim() };

  m = t.match(/^(?:player|lookup|look up|who has|who owns|where is|info on)\s+(.+?)\??$/i);
  if (m) return { kind: "player", name: m[1].trim() };

  return { kind: "unknown", text: t };
}

/**
 * Looser, keyword-based reading for everyday wording ("how's my team doing?",
 * "any good receivers out there?"). Used only when there's no AI to ask, so a
 * guess here is better than "I didn't get that".
 */
export function parseLoose(raw: string): Intent | { kind: "start_sit"; names: string[] } | { kind: "injuries" } | null {
  const low = raw.toLowerCase();
  const has = (re: RegExp) => re.test(low);
  const position = findPosition(low);
  if (has(/\b(start|sit|bench|lineup|play)\b.*\b(or|vs|over)\b|\bwho should i (start|sit|play)\b|\bstart\s*\/\s*sit\b/)) {
    const m = raw.match(/([A-Za-z.' -]+?)\s+(?:or|vs\.?|over)\s+([A-Za-z.' -]+?)[?.!]*$/i);
    const clean = (x: string) => x.replace(/^.*\b(start|sit|play|bench)\b,?\s*/i, "").trim();
    return { kind: "start_sit", names: m ? [clean(m[1]), clean(m[2])].filter(Boolean) : [] };
  }
  if (has(/\b(injur|hurt|questionable|doubtful|out this week|ir\b)/)) return { kind: "injuries" };
  if (has(/\b(waiver|free agent|pick ?up|pickups|available|sleeper pick|grab|stream)/) || (position && has(/\b(any|good|best|need|find|who)\b/) && !has(/\btrade/)))
    return { kind: "available", position };
  if (has(/\btrad(e|es|ing)\b|\bdeal\b|\bswap\b/)) {
    let partner: string | null = raw.match(/\b(?:with|from)\s+([^?.!,]+?)(?:\s+for\b.*)?$/i)?.[1]?.trim() ?? null;
    if (partner && /^(for\b.*|a|an|someone|anyone|somebody|anybody|who|me)$/i.test(partner)) partner = null;
    return { kind: "trade_ideas", partner, position: position && ["QB", "RB", "WR", "TE"].includes(position) ? position : null, target: null };
  }
  if (has(/\b(standing|rank|first place|1st place|leader|leading|best team|worst team|last place|playoff)/)) return { kind: "standings" };
  if (has(/\b(matchup|opponent|winning|losing|score|playing against|this week|how am i doing|how'?s my week)/)) return { kind: "matchups", week: null, mine: true };
  if (has(/\b(my team|my roster|my players|my guys|how'?s my team|who do i have)\b/)) return { kind: "roster", team: "me" };
  if (has(/\b(trending|hot|popular|everyone(?:'s| is) adding)\b/)) return { kind: "trending" };
  if (has(/\b(settings|scoring|ppr|faab|budget|rules|deadline)\b/)) return { kind: "league" };
  return null;
}

const FILLER = new Set(
  "a an the is are was be do does did how what whats what's who whos who's should i me my of on in at to for about tell show give any info news update status doing playing good bad think thoughts week this today his her their he she it".split(" "),
);

/** Words left after dropping filler, to try as a player or team name. */
export function nameGuess(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9' .-]/g, " ")
    .split(/\s+/)
    .filter((w) => w && !FILLER.has(w))
    .join(" ")
    .trim();
}
