# League connection and info lookup

First version of the league layer. Sleeper only for now; ESPN and Yahoo plug in later
by implementing `LeagueProvider` in `src/platform/types.ts`.

## Files

- `src/sleeper/client.ts`: raw, read-only Sleeper API calls (league, rosters, users, matchups,
  players, trending, user leagues). The 5 MB players map is cached for 24 hours on disk.
- `src/sleeper/types.ts`: Sleeper JSON shapes.
- `src/platform/types.ts`: platform-neutral League, Team, Player, Standing, Matchup and the
  `LeagueProvider` interface.
- `src/sleeper/provider.ts`: `SleeperProvider`, which turns Sleeper data into those models:
  standings, rosters by team or owner name, matchups with starter points, available players,
  player search with "who owns him", and your own team.
- `src/assistant/format.ts`: short plain-text output that also fits a text message.
- `src/ai/`: optional Gemini chat with tools over the provider and the trade engine.
- `src/cli.ts`: command line for trying it out.

## Try it

See the README. `npm run cli -- "standings"` answers one message like a text would.

## Guesses to confirm

- Standings tiebreak is points for after win percentage (Sleeper's default, assumed).
- "Available" ranks by Sleeper's `search_rank` (rough overall rank) with 24h trending adds,
  not weekly projections. Players on IR or suspended are left out unless asked for.
- Team name is the owner's Sleeper team name if set, else their display name.
- Sleeper's public API is read-only: no waiver claims or trades from here.
