# Fantasy Assistant

Your fantasy football assistant for Sleeper, Yahoo and ESPN. Ask who to start, who to pick up,
whether a trade is fair, how your playoff schedule looks, or what to do this week. It answers
from your league's own scoring and rosters, and it can line up pickups, trades and lineup
changes that you confirm with a tap.

Ways in: the **iPhone app** in `mobile/` ([docs/ios.md](docs/ios.md)), the web chat (open your
server's address and "Add to Home Screen"), or texting through Twilio.

| Platform | Advice | Moves |
|---|---|---|
| Yahoo | Yes | **Yes**, sent to Yahoo after you confirm ([docs/yahoo.md](docs/yahoo.md)) |
| Sleeper | Yes | Lined up, then finished in the Sleeper app (its API is read-only) |
| ESPN | Yes | Lined up, then finished in the ESPN app (no public API, [docs/espn.md](docs/espn.md)) |

## What you can say

| Text | What happens |
|---|---|
| `standings`, `matchup`, `scores week 3` | League standings, your live matchup, every score |
| `my team`, `roster Mike` | A roster with injuries, FAAB and waiver position |
| `waivers WR`, `trending`, `who has Bijan` | Best free agents, hot pickups, who owns a player |
| `trades`, `trades for WR`, `trades with Mike`, `trade for Ja'Marr Chase` | Trades that improve **both** lineups and are close to fair by market value |
| `should I trade Chase for Bijan` | Verdict with each side's gain and fairness |
| `pick up Jaylen Warren drop Zay Jones` | Staged move, needs `YES <code>` |
| `offer Tee Higgins for Mark Andrews` | Staged trade, owner found automatically, needs `YES <code>` |
| `no` | Cancels the staged move |
| `Hall or Dike?`, `who should I start at flex` | Start/sit with this week's projections |
| `is my lineup right`, `set my lineup` | Best lineup and the swaps; "set" lines them up to confirm |
| `what should I do this week` | A short to-do: lineup fixes, injuries, the best pickup |
| `Golden is out, who replaces him` | The best bench or free-agent fill-in |
| `how much should I bid on Rachaad White` | A FAAB bid for your budget |
| `playoff schedule`, `scoring`, `can I still make trades` | Playoff weeks and byes, league rules, the deadline |
| `do it` | Lines up the last thing it suggested (still needs your confirm) |
| `switch to yahoo` | Changes league when you have more than one |
| everyday wording, like "any good receivers out there?" | Understood by keywords without AI; answered by the AI chat when a key is set |

**Moves are never made without you.** Every pickup, trade or lineup change shows a Confirm /
Cancel card (a 4-letter code by text) and expires in 10 minutes. On Yahoo a confirmed move is
sent to Yahoo, and only once you've turned on `YAHOO_LIVE_MOVES`; until then it's a dry run. On
Sleeper and ESPN the reply gives you a link to finish the move in their app.

## AI chat is optional

Everything above runs on plain rules, no AI and no API key. Add a free key and questions go to an
AI that can call the app's tools: look up rosters, standings, matchups, free agents, transactions
and trade values, run the trade finder, and line up pickups or trades (you still tap Confirm).

Models are tried in order, and a busy or rate-limited one hands off to the next:
1. Groq `qwen/qwen3.8-27b`, then Groq `llama-3.3-70b-versatile` (`GROQ_API_KEY`, free at [console.groq.com](https://console.groq.com/keys))
2. Gemini (`GEMINI_API_KEY`, free at [AI Studio](https://aistudio.google.com/apikey))
3. The built-in rules

No training needed: the model gets your league through tools, not memory.

### Tune the assistant

Its personality and rules live in [prompts/system.md](prompts/system.md). Edit it, push, and Render
redeploys with the new instructions. Placeholders like `{{team}}` and `{{week}}` are filled in for you.

## Run it on your computer

Needs Node 22.9 or newer.

```bash
npm install
cp .env.example .env        # fill in SLEEPER_USERNAME etc.
npm run cli                 # chat in the terminal exactly like texting
npm run cli -- "trades"     # one message, one reply
npm run dev                 # web app at http://localhost:8080 (needs APP_PASSWORD)
npm test
npm run eval                # 86 graded questions on a made-up league, see docs/eval.md
```

## Deploy

See [docs/hosting.md](docs/hosting.md). Short version: Render free web service from
`render.yaml`, secrets entered in Render's dashboard, Twilio number pointed at `https://<your-app>/sms`.

## Settings

All settings are environment variables; see [.env.example](.env.example). Secrets
(`TWILIO_AUTH_TOKEN`, `GROQ_API_KEY`, `GEMINI_API_KEY`, `APP_PASSWORD`, `YAHOO_CLIENT_SECRET`,
`YAHOO_REFRESH_TOKEN`, `ESPN_S2`, `ESPN_SWID`) go in your host's secret settings or a
local `.env` that git ignores, never in code.

## Layout

| Path | What it does |
|---|---|
| `src/sleeper/` | Read-only Sleeper API client and provider (league, rosters, matchups, players, trending) |
| `src/yahoo/` | Yahoo sign-in (OAuth), API client, and provider with moves |
| `src/espn/` | Read-only ESPN provider |
| `src/platform/` | Platform-neutral models, player id matching, loading and switching leagues |
| `src/assistant/` | Weekly advice: lineup, start/sit, rankings, waivers and bids, playoffs, rules, to-do |
| `src/insights/` | Projections and schedule data |
| `src/trade/` | Trade values (FantasyCalc), best-lineup math, trade finder and evaluator |
| `src/texting/` | Rule-based parser, the conversation engine with YES-code confirmations, league loader |
| `src/ai/` | Optional AI chat (Groq, Gemini) with fallbacks, and the tools it can call |
| `prompts/system.md` | The assistant's instructions, editable |
| `src/server/` | HTTP server: JSON API for the iPhone app, Yahoo sign-in, Twilio webhook, web chat, health check |
| `mobile/` | The iPhone app (Expo / React Native) |
| `eval/`, `test/world.ts` | The graded question sets and the made-up league they run on |
| `src/cli.ts` | Terminal version of the text conversation |

## Security

- `/sms` only accepts requests signed by Twilio and only answers `OWNER_PHONE`.
- The web app needs `APP_PASSWORD`; without it the web app is off.
- The iPhone app's API uses the same `APP_PASSWORD`; the app keeps it in the iPhone keychain.
- No tool, rule or AI can submit a move by itself. A move needs its code (the Confirm button),
  expires in 10 minutes, and only goes to the platform it was lined up for.
- Yahoo moves are a dry run unless `YAHOO_LIVE_MOVES=on`. Sleeper and ESPN moves become a link
  you finish in their app.
