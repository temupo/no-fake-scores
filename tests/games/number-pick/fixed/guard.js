import { DatabaseSync } from 'node:sqlite';
import { createGuard } from './kit/run-guard.js';
import { sqliteStore } from './kit/store-sql.js';
import { replayWith } from './kit/replay.js';
import { rules } from './public/rules.js';
export const db = new DatabaseSync('data/game.db');
export const guard = createGuard({ store: sqliteStore(db), replay: replayWith(rules, { maxMoves: 30 }) });
