# Lair Cycle

**The champion builds. The community survives.**

A daily turn-based roguelike that runs as a Reddit Interactive Post (Devvit Web). Every day the community enters a five-room lair built by yesterday's champion. The top score at the daily close becomes the next Warden, builds tomorrow's lair in the Lair Forge, and sits out the day their lair runs.

PLAYER → CHAMPION → WARDEN → COMMUNITY CHALLENGE → NEW CHAMPION

## Playing

- **One scored run per account per day**, plus unlimited unranked practice runs.
- **Four classes**: Warrior (Shield Wall), Rogue (Shadow Strike), Mage (Arcane Blast), Cleric (Divine Heal). Each ability also has a trap-room use.
- **Five rooms**: Monster Den, Trap Gauntlet, Treasury, Elite Sanctum, and the boss (always last).
- **Turn-based combat with telegraphed intents**: every enemy shows its next move. Wind-ups always lead into a heavy attack, so Defend and Shield Wall matter. Inspect reveals the move pattern and grants +20% damage.
- **Trap Gauntlet**: a hidden 3x4 floor. "Danger sense" counts the traps among the plates you can reach; lanterns reveal rows.
- **Treasury**: open one chest. A sealed chest hides its contents until a lantern reveals it.
- **Secret passage**: spend a lantern to search a cleared room. A faint crack in the wall marks the right one.
- **Scoring (server-side)**: +50 normal kill, +100 elite, +300 boss, +100 secret, +20 per treasure, +250 completion, up to +200 for remaining HP. Ties: boss defeated, then remaining HP, then faster time.

## Daily cycle (UTC, configurable)

| Time | Phase |
| --- | --- |
| 00:00 | New lair opens, new post with a pinned results thread |
| 00:00–20:00 | Scored runs |
| 20:00 (+60 s grace) | Leaderboard closes, champion crowned and notified by private message |
| 20:00–23:00 | Champion builds tomorrow's lair in the Lair Forge |
| 23:00 | If nothing was submitted, a seeded fallback lair is generated in the champion's name |
| 24:00 | Next day activates |

A one-minute scheduler task advances the cycle, and every API request also advances it lazily, so a failed scheduler run never stalls the game. Every transition is guarded by an atomic Redis claim, so duplicate or overlapping executions cannot crown two champions, create two lairs, or double-award rewards.

### Subreddit settings

| Setting | Default | Purpose |
| --- | --- | --- |
| `closeHourUtc` | 20 | Leaderboard close hour |
| `deadlineHourUtc` | 23 | Warden deadline |
| `demoCycleMinutes` | 0 | Playtesting: run a whole "day" in N minutes (10–720) |
| `autoDailyPost` | true | Create a post for each new day |
| `testingTools` | false | Allow the moderator time skip outside playtest subreddits |

Moderator menu items: **Lair Cycle: new game post**, **Lair Cycle: run daily maintenance** (advances the cycle now; safe to repeat) and **Lair Cycle: skip to next phase (testing)**.

The time skip moves the installation's game clock to the next transition: leaderboard close, then the Forge deadline, then the next day (which gets its own "Day N" post). It always works in playtest subreddits (names ending in `_dev`) and elsewhere only when `testingTools` is on. The skip is permanent for that installation: its clock stays ahead of real time by the total skipped amount.

## Development

Requires Node 24+ and a Reddit developer account.

```sh
npm install
npm run login        # once
npm run dev          # devvit playtest (long-running; run it in your own terminal)
npm test             # type check + lint + unit/acceptance tests
npm run build        # production bundles
npm run deploy       # type check + lint + devvit upload
```

To watch a full cycle quickly while playtesting, set `demoCycleMinutes` to e.g. `20` in the app's subreddit settings: runs close after ~17 minutes, the champion forges for ~2.5 minutes, and the next day begins at minute 20.

## Architecture

```
src/shared/game/   Pure, deterministic game logic shared by server and client
  content.ts       Classes, monsters (move patterns), items, traps, themes, costs, limits
  engine.ts        Authoritative turn engine, scoring, sanitized client view
  bot.ts           Heuristic adventurer that plays from the client view (no hidden info)
  validate.ts      Draft parsing, budget/rule checks, simulation-based beatability check
  generator.ts     Seeded fallback lair generator (same rules as the Forge)
  schedule.ts      UTC cycle windows and phases
  titles.ts        Warden titles from measurable results
src/server/
  core/            Cycle state machine, runs, Forge, read models, community features
  routes/          Hono routes: /api/* for the web view, /internal/* for scheduler, triggers, menu
  devvit.ts        Binds core to Devvit (redis, settings, reddit, context)
  tests/           Engine, rules and acceptance tests (in-memory Redis, fake clock)
src/client/
  splash.tsx       Light inline launch screen for the feed
  game.tsx         Expanded game: menu, class select, lair, results, leaderboard, hall, how to play, Forge
  render/          Original pixel-art sprites (text grids) and the canvas scene renderer
  lib/             API client, server clock sync, synthesized sound effects
```

### Fairness and security

- The client only sends `(runId, expected turn, action)`. HP, damage, rewards, completion and score are computed on the server with a per-run RNG seed that never leaves the server. The view sent back hides untriggered traps, sealed chest contents and the secret location (only a visual clue).
- Identity always comes from the authenticated Devvit context.
- One scored run per account (`HSETNX` on the day's entrants), one completion record per account (`HSETNX` before any leaderboard or profile write), per-turn claims against double-submits, and per-user rate limits.
- The Warden cooldown is enforced on run creation, on every scored action, and at completion, so calling the endpoints directly does not help.
- Results after the close are rejected; finalization waits 60 seconds so in-flight runs settle, then freezes the day.
- Forge submissions are validated again on the server (shape, budget, room rules, reward limits, stat bounds, path through the traps, and 40 simulated runs that must show at least a 25% clear rate for the best class). The lair is locked with `HSETNX`, which also makes a last-second submission and the fallback generator mutually exclusive.
- Warden text (name, description) is sanitized and only shown inside the app; app-authored Reddit posts and comments never include it.

### Redis data model

| Key | Type | Contents |
| --- | --- | --- |
| `dc:days`, `dc:days:z` | hash, zset | Immutable day records (window, lair, Warden) and their order |
| `dc:daystate:{day}` | hash | `finalized`, `champion`, `titlesAwarded` |
| `dc:forge:{day}` | hash | Champion's draft and the locked lair for the next day |
| `dc:entrants:{day}`, `dc:completed:{day}` | hash | One scored run and one completion per account |
| `dc:lb:{day}`, `dc:lbinfo:{day}` | zset, hash | Leaderboard (packed score + tie-breakers) and entry details |
| `dc:stats:{day}`, `dc:ratings:{day}`, `dc:raters:{day}` | hash | Outcome counters, rating counts, one vote per account |
| `dc:run:{id}` | string | Run state (expires after 14 days scored, 2 days practice) |
| `dc:user:{id}` | hash | Profile counters (XP, victories, gold, titles, streak, championships) |
| `dc:hall`, `dc:hall:z` | hash, zset | Permanent Hall of Wardens entries |
| `dc:claims` | hash | One-time claims for scheduled work |

## Tests

`npm run test:unit` runs Node's test runner over `src/**/*.test.ts`:

- Engine: telegraphs, defend/heavy, skeleton reassembly, escape rules, phoenix revive, traps, pits, chest choice, sealed contents, secrets, determinism, full bot victories.
- Rules: budget, mandatory rooms, boss last, blocked paths, artifact/sealed/gold limits, misplaced monsters, deadly lairs, sanitizing, generator determinism and validity.
- Acceptance (in-memory Redis with a fake clock): full scored runs recorded server-side, ranking, champion selection, Forge (draft, validate, test run, submit, lock), Warden cooldown including forged direct calls, other players on the Warden's lair, next-day activation, fallback when the champion does not forge, history after rollover, and concurrency (racing actions, run starts, completions, votes, finalizations, submit vs. fallback, double activation).

Not covered by automated tests: rendering on actual Reddit desktop and mobile clients. Verify those with `npm run dev` (playtest).

## Devvit limitations and the alternatives used

- **No Redis sets or lists**: hashes and sorted sets are used instead.
- **Scheduler resolution is one minute**: transitions happen within about a minute, and requests also advance the cycle.
- **"Comment my result" posts as the player only after app approval**: during playtest Devvit posts it from the app or owner account. It is always an explicit button, replies to the pinned thread for score-only comments, and goes top-level only with a personal message.
- **Web fonts**: bundled OFL fonts (Silkscreen, Cinzel) instead of external CDNs.
- **Audio**: synthesized with WebAudio, starts after a tap, and can be switched off.

## Assets and licensing

All sprites are original pixel art defined in `src/client/render/sprites.ts`. Fonts are Silkscreen and Cinzel via `@fontsource` (SIL Open Font License 1.1). No third-party characters, artwork or logos are used.
