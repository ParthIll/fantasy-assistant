# Yahoo setup

Yahoo is the one platform with an official API that can make moves: waiver claims, add/drops,
trade offers and lineup changes. The assistant still never makes one on its own. Every move is
staged with a 4-letter code, shows up as a Confirm card in the app (or "YES ABCD" by text), and
expires in 10 minutes.

## 1. Create a Yahoo developer app (once, about 5 minutes)

1. Go to <https://developer.yahoo.com/apps/create/> and sign in with the Yahoo account that's in
   your league.
2. Fill in:
   - **Application name:** anything, e.g. "My fantasy assistant"
   - **Application type:** Web Application
   - **Redirect URI(s):** `https://<your-app>.onrender.com/auth/yahoo/callback`
     (your server's address, the same as `PUBLIC_URL`, plus `/auth/yahoo/callback`)
   - **API permissions:** Fantasy Sports, **Read/Write**. (Read alone works for advice but
     every move will fail.)
3. Create it. Yahoo shows a **Client ID** and a **Client Secret**.

## 2. Add the settings to your server

In Render: your service, **Environment**, add these as secrets. Never put them in the code.

| Setting | Value |
|---|---|
| `YAHOO_CLIENT_ID` | the Client ID from step 1 |
| `YAHOO_CLIENT_SECRET` | the Client Secret from step 1 |
| `PUBLIC_URL` | your server address, no trailing slash |
| `YAHOO_LEAGUE_NAME` or `YAHOO_LEAGUE_ID` | optional, only if you're in more than one Yahoo league |
| `YAHOO_LIVE_MOVES` | leave it unset at first (see step 4) |

Render redeploys by itself after you save.

## 3. Connect your Yahoo account

In the iPhone app: **Settings**, **Connect Yahoo**. Yahoo asks you to allow access, then shows a
"Yahoo connected" page. That page also shows a long token. Render's free plan wipes its disk on
each redeploy, so copy that token into a secret called `YAHOO_REFRESH_TOKEN` to stay connected.
Treat it like a password.

No `PUBLIC_URL`? Yahoo will show you a code instead, and the app has a box to paste it in.

## 4. Turn on real moves when you're ready

Out of the box, Yahoo moves are a **dry run**: you go through the whole Confirm flow and the
assistant tells you exactly what it would have sent, but nothing reaches Yahoo. Try a pickup or
a lineup change that way first.

When you're happy with it, add `YAHOO_LIVE_MOVES=on`. From then on, a confirmed move is sent to
Yahoo for real. Waiver claims go into Yahoo's normal waiver process; trade offers go to the
other manager, who still has to accept; lineup changes apply to the week you confirmed.

## What it can do on Yahoo

- Read: league settings and scoring, rosters, standings, matchups, free agents, transactions.
- Move (after Confirm): add, drop, add/drop, waiver claims with a FAAB bid, trade offers with a
  note, and lineup changes for a given week.
- It won't: accept or reject trades sent to you, vote on trades, or change league settings.
