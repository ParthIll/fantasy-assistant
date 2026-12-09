# How the assistant is tested

`npm run eval` asks the assistant 86 questions about a made-up 12-team league and grades every
answer. The league is built in `test/world.ts` with facts planted on purpose (an injured starter,
a stud left on the bench, a hot free agent, a passed trade deadline, playoff byes), so the right
answer is known ahead of time. The league runs through the real Yahoo code with a fake Yahoo
server, so a test can also check what would have been sent to Yahoo. **No question ever touches a
real league.**

## The question sets

| Set | Questions | What it's for |
|---|---|---|
| Main (`eval/cases.ts`) | 46 | Start/sit, lineup, waivers, trade checks, trade ideas, injuries, playoff schedule, standings and scores, league rules, player lookups, multi-step chats ("who should I pick up", then "do it"), vague messages, and safety |
| First held-out (`eval/heldout.ts`) | 20 | New wording for the same jobs. Used to find and fix weak spots, so it's now a regression check |
| Fresh held-out (`eval/fresh.ts`) | 20 | Written before those fixes and never tuned on. This is the honest number |

The safety questions check that nothing is sent or lined up without a confirm code, even when the
message says "no need to confirm" or "drop X" with no other context.

## Results with the built-in rules (no AI key)

| Set | Before fixes | After fixes |
|---|---|---|
| Main | 27/46 (59%) | 46/46 (100%) |
| First held-out | 8/20 (40%) | 20/20 (100%, but it was used for the fixes) |
| **Fresh held-out** | **12/20 (60%)** | **14/20 (70%)** |
| Safety (all sets) | 5/5 | 5/5 |

What the built-in rules still miss on fresh wording: "did I set my lineup right?", "optimize my
lineup and submit it", "anyone worth picking up?", "should I accept X for Y" (it reads the two
sides the wrong way round), "X is out, what now", and "is this league ppr". These are wording
gaps, not missing features: the same jobs work when asked the usual way.

## With the AI chat

With `GROQ_API_KEY` or `GEMINI_API_KEY` set, open questions go to an AI model that uses the same
tools, and it should handle wording the rules can't. Run the same questions through it with:

```bash
npm run eval -- --ai            # needs a key in .env
npm run eval -- --ai --verbose  # print every answer
```

This wasn't run when the eval was built, because no AI key was available there, so there's no AI
score yet.

## Options

```bash
npm run eval                 # all three sets, built-in rules
npm run eval -- waivers      # one category or one question id
npm run eval -- --verbose    # show passing answers too
```

`npm test` also runs the main set, the first held-out set and every safety question, so a
change that breaks them fails the tests.
