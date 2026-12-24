# Bringing in the old scores

**Tested** with a JSON file. The old list is only read, never changed.

Do it once, when the server starts and the new store is still empty, in `guard.js`:

```js
if ((await guard.listAll()).length === 0) {
  const old = JSON.parse(readFileSync('data/scores.json', 'utf8')); // or a SELECT from the old table
  const done = await guard.importScores(old.map((r) => ({ name: r.name, score: r.score, at: r.date })));
  console.log('Old scores:', done.added, 'brought in,', done.hidden, 'hidden,', done.skipped.length, 'skipped');
}
```

- With accounts, also give `player`: the account id. Otherwise their old and new scores become two lines.
- `hidden`: with `keep: 'best'` only the best line of each name shows. If the old list showed every run, use `keep: 'all'` instead. Tell the user if any were hidden.
- `skipped`: rows whose score is not a number. Show them to the user.
- Bringing the same list in twice adds nothing.
- Change nothing in the old file or table. It is the way back if something goes wrong.

## The live list is a different list

The scores on the user's computer and on the live site are not the same. With the code above, the live server brings in **its own** old list when the new version first starts there. The fake scores come along with it. So after going live the user must also run `check` and `hide` there, on the live machine. Tell them, and write down the exact commands. Do not do it for them.

Several servers starting at once is fine: the same row is only added once.

## Checking them

`check` prints two lists. **Impossible**: past the limits, or needing more than a day of perfect play in one run. **Could not judge**: old scores with no timing. Only the best 10 of those are printed, with how long they would take at the least. A person has to look at them.
