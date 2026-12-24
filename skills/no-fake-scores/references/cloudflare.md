# Cloudflare Workers with D1

**Partly tested:** `d1Store` passed every store test against a stand-in that behaves like D1. It was not run on Cloudflare or in `wrangler dev`.

```js
import { createGuard } from './kit/run-guard.js';
import { d1Store } from './kit/store-sql.js';
import { createScoreRoutes } from './kit/score-routes.js';

let handle;
export default {
  async fetch(request, env) {
    handle ??= createScoreRoutes(createGuard({ store: d1Store(env.DB), limits: { /* from the game code */ } }), { base: '/scores', ip: 'cf-connecting-ip' });
    return (await handle(request)) ?? env.ASSETS.fetch(request);
  },
};
```

- The tables make themselves on the first request. All start with `nfs_`.
- Do not use KV for scores or runs: two requests at once can both read the old value, so one run could count twice.
- `memoryStore` is wrong here: each place in the world has its own memory.
- Do not copy `store-json.js` or `review-scores.mjs`: they need Node. To review, call `guard.listAll('review')`, `guard.approve(id)` and `guard.hide(id)` from a route only the owner can open. `guard.suspicious()` gives `{ impossible, unsure }`. Before that, make a backup with the D1 export command.
- Replays use processor time. Keep `maxMoves` low enough for the plan's limit.
- Test with local data only (`wrangler dev`, never `--remote`). The attack script cannot see `--remote`, so check the command yourself.
