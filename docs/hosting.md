# Hosting plan

Goal: free or nearly free, always reachable by Twilio, secrets kept out of code.

## Recommended: Render free web service

1. Push this repo to GitHub.
2. In [Render](https://dashboard.render.com): **New > Blueprint**, choose the repo. It reads `render.yaml`.
3. When Render asks for the secret values, enter them there (Dashboard > your service > **Environment**):
   - `APP_PASSWORD`: any long password for the web app
   - `PUBLIC_URL`: the service URL Render shows, like `https://fantasy-assistant.onrender.com`
   - `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`: [Twilio Console](https://console.twilio.com) home page, Account info
   - `TWILIO_PHONE_NUMBER`: your Twilio number, `+1...`
   - `OWNER_PHONE`: your own cell, `+1...`
   - `GEMINI_API_KEY`: optional, from [AI Studio](https://aistudio.google.com/apikey)
4. In Twilio: **Phone Numbers > Manage > Active numbers >** your number **> Messaging >
   A message comes in**: Webhook, `https://<your-app>.onrender.com/sms`, HTTP POST.
5. Text `help` to your Twilio number.

**Free-tier catch:** Render's free services sleep after about 15 minutes idle and take up to a
minute to wake. Twilio gives up after 15 seconds, so the first text after a quiet spell can go
unanswered. Fix for free: a monitor such as cron-job.org or UptimeRobot hitting
`https://<your-app>.onrender.com/health` every 10 minutes keeps it awake (one always-on free
service fits in Render's monthly free hours). Or pay for Render's smallest always-on plan.

## Costs

| Piece | Cost |
|---|---|
| Render free web service | $0 (sleeps when idle, see above) |
| Sleeper API, FantasyCalc values | $0, no keys |
| Gemini free tier | $0 with daily limits; optional |
| Twilio | Trial credit to start (texts only your verified number). After upgrading: about $1 a month for a number plus under a cent per text, and a one-time US carrier registration (A2P 10DLC) for a local number |

## Alternatives

- **Your own computer** with a tunnel (Cloudflare Tunnel): free and always fast, but only while the computer is on.
- **Railway / Fly.io**: no sleeping, small monthly cost.

## Not stored

Pending moves live in memory and expire in 10 minutes, so a restart only drops a move you
hadn't confirmed yet. The Sleeper players list (about 5 MB) is re-downloaded at most once a day.
