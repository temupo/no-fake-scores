import { existsSync, readFileSync } from 'node:fs';
import { createGuard } from './kit/run-guard.mjs';
import { jsonStore } from './kit/store-json.mjs';
import { createScoreRoutes, toNode } from './kit/score-routes.mjs';
const fresh = !existsSync('data/guard.json');
export const guard = createGuard({
  store: jsonStore('data/guard.json'), better: 'lower', slackMs: 500,
  // game.js: 100 long at top speed 50 = 2 seconds at the very best. The score is in milliseconds.
  limits: { minScore: 2000, minMs: 2000, scoreIsTime: 1 },
});
if (fresh) await guard.importScores(Object.entries(JSON.parse(readFileSync('data/times.json', 'utf8'))).map(([name, score]) => ({ name, score })));
export const scores = toNode(createScoreRoutes(guard, { ip: 'direct' }));
