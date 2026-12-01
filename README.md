# Fantasy Assistant

Message your fantasy football league. Ask about standings, matchups, rosters and the waiver wire,
get trade ideas that help both teams, and line up pickups and trades that you confirm with a tap.
The main way in is the built-in messaging app (open your app's address on your phone and use
"Add to Home Screen"). SMS through Twilio is optional. Sleeper first; ESPN and Yahoo later.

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
| everyday wording, like "any good receivers out there?" or "who should I start, Goff or Dak?" | Understood by keywords without AI; answered by Gemini when a key is set |

**Moves are never made without you.** Every pickup or trade shows a Confirm / Cancel card (a
4-letter code by SMS) and expires in 10 minutes. Sleeper's public API is read-only, so after you confirm, the reply gives you a link
to finish the move in the Sleeper app with a tap or two.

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
```

## Deploy

See [docs/hosting.md](docs/hosting.md). Short version: Render free web service from
`render.yaml`, secrets entered in Render's dashboard, Twilio number pointed at `https://<your-app>/sms`.

## Settings

All settings are environment variables; see [.env.example](.env.example). Secrets
(`TWILIO_AUTH_TOKEN`, `GROQ_API_KEY`, `GEMINI_API_KEY`, `APP_PASSWORD`) go in your host's secret settings or a
local `.env` that git ignores, never in code.

## Layout

| Path | What it does |
|---|---|
| `src/sleeper/` | Read-only Sleeper API client and provider (league, rosters, matchups, players, trending) |
| `src/platform/types.ts` | Platform-neutral models so ESPN/Yahoo can plug in later |
| `src/trade/` | Trade values (FantasyCalc), best-lineup math, trade finder and evaluator |
| `src/texting/` | Rule-based parser, the conversation engine with YES-code confirmations, league loader |
| `src/ai/` | Optional AI chat (Groq, Gemini) with fallbacks, and the tools it can call |
| `prompts/system.md` | The assistant's instructions, editable |
| `src/server/` | HTTP server: Twilio webhook with signature check, web chat app, health check |
| `src/cli.ts` | Terminal version of the text conversation |

## Security

- `/sms` only accepts requests signed by Twilio and only answers `OWNER_PHONE`.
- The web app needs `APP_PASSWORD`; without it the web app is off.
- No tool, rule or AI can submit a move. Confirmed moves become a link you finish in Sleeper.
