# Trade analysis beyond market value

The trade finder used to rank trades on FantasyCalc values alone. It now also looks at what a
good manager looks at: projected lineup points, positional scarcity, both teams' needs, defense
vs position, the remaining and playoff schedule, injuries, byes and recent form. All free.

## What FantasyCalc does (public info, Dec 2026)

- **Values** come from millions of real trades scraped from Sleeper, Fleaflicker and MFL. An
  optimization fits one number per player so real trades balance, drops lopsided outlier trades,
  runs 1QB and superflex separately, then adjusts for PPR, TE premium and team count with
  regression. Recent trades weigh more. Values follow an exponential curve, so stars already
  carry a premium. Their calculator adds a small "waiver adjustment" for the roster spot a
  2-for-1 frees up.
- **fantasycalcAI / League Analyzer** needs a synced league and is not documented. Publicly it
  shows power rankings, team strengths and weaknesses, trade targets, waiver pickups and playoff
  odds, all built on those same trade values adjusted to the league's settings.
- So FantasyCalc is a market price. It doesn't know this league's lineups, schedule, byes,
  playoff weeks or this week's injuries. That's the gap this work fills.
- **Terms**: free for apps under 1,000 monthly users with visible attribution linking to
  fantasycalc.com near the data (added to the web app footer), only `GET /values/current`, cached
  at least 3 hours (we cache 6). Their data can't be used to build a substitute for their trade
  calculator; we use it as one input among several.

## Free data sources

| Data | Source | Notes |
|---|---|---|
| Weekly box scores | `api.sleeper.com/stats/nfl/{season}/{week}` | Same endpoint the Sleeper app uses. Has opponent, snaps, targets. |
| Weekly projections | `api.sleeper.com/projections/nfl/{season}/{week}` | Per-stat projections with opponent, so we score them with the league's own scoring settings. |
| NFL schedule | `api.sleeper.com/schedule/nfl/regular/{season}` | Byes and opponents. |
| Backup stats + schedule | nflverse GitHub release files | Used only if Sleeper's endpoints fail. Ids mapped with the DynastyProcess id table. |
| Market values | FantasyCalc `values/current` | Unchanged. |

`api.sleeper.com` is unofficial (not in Sleeper's documented API) but public and keyless. If
it breaks, the app falls back to nflverse and its own form-based estimate, and says so.

## How it works

| File | What it does |
|---|---|
| `src/insights/sources.ts` | Fetches the data above with memory + disk caches (finished weeks 12h, projections 3h). Never throws; missing sources become warnings. |
| `src/insights/scoring.ts` | League points = stats · scoring_settings (Sleeper uses the same keys for both). |
| `src/insights/model.ts` | Form (PPG, last 3, touches/targets, snap share, rank), defense vs position (points allowed per game, recent weeks weighted 1.5x, shrunk toward average), each player's projection for every remaining week (0 on byes, injury rules), replacement level from the actual free agents, positional scarcity, and each roster's best lineup per week with empty spots filled at waiver level. |
| `src/insights/trade.ts` | Compares both teams' weekly lineups before and after a trade. Playoff weeks count 1.5x for teams in or near a playoff spot. Each side's "edge" blends market value and projected points per week (value weight 25% in redraft, 75% in dynasty), converted to one unit with this league's own value-per-point ratio. |
| `src/trade/finder.ts` | Same search, now ranked on those edges when projections are loaded. Market fairness still filters out offers nobody would accept, and redraft trades that make the partner's lineup clearly worse are dropped. |
| `src/ai/insightTools.ts` | New chat tools: `player_outlook`, `defense_vs_position`, `schedule_strength`, `team_outlook`, `positional_scarcity`. `find_trades`, `evaluate_trade` and `league_overview` now include projected points. |
| `prompts/system.md` | Tells the assistant how to weigh lineup points, scarcity, needs, schedule, health, form and value, in that order. |

Projection rules when Sleeper has no projection for a player: a week Sleeper has published
(150+ players projected) means he isn't expected to play (0). An unpublished week uses
0.6 × season PPG + 0.4 × last-3 PPG, nudged by half the opponent's defense-vs-position factor,
with injury discounts (Out/IR = 0 now; IR/PUP/suspended 0 for 4 weeks then half; Doubtful 30%
and Questionable 85% this week).

## Guesses to tune

- Value weight (25% redraft / 75% dynasty), playoff weight 1.5x, the "in the race" cutoff (within
  one win of the last playoff spot), defense-vs-position shrinkage (2 games) and recency weight.
- Replacement level = the 3rd-best free agent at the position.
- K and DEF aren't modeled; they rarely move in trades.
