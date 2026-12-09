# ESPN setup

ESPN has no official public API. The assistant reads your league the same way ESPN's own website
does. It can give the same advice as on Yahoo (start/sit, waivers, trades, playoffs), but it
**can't make moves on ESPN**. When you confirm a move, it gives you a link to finish it in the
ESPN app with a tap or two.

## Settings

| Setting | Value |
|---|---|
| `ESPN_LEAGUE_ID` | the number after `leagueId=` in your league's web address |
| `ESPN_S2` | only for a private league, see below |
| `ESPN_SWID` | only for a private league, see below. Also how the assistant finds your team |
| `ESPN_TEAM` | optional: your team name, if the assistant picks the wrong team |
| `ESPN_SEASON` | optional: defaults to the current season |

Put them in Render's **Environment** as secrets.

## Getting `ESPN_S2` and `ESPN_SWID` (private leagues)

These are two cookies from a browser where you're signed in to ESPN. They work like a password
for your ESPN account, so keep them in your host's secret settings only.

1. On a computer, sign in at <https://fantasy.espn.com> in Chrome.
2. Open the developer tools (View, Developer, Developer Tools), then the **Application** tab,
   then **Cookies**, `https://fantasy.espn.com`.
3. Copy the value of `espn_s2` into `ESPN_S2`, and the value of `SWID` (including the curly
   braces) into `ESPN_SWID`.

They last for months. If ESPN starts saying no, sign in again and copy fresh ones.

## More than one league

You can set up Sleeper, Yahoo and ESPN together. Switch in the app's Settings, or text
"switch to espn". `DEFAULT_LEAGUE` (sleeper, yahoo or espn) picks which one opens first.
