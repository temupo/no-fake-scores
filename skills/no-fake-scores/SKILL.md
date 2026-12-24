---
name: no-fake-scores
description: Finds and fixes cheating on a game's high score list or leaderboard. Tries the cheats on the user's own game on their computer, shows which worked, puts a tested score check on the server, tries again to prove it, and checks honest players still get in. Use when the user says "someone cheated on my leaderboard", "people are faking scores", "there's a 999999999 on my high scores", "someone hacked my game", "stop cheaters", "how do I stop fake scores", "is my leaderboard safe", or is adding a high score list, online leaderboard, best times or daily challenge ranking to a browser game.
---

# No fake scores

Everything the browser sends can be faked. Find how scores travel, try the cheats, fix them on the server, and prove it. The code is ready made and tested: copy it, do not write your own.

The user is probably a beginner. Use plain words and short sentences. Say "the server checks", not "server-side validation".

**Never:** attack anything except the user's own game on this computer, deploy, change live data or live database rules, or delete a score. The user does the live steps.

## 1. Find how a score gets on the list

Read the code. Write down:

- where the score is counted, where it is sent, what the server checks, where it is stored, how names are shown (`innerHTML` or `textContent`)
- **every** way in: each API route, a second old route, a Server Action, a database the browser writes to, a reset or admin route
- who the player is: an account, or just a typed name
- higher or lower is better, one line per player or every run

**Only `localStorage` and no server?** Then each player sees only their own list. There is nothing shared to protect. Say so and stop.

**Not a JavaScript server?** The kit does not fit. Explain what `run-guard.js` does and offer to write the same checks in their language, or a small Node server for scores.

## 2. Try the cheats

Copy `${CLAUDE_SKILL_DIR}/attack/` and `${CLAUDE_SKILL_DIR}/kit/` side by side into a folder the website does not serve. Copy `attack.config.example.mjs` to `attack.config.mjs` and fill it in from the code. Then:

```
node attack/attack.mjs attack/attack.config.mjs before
```

- Use `run`: it starts a throwaway copy of the project, so the real list is not touched. `cleanup` is second best.
- It refuses any address except this computer, and refuses if the project points to an online database. Do not work around that. Set up a local test database.
- `list` must give **all** rows, not the top ten. If "Honest players get in" is not OK, the config is wrong: fix it before believing the table.
- A trick that crashes the server counts as `WORKED`: one stranger could switch the game off. The script restarts the copy and carries on.
- `CHECK` means look yourself, then tell the user what you found.
- A secret or a signature in browser code is not protection: the key is in the browser too. Say so if you find one. A leaked real key must be replaced by the user, not only moved.

Show the user the table as it is, with one sentence: what would a cheater do with this?

## 3. Pick the strongest fix that fits

1. **The server plays it again** (`kit/replay.js`). For games where the same start and same moves always give the same result: puzzles, cards, 2048, sliding tiles, simple fixed-step arcade games. The browser sends its moves, not a score. Move the rules into one file both sides load, and replace every `Math.random()` and clock inside the rules. The browser needs `replay.js` too. Follow the worked example in [replay.md](references/replay.md).
2. **One-time run with the game's own limits** (`kit/run-guard.js`). For everything else: clickers, physics, action games, races. The server hands out a run at the start, uses its own clock, and checks the score is possible.
3. **Progress during the run.** Add `checkpointEveryMs` and `run.checkpoint(score)` to option 2 for games over a minute or so. It stops "wait an hour, then send a huge score".

Not choices: hiding code, scrambling, a signature made in the browser, only a maximum score.

Do not turn a physics game into a replay game just to use option 1. Tell the user which you picked and why in one or two sentences.

### Read the limits from the code

Never guess a limit. Find the numbers, do the sum, and put it in a comment:

```js
// game.js: one coin per 100 ms = 10 a second, plus 25 every 10 seconds = 2.5 a second. One gold coin can wait at the start.
limits: { maxPerSecond: 12.5, startPoints: 25 },
```

Count power-ups, combos, multipliers and bonuses at their **best possible**. If you cannot work it out, play the game's code with a perfect player, or set the limit loose and add `reviewOver`. Too loose lets some cheats by. Too tight hurts a real child who had their best game ever.

| Limit | Means |
|---|---|
| `maxPerSecond`, `startPoints` | Most points a second, plus points that can come at once |
| `maxScore`, `minScore` | Highest or lowest the game can give at all |
| `minMs` | Shortest possible run |
| `maxPerLevel`, `minMsPerLevel` | Send `level` with the score |
| `scoreIsTime` | The score is a time. `1` for milliseconds, `1000` for seconds |
| `maxHiddenMs` | Race games: how much longer the server clock may run than the claimed time before it goes to review. Default 10 seconds. Raise it if the race can be paused |
| `checkpointEveryMs` | How often the game reports progress |
| `reviewOver` | Possible but unlikely: hold for the owner to look at |
| `extra` | A function for the game's own rules. Give back a reason to hold the score |

A little past a limit goes to a private review list. More than 3 times past is refused. The other options are listed at the top of `createGuard`.

## 4. Put it in

Open only the page that fits: [Node and Express](references/node.md), [Next.js](references/nextjs.md), [Cloudflare](references/cloudflare.md), [Supabase](references/supabase.md), [Firebase](references/firebase.md). Each says at the top what was really tested. Pass that on to the user.

- Copy from `kit/`: `run-guard.js`, `score-routes.js`, one store (`store-sql.js` or `store-json.js`), `review-scores.mjs`, `replay.js` if used, and `score-client.js` for the browser. No packages to install. If `package.json` has no `"type": "module"`, rename the server files to `.mjs`, fix the imports between them, and load them with `import()` before the server starts listening. That makes your own file `guard.mjs`.
- Start the run when play begins. If the game can wait a moment, `await run.readyWithin(1500)` before its clock starts, so a slow connection never blocks play. Replay games need the seed first: if it does not come, let them play and say the score will not be saved. A restart is a new run.
- **Remove every old way in.** A new door is no use with the old one open.
- **Match how the list works today.** `keep` is `'best'` (one line per player) unless you say `'all'` (every run).
- Accounts: give `getPlayer`, which checks the login on the server. No accounts: the first browser to use a name keeps it. Read [names.md](references/names.md) for `name-taken`, blank names and old names.
- Does the game fill in a name for people who leave it empty? Set `blankName` to it: nobody can own that name, or random ones like Guest123.
- Set `ip` for their host, or the flood limits are weaker.
- Show names and messages with `textContent`.
- Old scores: bring them in with `importScores`, see [old-scores.md](references/old-scores.md). Keep the old file or table.

## 5. Try the cheats again

Keep `old` in the config, fill in `new`, and run it with `after`. The script tries both doors.

Show the before and after table. Everything should be `blocked` and honest players `OK`. If honest players are refused, that is worse than a cheater: loosen the limit. Then play one real game in the browser and see the score arrive, **on a copy of the project**, so no test score lands on the real list. Never edit the test to get a nicer table.

## 6. Offer to tidy the list

Fake scores that were already there are still there. Run `node review-scores.mjs ./guard.js check` (with the real paths, and `guard.mjs` if you named it that), show what it finds and why, and **ask**. Only after a yes: `hide <id>`. It makes a backup beside the score file first, and hiding can be undone with `approve <id>`. Nothing is ever deleted. Old scores have no timing, so it also lists the best ones it **could not judge**. Show those too, and never say the list is clean because of them.

This tidies the list on this computer. The live list is separate: the user has to bring in and tidy it there too ([old-scores.md](references/old-scores.md)). Never call a named player a cheater: say the score "is not possible with these rules".

Show them the `waiting` command: that is where held scores sit until they approve them.

## 7. Tell them, every time

Keep it short, in this order:

1. Was it safe? One sentence: "No. 10 of the tricks worked. Now none do."
2. What changed, in one or two sentences.
3. What **they** must do: put it live, tell players to refresh, tidy the live list. Without accounts and with an old list: approve returning players once.
4. This line:

> **This stops made-up scores, not every cheater.** Someone who slows the game down, uses a bot, or sends a believable score after waiting long enough can still get in.

Then offer the rest: which files changed, how limits were worked out, removing the `attack` folder and `.no-fake-scores`.
