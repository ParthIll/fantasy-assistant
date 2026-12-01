// Try the assistant from a terminal, exactly as if you were texting it.
//
//   npm run cli                       interactive: type messages, get replies
//   npm run cli -- "standings"        one message, one reply
//
// Reads the same environment variables as the server (see .env.example).
// GEMINI_API_KEY is optional; without it, free-form questions get a help hint.
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { createAi } from "./ai/assistant.js";
import { loadConfig } from "./config.js";
import { Engine } from "./texting/engine.js";
import { MyLeague } from "./texting/league.js";

async function main() {
  const cfg = loadConfig();
  const league = new MyLeague({ username: cfg.sleeperUsername, leagueId: cfg.sleeperLeagueId, leagueName: cfg.sleeperLeagueName });
  const ai = createAi({ apiKey: cfg.geminiApiKey, model: cfg.geminiModel, state: () => { try { return league.current(); } catch { return null; } } });
  const engine = new Engine({ league: () => league.get(), refresh: () => league.get(true), ai });

  const oneShot = process.argv.slice(2).join(" ").trim();
  if (oneShot) return console.log(await engine.handle(oneShot));

  const s = await league.get();
  console.log(`Connected to ${s.ctx.settings.name} as ${s.myTeam?.name ?? cfg.sleeperUsername}. AI chat: ${ai ? "on (Gemini)" : "off"}. Ctrl+C to quit.`);
  const rl = createInterface({ input: stdin, output: stdout });
  for (;;) {
    const q = (await rl.question("\nyou> ")).trim();
    if (q) console.log(`\n${await engine.handle(q)}`);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
