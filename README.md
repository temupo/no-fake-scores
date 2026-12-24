# no-fake-scores

A Claude Code skill that stops fake scores on your game's high score list.

You made a game. You added a high score list. Then someone called HACKER got 999,999,999 points.

They did not play your game. They opened the browser's tools and sent your server a number. Your server believed it.

Tell Claude "someone cheated on my leaderboard". It tries the cheats on your own game, shows you which ones work, fixes them, and tries again to prove it.

> **This stops made-up scores, not every cheater.** Someone who sends a believable score after waiting long enough, or who uses a bot, can still get in.

## What it does

1. **Looks** at how a score gets from your game to your list.
2. **Tries to cheat** on a copy of your game, on your computer. Your real list is not touched.
3. **Shows you a table** of which tricks worked.
4. **Fixes it.** The server hands out a one-time ticket when a game starts, watches its own clock, and checks the score is possible in your game. For puzzles and other games that always play out the same way, the server plays the moves again and counts the points itself.
5. **Tries again**, and checks that honest players still get in.
6. **Offers to hide** impossible scores that are already there. It asks first, makes a backup, and never deletes.

Here is part of the table from one of the practice games in this project:

```
Trick                                            Before    After
Send a made-up score straight to the server      WORKED    blocked
Finish impossibly fast                           WORKED    blocked
Send 20 scores from one game at the same moment  WORKED    blocked
Post a score as somebody else                    WORKED    blocked
Put code in the player name                      WORKED    blocked
Honest players get in                            OK        OK
```

## Install

In Claude Code:

```
/plugin marketplace add temupo/no-fake-scores
/plugin install no-fake-scores@no-fake-scores
```

Then say: "someone cheated on my leaderboard", or "is my high score list safe?"

## What about really good players?

A score that is a little too good is not thrown away. It goes on a private list, and you decide. Pausing, restarting, a slow connection and a perfect game are all fine.

## What it can't do

- **Stop someone who fakes slowly.** If your game can give 500 points in a minute, a cheater can wait a minute and send 500.
- **Stop bots.** If the server replays the moves, the moves must be real. But a program can make real moves.
- **Stop a slowed-down game** every time. In a race, it is often noticed and held for you to check.
- **Protect a game with no server.** If scores are only saved in each player's own browser, there is no shared list to protect.
- **Give a name back.** Without accounts, a name belongs to the browser that used it first. Clear the browser and the name is lost.
- **Know who had a name before.** Without accounts, a name from your old list is kept safe. The first new score under it waits until you say yes.
- **Tell you who cheated before.** It can find old scores that are impossible. It shows you the best of the others, but it cannot tell if those are real.
- **Put the fix online.** Claude changes the files. You publish them.

## What was tested

On Windows, with Node 26. Nothing else yet.

| | |
|---|---|
| Plain Node server, scores in a JSON file or SQLite | Tested |
| Three small practice games: a clicker, a puzzle with accounts, and a race where the lowest time wins | Tested, cheats before and after |
| Cloudflare D1 | Tested with a stand-in, not on Cloudflare |
| Express 5.3 (CommonJS) | Tested with the real package. Older versions are not |
| Next.js, Supabase, Firebase | Not tested. Written instructions for Claude to follow, and a checker it can run |

The practice games were written by Claude to be easy to cheat. Separate Claude agents also tried the skill on two games they had not seen: a catching game and a snake game. Before, 12 and 10 tricks worked. After, none did. That was counted with this skill's own attack script, and it can miss things. Your game will be different, so look at your own table.

You can run the tests yourself with `node --test`. They take about a minute.

## Is the cheating part safe?

The attack script only works on your own computer. It refuses every other address, and there is no switch to turn that off. It also stops if it sees that your game uses an online database. **Only use it on your own game.**

## Use it without Claude

The code is in `skills/no-fake-scores/kit`. It needs no packages. It needs Node 22.13 or newer. Start with the notes at the top of `run-guard.js`, and [node.md](skills/no-fake-scores/references/node.md).

## Good to know

Made with Claude. Not made by, or connected to, Anthropic.

## License

MIT
