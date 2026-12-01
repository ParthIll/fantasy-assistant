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

export type LooseIntent =
  | Intent
  | { kind: "start_sit"; names: string[] }
  | { kind: "injuries" }
  | { kind: "my_moves" }
  | { kind: "league_moves" };

interface Rule {
  kind: string;
  strong?: RegExp[]; // each match +3
  weak?: RegExp[]; // each match +1
  not?: RegExp[]; // any match rules this intent out
}

// Scored keyword rules for everyday wording. Used only when there's no AI.
// A question has to clearly win, otherwise we say we're not sure rather than guess.
const RULES: Rule[] = [
  {
    kind: "my_moves",
    strong: [
      /\b(my|i)\b.*\b(pending|claims?|bids?|transactions?|moves?|pick ?ups|adds|drops)\b/,
      /\bpending\b/,
      /\bwhat (did|have) i (add|drop|pick|claim|trade)/,
      /\b(did|have) (my|i) .*(clear|go through|process|win|get)/,
    ],
    weak: [/\bclaims?\b/, /\bbids?\b/, /\bwaivers? (went|cleared|processed|results?)\b/],
    not: [/\bwho should\b/, /\bany good\b/, /\brecommend/],
  },
  {
    kind: "league_moves",
    strong: [
      /\b(recent|latest|last week'?s?|this week'?s?)\b.*\b(transactions?|moves|adds|pick ?ups|trades|claims)\b/,
      /\bwho (picked up|added|dropped|claimed|grabbed|traded)\b/,
      /\bwhat trades (happened|went down|were made)\b/,
      /\b(league|everyone'?s?) (activity|transactions?|moves)\b/,
    ],
    weak: [/\btransactions?\b/, /\bactivity\b/],
    not: [/\b(my|i)\b/],
  },
  {
    kind: "start_sit",
    strong: [/\b(start|sit|bench|play)\b.*\b(or|vs\.?|over)\b/, /\bwho should i (start|sit|play|bench)\b/, /\bstart\s*\/\s*sit\b/, /\blineup (help|advice)\b/],
  },
  { kind: "injuries", strong: [/\b(injur\w*|hurt)\b/, /\binjury report\b/], weak: [/\b(questionable|doubtful|ruled out)\b/] },
  {
    kind: "available",
    strong: [
      /\b(waiver wire|free agents?|available)\b/,
      /\bwho should i (pick ?up|add|grab|claim|stream)\b/,
      /\b(any|best|good|top)\b.*\b(pick ?ups?|adds?|streamers?|sleepers?)\b/,
      /\b(recommend|suggest)\b.*\b(pick ?up|add|waiver)/,
      /\b(any|good|best|top|need|find|who)\b.*\b(qbs?|quarterbacks?|rbs?|running ?backs?|wrs?|receivers?|wide receivers?|tes?|tight ends?|kickers?|defenses?|dsts?)\b.*\b(out there|available|left|to (add|grab|get))\b/,
      /\b(any|good|best|top)\b.*\b(qbs?|quarterbacks?|rbs?|running ?backs?|wrs?|receivers?|wide receivers?|tes?|tight ends?|kickers?|defenses?|dsts?)\b/,
    ],
    weak: [/\bwaivers?\b/, /\bpick ?ups?\b/, /\bstream(ing|er)?\b/, /\b(any|good|best|need|find)\b/],
    not: [/\b(my|i)\b.*\b(pending|claims?|bids?|put in)\b/, /\bpending\b/],
  },
  {
    kind: "trade_ideas",
    strong: [/\btrade (ideas|targets|partners|options)\b/, /\bwho (can|should) i trade\b/, /\b(find|any|good) (me )?(a )?trades?\b/],
    weak: [/\btrad(e|es|ing)\b/, /\bdeal\b/, /\bswap\b/],
    not: [/\bwhat trades (happened|went down|were made)\b/, /\bwho traded\b/, /\bdeadline\b/],
  },
  {
    kind: "standings",
    strong: [/\b(standings|first place|1st place|last place|in the lead|playoff (picture|race|spot))\b/, /\bwho'?s? (winning|leading) the league\b/],
    weak: [/\b(rank|ranked|leader|leading|best team|worst team|record)\b/],
  },
  {
    kind: "matchups",
    strong: [/\b(my matchup|my opponent|am i winning|am i losing|who am i (playing|facing|against))\b/, /\bhow'?s? my week\b/, /\b(score|scores) this week\b/],
    weak: [/\b(matchup|opponent|winning|losing|score|this week)\b/],
  },
  {
    kind: "roster",
    strong: [/\b(my (team|roster|players|guys)|who do i have|how'?s my team)\b/],
    weak: [/\broster\b/],
    not: [/\b(injur\w*|hurt|trade|pending|claims?|matchup|winning|losing)\b/],
  },
  { kind: "trending", strong: [/\b(trending|everyone'?s? (adding|picking up)|hot (pick ?ups?|adds?))\b/] },
  { kind: "league", strong: [/\b(trade deadline|league settings|scoring settings|faab budget)\b/], weak: [/\b(settings|scoring|ppr|faab|rules|deadline)\b/] },
];

/** Every rule's score for this text, best first. Exported for tests and for the "not sure" reply. */
export function scoreIntents(raw: string): { kind: string; score: number }[] {
  const low = raw.toLowerCase();
  return RULES.map((r) => {
    if (r.not?.some((re) => re.test(low))) return { kind: r.kind, score: 0 };
    const score = (r.strong ?? []).filter((re) => re.test(low)).length * 3 + (r.weak ?? []).filter((re) => re.test(low)).length;
    return { kind: r.kind, score };
  })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
}

/**
 * Reads everyday wording ("how's my team doing?", "any good receivers out there?").
 * Returns null unless one meaning clearly wins, so the caller can say it isn't sure
 * instead of answering the wrong question.
 */
export function parseLoose(raw: string): LooseIntent | null {
  const ranked = scoreIntents(raw);
  const top = ranked[0];
  if (!top || top.score < 2 || (ranked[1] && ranked[1].score >= top.score)) return null;
  const low = raw.toLowerCase();
  const position = findPosition(low);
  switch (top.kind) {
    case "start_sit": {
      const m = raw.match(/([A-Za-z.' -]+?)\s+(?:or|vs\.?|over)\s+([A-Za-z.' -]+?)[?.!]*$/i);
      const clean = (x: string) => x.replace(/^.*\b(start|sit|play|bench)\b,?\s*/i, "").trim();
      return { kind: "start_sit", names: m ? [clean(m[1]), clean(m[2])].filter(Boolean) : [] };
    }
    case "available":
      return { kind: "available", position };
    case "trade_ideas": {
      let partner: string | null = raw.match(/\b(?:with|from)\s+([^?.!,]+?)(?:\s+for\b.*)?$/i)?.[1]?.trim() ?? null;
      if (partner && /^(for\b.*|a|an|someone|anyone|somebody|anybody|who|me)$/i.test(partner)) partner = null;
      return { kind: "trade_ideas", partner, position: position && ["QB", "RB", "WR", "TE"].includes(position) ? position : null, target: null };
    }
    case "matchups":
      return { kind: "matchups", week: null, mine: true };
    case "roster":
      return { kind: "roster", team: "me" };
    case "my_moves":
    case "league_moves":
    case "injuries":
    case "standings":
    case "trending":
    case "league":
      return { kind: top.kind } as LooseIntent;
  }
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
