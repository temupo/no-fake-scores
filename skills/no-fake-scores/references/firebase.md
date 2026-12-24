# Firebase

**Guidance only. Not tested on Firebase.** Run `attack/check-store.mjs` on the local emulator before trusting it.

The `apiKey` in the browser is meant to be public. The rules are what protect the data. `allow write: if true`, or `if request.auth != null`, lets a player write any score they like. Rules can check that a number is not over a maximum, but cannot know whether somebody really played.

## 1. Close the direct door

Firestore (`firestore.rules`):

```
match /scores/{id} {
  allow read: if true;
  allow write: if false;   // only the server writes, and server code is not held back by rules
}
match /nfs_runs/{id}  { allow read, write: if false; }
match /nfs_names/{id} { allow read, write: if false; }
match /nfs_hits/{id}  { allow read, write: if false; }
```

Look for a wider rule such as `match /{document=**}`: if any rule allows it, it is allowed. Realtime Database: `".write": false` on the scores, and no `true` above it, because a parent's yes wins.

Change the files only. **The user deploys rules.** Warn them: the moment these rules go live, the old game page can no longer save scores, so the new version must go live with them.

## 2. Put a server in between

Run the guard in a Cloud Function or any other server with the Admin SDK. Cloud Functions need a paid (pay as you go) plan at the time of writing. Tell the user before building on it. No server at all means no real protection: say so, and offer the rules with a maximum score as a small speed bump.

Write a store with the same functions as `memoryStore` in `run-guard.js`. Each of these must be **one** `db.runTransaction`, with all reads before all writes:

- `putRun`: read the run, stop with `false` if `rev` differs, else write it with `rev + 1`.
- `finishRun`: the same, and in that transaction also read the score document and write the new score only if it is better. Use `board + player + slot` as the document id (hashed), so a player has one line.
- `claimName`: read the name document, create it only if it is missing. For the most names per player, keep a counter document per owner in the same transaction.
- `giveName(key, from, to)`: change the owner only if it is still `from`, and give back the owner it has now.
- `setStatus`: copy how `memoryStore` does it, with `hiddenSlot`.
- `hit`: read the counter, start again when the time is up, else add one.

Names can hold `/`, so hash them before using them as document ids.

With Firebase accounts, `getPlayer` runs `verifyIdToken` on the token from the `authorization` header. Never trust a `uid` in the message. App Check makes scripts harder to run, but is not a replacement for any of this.

## 3. Test

Use the emulators. Set the emulator addresses in `run.env` and check the page connects to them too. Fill in `direct` in the config with a write from the browser's side.
