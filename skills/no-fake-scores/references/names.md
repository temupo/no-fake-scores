# Names without accounts

**Tested.** With accounts none of this applies: the server knows who is playing.

The first browser to use a name keeps it. Capitals, spaces and look-alike letters from Russian, Greek and Armenian do not make a new name. One browser can own 10 names (`maxNamesPerBrowser`).

## The name is taken

The run is not lost. Ask for another name and send the same run again:

```js
let answer = await run.finish({ score, name });
while (['name-taken', 'name-needed', 'too-many-names'].includes(answer.status)) {
  name = await askForName(answer.message); // the game's own name box, message shown with textContent
  if (!name) break;                        // the player gave up
  answer = await run.finish({ score, name });
}
message.textContent = answer.message;
```

## Blank and default names

Many games do `name || 'someone'`. Set `blankName: 'someone'` in `createGuard`. Nobody can own that name. Every browser gets its own line under it.

The same goes for Player, Guest, Anonymous, Unknown and similar, also with a number behind them, such as Player42. Does the game make up other names, such as "Racer 7"? Add `sharedNames: ['Racer']`. Two people can then both be "Racer 7", so tell the user.

## Names from the old list

Nobody can prove that an old name is theirs, so these names are reserved. The first new score under "Mia" goes to the review list, for the real Mia and for a stranger alike. When the owner runs `approve <id>`, that browser owns the name from then on. The player sees a message about it, or can pick another name.

**Tell the user this.** They will have to approve returning players once. They can ask a friend "was that you?" before saying yes.
