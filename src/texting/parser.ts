// Turns a text message into an intent with plain rules (no AI needed).
// Anything the rules don't recognize becomes "unknown", which goes to the
// optional AI chat if one is configured.

export type Intent =
  | { kind: "confirm"; code: string | null }
  | { kind: "cancel" }
  | { kind: "help" }
  | { kind: "reset" }
  | { kind: "refresh" }
  | { kind: "add_drop"; add: string[]; drop: string[]; bid?: number | null }
  | { kind: "lineup"; week: number | null; apply: boolean }
  | { kind: "rankings"; position: string; week: number | null }
  | { kind: "waiver_recs"; position: string | null }
  | { kind: "leagues"; select: string | null }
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
  | { kind: "start_sit"; names: string[] }
  | { kind: "playoffs" }
  | { kind: "rules" }
  | { kind: "todo" }
  | { kind: "replace"; name: string }
  | { kind: "bid_advice"; name: string }
  | { kind: "do_it" }
  | { kind: "unknown"; text: string };

const PLATFORMS: Record<string, string> = { yahoo: "yahoo", espn: "espn", sleeper: "sleeper" };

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

const TYPOS: [RegExp, string][] = [
  [/\bshuld\b/gi, "should"],
  [/\bshoud\b/gi, "should"],
  [/\bstrat\b/gi, "start"],
  [/\bwat\b/gi, "what"],
  [/\bwho'?s\b(?= (?:the )?best)/gi, "who is"],
  [/\bu\b/gi, "you"],
  [/\bppl\b/gi, "people"],
  [/\blinuep\b/gi, "lineup"],
  [/\bwaviers?\b/gi, "waivers"],
];

/** Fixes a few common typos and drops a leading "ok/so/hey" so the patterns below match. */
export function tidy(raw: string): string {
  let t = raw.trim().replace(/\s+/g, " ");
  for (const [re, to] of TYPOS) t = t.replace(re, to);
  return t.replace(/^(?:ok(?:ay)?|so|hey|yo|alright|sure|cool|great)[,!]?\s+(?=\S+\s+\S)/i, "");
}

export function parse(raw: string): Intent {
  const t = tidy(raw);
  const low = t.toLowerCase().replace(/[.!?]+$/, "");

  let m = low.match(/^(?:yes|y|yep|confirm|ok)(?:\s+([a-z]{4}))?$/);
  if (m) return { kind: "confirm", code: m[1] ? m[1].toUpperCase() : null };
  if (/^(no|n|nope|cancel|nevermind|never mind)$/.test(low)) return { kind: "cancel" };
  if (/^(help|\?|commands|menu|hi|hello|hey)$/.test(low)) return { kind: "help" };
  if (/^(reset|new chat|start over)$/.test(low)) return { kind: "reset" };
  if (/^(refresh|reload|update)$/.test(low)) return { kind: "refresh" };

  // Follow-ups to a suggestion: "do it", "ok go ahead", "make those changes"
  if (/^(?:(?:ok(?:ay)?|yes|yeah|yep|sure)[, ]+)?(?:do it|do that|go ahead|go for it|make (?:those|the|that) (?:changes?|moves?|swaps?)|set it|lock it in|let'?s do it)$/.test(low)) return { kind: "do_it" };

  // "how much FAAB should I bid on X", "what should I bid for X"
  m = t.match(/^(?:how much (?:faab |money |\$ ?)?(?:should i |do i |to |would you )?(?:bid|spend|offer|put)|what(?:'s| is| should be)? (?:a good |my |the )?(?:faab )?bid|what should i bid)\s+(?:on|for)\s+(.+?)\??$/i);
  if (m) return { kind: "bid_advice", name: m[1].trim() };

  // "is X worth a claim", "is X worth picking up"
  m = t.match(/^(?:is|would)\s+(.+?)\s+(?:be\s+)?worth\s+(?:a |an )?(?:claim|pick ?up|add|bid|roster spot|grabbing|picking up|adding|claiming|it)\b.*$/i);
  if (m && !/^(?:it|this|that)$/i.test(m[1].trim())) return { kind: "bid_advice", name: m[1].trim() };

  // "X is out, who replaces him", "who should replace X", "who do I start instead of X"
  m = t.match(/^(.+?)\s+is\s+(?:out|hurt|injured|on (?:a )?bye|ruled out|doubtful)\b.*\bwho\b/i) ??
    t.match(/^who (?:replaces|should replace|do i (?:start|play) (?:instead of|in place of|for)|should i (?:start|play) (?:instead of|in place of|for))\s+(.+?)\??$/i) ??
    t.match(/^(?:replacement|replace|sub) for\s+(.+?)\??$/i);
  if (m) return { kind: "replace", name: m[1].trim() };

  // Playoffs: schedule, byes, start week (but "playoff picture/race" is standings)
  if (/\b(?:best|easiest|toughest|hardest|worst) schedules?\b|\bschedule\b.*\bweeks? 1[4-8]\b|\bweeks? 1[4-8]\s*(?:-|to|through|and)\s*1[5-8]\b/.test(low)) return { kind: "playoffs" };
  if (/\bplayoffs?\b/.test(low) && !/\bplayoff (?:picture|race|spot|odds|chances)\b|\bmake (?:the )?playoffs\b/.test(low)) return { kind: "playoffs" };

  // League rules: scoring and roster settings
  if (
    /\b(?:is (?:this|it|my league|our league) (?:a )?(?:full |half )?(?:ppr|standard|superflex|dynasty))\b/.test(low) ||
    /\bhow many (?:points?|pts) (?:is|for|does|do) (?:a |an )?(?:td|touchdown|passing|rushing|receiving|reception|catch|int|interception|yard|fumble)/.test(low) ||
    /\b(?:points? per (?:reception|catch|td|yard)|scoring (?:rules|settings|system)|how (?:is|does) scoring|what'?s the scoring)\b/.test(low) ||
    /\bhow many (?:flex|starters|roster spots|bench spots|teams|qbs? (?:do we )?start)\b/.test(low) ||
    /^(?:scoring|rules|league rules)$/.test(low) ||
    /\bwhat(?:'s| is| are) (?:a |an )?(?:reception|catch|td|touchdown|passing td|rushing td|interception|int|fumble|yard)s? worth\b/.test(low)
  )
    return { kind: "rules" };

  // "what should I do this week", "weekly checkup"
  if (/^(?:what (?:should|do) i (?:do|need to do)|what'?s my (?:to ?do|plan|checklist)|anything i (?:should|need to) do|weekly (?:check ?up|to ?do)|check ?up|what needs my attention|give me the rundown)\b/.test(low)) return { kind: "todo" };

  // "should I trade A for B (with Team)", "is A for B fair", "rate A for B"
  m = t.match(/^(?:should i (?:trade|accept|do|take)|would you (?:trade|do|accept)|is|rate|evaluate|grade|thoughts on)\s+(.+?)\s+for\s+(.+?)(?:\s+(?:with|from|to)\s+(.+?))?(?:\s+(?:a )?(?:good|fair|worth it|ok)(?: (?:trade|deal))?)?\??$/i);
  if (m) return { kind: "evaluate", give: splitNames(m[1]), get: splitNames(m[2]), partner: m[3]?.trim() || null };

  // "A for B, yes or no?", "A for B fair?", "A for B good deal?"
  m = t.match(/^(.+?)\s+for\s+(.+?)[,?]?\s+(?:yes or no|y or n|good (?:trade|deal)|fair|worth it|thoughts|smash or pass)\??$/i);
  if (m && !/^(?:trade|offer|propose|send|pick ?up|add|claim|grab)\b/i.test(m[1])) return { kind: "evaluate", give: splitNames(m[1]), get: splitNames(m[2]), partner: null };

  // "would Team take A for B", "would they do A for B"
  m = t.match(/^would\s+(.+?)\s+(?:take|accept|do|go for|want)\s+(.+?)\s+for\s+(.+?)\??$/i);
  if (m) return { kind: "evaluate", give: splitNames(m[2]), get: splitNames(m[3]), partner: /^(?:they|he|she|them|anyone)$/i.test(m[1]) ? null : m[1].trim() };

  // "offer A for B (to Team)", "trade A and B for C with Team", "propose A for B"
  m = t.match(/^(?:offer|trade|propose|send)\s+(.+?)\s+for\s+(.+?)(?:\s+(?:to|with)\s+(.+?))?[.!]?$/i);
  if (m && !/^(ideas|targets|partners|options)$/i.test(m[1].trim()))
    return { kind: "trade_offer", give: splitNames(m[1]), get: splitNames(m[2]), partner: m[3]?.trim() || null };

  // Leagues: "leagues", "switch to yahoo", "use my espn league"
  if (/^(leagues|my leagues|which leagues?|what leagues?)$/.test(low)) return { kind: "leagues", select: null };
  m = low.match(/^(?:switch|change|go|swap)?\s*(?:to|use|open)\s+(?:my\s+)?(yahoo|espn|sleeper)(?:\s+league)?$/);
  if (m) return { kind: "leagues", select: PLATFORMS[m[1]] };

  // Lineup: "set my lineup", "optimize lineup", "lineup week 12"
  m = low.match(/^(?:(set|fix|update|submit)\s+(?:my\s+)?lineup(?:\s+for me)?|(?:optimi[sz]e|check)\s+(?:my\s+)?lineup|(?:my\s+)?(?:best|optimal|ideal)?\s*lineup)(?:\s+(?:for\s+)?(?:week|wk)\s*(\d{1,2}))?$/);
  if (m) return { kind: "lineup", week: m[2] ? Number(m[2]) : null, apply: !!m[1] };
  if (/^(?:can you |could you |please |pls )?(?:put|set|get|lock|make)\s+(?:in\s+)?(?:my|the)\s+(?:best|optimal|ideal|strongest)\s+lineup(?:\s+in)?(?:\s+for me)?$/.test(low))
    return { kind: "lineup", week: null, apply: true };
  if (/\b(?:starters|starting lineup)\b/.test(low) && /\b(?:changes?|moves?|swaps?|right|ok|okay|good|optimal|fix)\b/.test(low))
    return { kind: "lineup", week: Number(low.match(/\bweek\s*(\d{1,2})/)?.[1]) || null, apply: false };
  // "is my lineup set right", "how's my lineup look", "is my lineup optimal"
  if (/\blineup\b/.test(low) && /\b(?:right|ok|okay|good|optimal|best|look|looking|check|correct|set|any (?:changes|moves))\b/.test(low) && !/\b(?:set|fix) (?:my |the )?lineup\b/.test(low))
    return { kind: "lineup", week: Number(low.match(/\bweek\s*(\d{1,2})/)?.[1]) || null, apply: false };

  // Start/sit: "start Pacheco or Warren", "who should I start, X or Y"
  m = t.match(/^(?:should i |who should i |who do i |do i )?(?:start|play),?\s+(?:either\s+)?(.+?)\s+(?:or|over|vs\.?|versus)\s+(.+?)(?:,?\s+(?:this|next) week)?\??$/i) ??
    t.match(/^(.+?)\s+(?:or|vs\.?|versus)\s+(.+?)[,.]?\s+who (?:do|should) i (?:start|play)(?: this week)?\??$/i);
  if (m) return { kind: "start_sit", names: [...splitNames(m[1]), ...splitNames(m[2])] };

  // Rankings: "WR rankings", "rankings rb", "rank TEs week 12"
  m = low.match(/^(?:(?:week|wk)\s*(\d{1,2})\s+)?(?:rank(?:ings?|s)?\s+(.+?)|(.+?)\s+rank(?:ings?|s)?)(?:\s+(?:week|wk)\s*(\d{1,2}))?$/);
  if (m) {
    const position = findPosition(m[2] ?? m[3] ?? "");
    if (position) return { kind: "rankings", position, week: m[1] ? Number(m[1]) : m[4] ? Number(m[4]) : null };
  }

  // Waiver recommendations: "who should I pick up", "waiver recs", "best pickup for me"
  if (/^(?:waiver (?:recs?|recommendations?|advice)|who should i (?:pick ?up|add|claim)|best pick ?ups? for me|recommended (?:adds|pickups))\b/.test(low))
    return { kind: "waiver_recs", position: findPosition(low.replace(/^who should i (pick ?up|add|claim)/, "")) };

  // "pick up X (and) drop Y", "add X", "claim X for Y", "grab X"; "... bid $12"
  let bid: number | null = null;
  const bidM =
    t.match(/\s*,?\s+(?:with a |for a |and )?(?:bid|faab|for)\s*\$\s*(\d{1,4})\s*(?:faab)?[.!]?$/i) ??
    t.match(/\s*,?\s+(?:with a |and )?(?:bid|faab)\s*(\d{1,4})\s*(?:dollars|bucks|faab)?[.!]?$/i) ??
    t.match(/\s*,?\s+\$\s*(\d{1,4})\s*(?:bid|faab)?[.!]?$/i);
  if (bidM && /^(?:pick ?up|add|claim|grab|get)\b/i.test(t)) bid = Number(bidM[1]);
  const tAdd = bidM && bid != null ? t.slice(0, bidM.index).trim() : t;
  m = tAdd.match(/^(?:pick ?up|add|claim|grab|get)\s+(.+?)(?:\s*,?\s+(?:and\s+)?(?:drop|for|cut|release)\s+(.+))?[.!]?$/i);
  if (m && !/^get\s+(trade|me)/i.test(t)) return { kind: "add_drop", add: splitNames(m[1]), drop: splitNames(m[2]), ...(bid != null ? { bid } : {}) };

  if (/\bdeadline\b/.test(low) || /\bcan i still (?:make |do |send )?trades?\b|\bis (?:it )?too late to trade\b|\bis trading (?:still )?open\b/.test(low)) return { kind: "league" };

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
  if (/\bscore of my (?:game|matchup)\b|\bmy (?:game|matchup)'?s? score\b|\bhow'?s my (?:game|matchup)(?: going)?\b/.test(low)) return { kind: "matchups", week: null, mine: true };
  if (/\bmy record\b|\bwhat place am i\b|\bwhere do i (?:rank|stand)\b/.test(low)) return { kind: "standings" };

  if (/^(?:waivers?|wire|free agents?|fa|available|pickups?|adds?)\b/.test(low) || /\bwho should i (?:pick ?up|add|grab)\b/.test(low))
    return { kind: "available", position: findPosition(low) };

  if (/^(roster|my team|my roster|team)$/.test(low)) return { kind: "roster", team: "me" };
  m = t.match(/^(?:roster|team|show)\s+(.+)$/i);
  if (m) return { kind: "roster", team: m[1].trim() };

  m = t.match(/^(?:player|lookup|look up|who has|who owns|where is|info on)\s+(.+?)\??$/i);
  if (m && !/\s(?:or|vs\.?|versus)\s|\bbetter\b/i.test(m[1])) return { kind: "player", name: m[1].trim() };

  return { kind: "unknown", text: t };
}

export type LooseIntent =
  | Intent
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
