import { existsSync, readFileSync } from 'node:fs';
import { createGuard } from './kit/run-guard.js';
import { jsonStore } from './kit/store-json.js';
const fresh = !existsSync('data/guard-scores.json');
export const guard = createGuard({
  store: jsonStore('data/guard-scores.json'),
  // game.js: one coin per 100 ms = 10 a second, plus 25 every 10 seconds = 2.5 a second. A gold coin can wait at the start.
  limits: { maxPerSecond: 12.5, startPoints: 25, checkpointEveryMs: 5000 },
});
if (fresh) await guard.importScores(JSON.parse(readFileSync('data/scores.json', 'utf8')));
