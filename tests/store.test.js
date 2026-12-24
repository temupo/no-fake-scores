import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { checkStore } from '../skills/no-fake-scores/attack/check-store.mjs';
import { memoryStore } from '../skills/no-fake-scores/kit/run-guard.js';
import { sqliteStore } from '../skills/no-fake-scores/kit/store-sql.js';

test('the store checker passes good stores', async () => {
  assert.equal(await checkStore(memoryStore()), true);
  const db = new DatabaseSync(':memory:');
  assert.equal(await checkStore(sqliteStore(db)), true);
  db.close();
});

test('the store checker catches unsafe stores', async () => {
  const later = () => new Promise((r) => setTimeout(r, 1));
  const broken = {
    'look first, write later': (s) => ({ ...s, async finishRun(id, rev, run, entry, h) { if (s.getRun(id).rev !== rev) return false; await later(); return s.finishRun(id, s.getRun(id).rev, run, entry, h); } }),
    'loser still saves': (s) => ({ ...s, finishRun(id, rev, run, entry, h) { const ok = s.finishRun(id, rev, run, entry, h); if (!ok) s.addOld(entry); return ok; } }),
    'last score wins': (s) => ({ ...s, finishRun: (id, rev, run, entry) => s.finishRun(id, rev, run, entry, false) }),
    'names not unique': (s) => ({ ...s, claimName: (key, owner) => owner }),
    'miscounts': (s) => { let n = 0; return { ...s, async hit(k, w, max) { const was = n; await later(); n = was + 1; return n <= max; } }; },
  };
  for (const [what, make] of Object.entries(broken)) await assert.rejects(checkStore(make(memoryStore())), /not safe/, what);
});
