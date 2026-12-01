# Trade finder and chat advisor (v1)

Finds trades in a Sleeper league that make **both** teams' starting lineups better and are close to fair by market value. Texting "trades" shows the best three; with a Gemini key you can also talk them through.

## Try it

```bash
npm install
npx tsx src/trade/cli.ts <sleeper-username>                 # your team report + top 10 trades
npx tsx src/trade/cli.ts <username> --want WR               # only trades that bring back a WR
npx tsx src/trade/cli.ts <username> --partner "Team Name"   # one trade partner
npx tsx src/trade/cli.ts <username> --league <league_id>    # pick a league if you're in several
npx vitest run test/trade.test.ts test/gemini.test.ts
```

Behind a proxy in Node 22, set `NODE_USE_ENV_PROXY=1` so `fetch` uses `HTTPS_PROXY`.

## How it works

| Step | File | What it does |
|---|---|---|
| Load | `src/trade/league.ts` | Sleeper league, rosters, users, players, plus player values. Reads format (PPR, superflex, dynasty) from league settings. |
| Values | `src/trade/values.ts` | FantasyCalc public API, matched to Sleeper by `sleeperId`. Redraft or dynasty, 1QB or SF, PPR and team count all passed through. Cached 6 hours. |
| Lineup | `src/trade/lineup.ts` | Best legal lineup for Sleeper slots (QB, RB, WR, TE, FLEX, SUPER_FLEX, REC_FLEX, WRRB_FLEX). Team score = starters' value + a depth credit for the top 3 bench players per position (25%, 12%, 5%). IR/PUP/suspended players can't start. |
| Analysis | `src/trade/analysis.ts` | Per team: strength rank, positions below and above league average, and "surplus" players (valuable but barely needed). |
| Search | `src/trade/finder.ts` | Tries every 1-for-1, 2-for-1, 1-for-2 and 2-for-2 among each team's top 12 players. Keeps a trade only if both sides gain at least 150 value points and market fairness is at least 80%. Ranks by your gain plus a share of theirs, then removes near-duplicates. |
| Chat | `src/ai/` | Optional Gemini chat with tools including `league_overview`, `team_trade_profile`, `find_trades`, `evaluate_trade`. Off unless `GEMINI_API_KEY` is set. |

**Fairness.** Package values are combined as a 1.5-norm, so one star is worth more than two halves (two 4,000 players ≈ one 6,350 player). This models the "consolidation premium" managers expect.

## Guesses to tune with real leagues

- FantasyCalc as the value source (free, no key). Alternatives: KeepTradeCut (scrape only), Sleeper projections (weekly points, not trade value).
- Bench weights (25/12/5%), the 1.5 consolidation exponent, the 80% fairness floor and the 150-point noise floor.
- Values alone ignore schedule, bye weeks, playoff weeks, and very recent news. When projections load, trades are ranked on projected lineup points too: see [trade-analysis.md](trade-analysis.md).
- Draft picks and K/DEF are not traded yet.

## Plugging into the main chat

`makeTools({ ctx, myRosterId })` from `src/advisor/tools.ts` returns runnable tools; append them to the general league chat's tool list and add `TRADE_GUIDANCE` from `src/advisor/advisor.ts` to its system prompt. Then one assistant answers league questions and trade questions, in the app or by text.

## Can't do yet

Sleeper's public API is read-only, so trades can't be proposed from the app. The advisor writes a message to paste to the other manager and tells you to send the offer in Sleeper.
