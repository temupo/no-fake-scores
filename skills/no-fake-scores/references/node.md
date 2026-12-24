# Plain Node and Express

**Tested:** plain Node, both module styles, JSON file and SQLite. The real Express 5.3 too, in a CommonJS project, before and after `express.json()`. Older Express versions are untested.

`guard.js`, next to the server code (`guard.mjs` in a CommonJS project, with the kit files renamed too):

```js
import { DatabaseSync } from 'node:sqlite';
import { createGuard } from './kit/run-guard.js';
import { sqliteStore } from './kit/store-sql.js';

export const guard = createGuard({
  store: sqliteStore(new DatabaseSync('data/scores.db')),
  limits: { maxPerSecond: 12.5, startPoints: 25 }, // say in a comment where each number comes from
});
```

Or in a JSON file, for a small game with one server process:

```js
import { createGuard } from './kit/run-guard.js';
import { jsonStore } from './kit/store-json.js';

export const guard = createGuard({
  store: jsonStore('data/guard-scores.json'), // a NEW file, not the game's old one
  limits: { maxPerSecond: 12.5, startPoints: 25 },
});
```

Plain Node:

```js
const scores = toNode(createScoreRoutes(guard, { base: '/scores', ip: 'direct' }));
createServer(async (req, res) => {
  if (await scores(req, res)) return; // before anything else reads the request
  ...
```

Express. Best **before** `express.json()`: after it, long replays are also held to that limit (100 kB unless changed).

```js
app.use(toNode(createScoreRoutes(guard, { base: '/scores', ip: 'direct' })));
```

- `base` may be the old address, such as `/api/scores`, if you remove the old code there. Then `GET` on it still gives a list of `{ rank, name, score, at }`, and sending a score straight to it gets "405".
- A server that listens on `127.0.0.1` on the user's own computer: use `'direct'`. If it listens on `127.0.0.1` on a live machine, a proxy such as Nginx sits in front, so use that proxy's header.
- `ip: 'direct'` only when players connect straight to this server. Behind a host or proxy (Render, Railway, Fly, Nginx) that would lump all players together. Use the header that host documents, often `x-forwarded-for`.
- `jsonStore('data/scores.json')` is fine for one server process. With `cluster`, PM2 with several workers or two machines, use SQLite on one machine or a shared database.
- Some hosts wipe their disk on every deploy. Check before keeping scores in a file, and tell the user.
- `node:sqlite` needs Node 22.13 or newer. Older: use `jsonStore`.
- Make the browser able to load `score-client.js`: copy it into the public folder. Never serve the whole `kit` folder or the data folder, and never keep the score file inside the public folder.
