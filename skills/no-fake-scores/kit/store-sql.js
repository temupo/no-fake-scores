// Keeps the list in SQLite (built into Node 22.13+) or Cloudflare D1. Safe with many requests at once.
// Makes its own tables, all starting with nfs_. It does not touch your other tables.

import { hiddenSlot } from './run-guard.js';

const TABLES = [
  `CREATE TABLE IF NOT EXISTS nfs_runs (id TEXT PRIMARY KEY, rev INTEGER NOT NULL, mark TEXT, started_at INTEGER NOT NULL, data TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS nfs_runs_started ON nfs_runs (started_at)`,
  `CREATE TABLE IF NOT EXISTS nfs_scores (id TEXT PRIMARY KEY, board TEXT NOT NULL, player TEXT NOT NULL, slot TEXT NOT NULL,
     name TEXT NOT NULL, score REAL NOT NULL, ms REAL, status TEXT NOT NULL, reason TEXT, at INTEGER NOT NULL, UNIQUE (board, player, slot))`,
  `CREATE INDEX IF NOT EXISTS nfs_scores_top ON nfs_scores (board, status, score)`,
  `CREATE TABLE IF NOT EXISTS nfs_names (name_key TEXT PRIMARY KEY, owner TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS nfs_names_owner ON nfs_names (owner)`,
  `CREATE TABLE IF NOT EXISTS nfs_hits (key TEXT PRIMARY KEY, start INTEGER NOT NULL, n INTEGER NOT NULL)`,
];
const COLS = 'id, board, player, slot, name, score, ms, status, reason, at';
const vals = (e) => [e.id, e.board, e.player, e.slot, e.name, e.score, e.ms ?? null, e.status, e.reason ?? null, e.at];

// all(list of [sql, values]) runs everything as ONE all-or-nothing step and gives back [{ rows, changes }].
function sqlStore(all) {
  let ready;
  const run = async (list) => { await (ready ??= all(TABLES.map((sql) => [sql, []]))); return all(list); };
  const one = async (sql, ...values) => (await run([[sql, values]]))[0];
  const mark = () => globalThis.crypto.randomUUID();

  return {
    async createRun(r) { await one('INSERT INTO nfs_runs (id, rev, started_at, data) VALUES (?, 0, ?, ?)', r.id, r.startedAt, JSON.stringify(r)); },
    async getRun(id) {
      const row = (await one('SELECT rev, data FROM nfs_runs WHERE id = ?', id)).rows[0];
      return row ? { rev: Number(row.rev), run: JSON.parse(row.data) } : null;
    },
    async putRun(id, rev, r) {
      return (await one('UPDATE nfs_runs SET data = ?, rev = rev + 1 WHERE id = ? AND rev = ?', JSON.stringify(r), id, rev)).changes === 1;
    },
    async finishRun(id, rev, r, entry, higher) {
      const m = mark();
      const list = [['UPDATE nfs_runs SET data = ?, rev = rev + 1, mark = ? WHERE id = ? AND rev = ?', [JSON.stringify(r), m, id, rev]]];
      // The score only goes in if the line above really was the one that used up the run.
      if (entry) list.push([`INSERT INTO nfs_scores (${COLS}) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM nfs_runs WHERE id = ? AND mark = ?)
        ON CONFLICT (board, player, slot) DO UPDATE SET id = excluded.id, name = excluded.name, score = excluded.score, ms = excluded.ms, reason = excluded.reason, at = excluded.at
        WHERE excluded.score ${higher ? '>' : '<'} nfs_scores.score`, [...vals(entry), id, m]]);
      return (await run(list))[0].changes === 1;
    },
    async nameOwner(key) { return (await one('SELECT owner FROM nfs_names WHERE name_key = ?', key)).rows[0]?.owner ?? null; },
    async claimName(key, owner, max) {
      const done = await run([
        ['INSERT INTO nfs_names (name_key, owner) SELECT ?, ? WHERE (SELECT COUNT(*) FROM nfs_names WHERE owner = ?) < ? ON CONFLICT (name_key) DO NOTHING', [key, owner, owner, max]],
        ['SELECT owner FROM nfs_names WHERE name_key = ?', [key]],
      ]);
      return done[1].rows[0]?.owner ?? null;
    },
    async giveName(key, from, to) {
      await one('UPDATE nfs_names SET owner = ? WHERE name_key = ? AND owner = ?', to, key, from);
      return (await one('SELECT owner FROM nfs_names WHERE name_key = ?', key)).rows[0]?.owner ?? null;
    },
    async hit(key, windowMs, max, now) {
      const { rows } = await one(`INSERT INTO nfs_hits (key, start, n) VALUES (?, ?, 1) ON CONFLICT (key) DO UPDATE SET
        n = CASE WHEN start <= ? THEN 1 ELSE n + 1 END, start = CASE WHEN start <= ? THEN excluded.start ELSE start END RETURNING n`, key, now, now - windowMs, now - windowMs);
      return Number(rows[0].n) <= max;
    },
    async sweep(runsBefore, hitsBefore) {
      await run([['DELETE FROM nfs_runs WHERE started_at < ?', [runsBefore]], ['DELETE FROM nfs_hits WHERE start < ?', [hitsBefore]]]);
    },
    async top(board, limit, higher) {
      return (await one(`SELECT ${COLS} FROM nfs_scores WHERE board = ? AND status = 'public' ORDER BY score ${higher ? 'DESC' : 'ASC'}, at ASC LIMIT ?`, board, limit)).rows;
    },
    async list(status) {
      return (status ? await one(`SELECT ${COLS} FROM nfs_scores WHERE status = ? ORDER BY at`, status) : await one(`SELECT ${COLS} FROM nfs_scores ORDER BY at`)).rows;
    },
    async addOld(e) {
      return (await one(`INSERT INTO nfs_scores (${COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`, ...vals(e))).changes === 1;
    },
    async setStatus(id, status, reason, higher, keep) {
      const row = (await one(`SELECT ${COLS} FROM nfs_scores WHERE id = ?`, id)).rows[0];
      if (!row) return null;
      if (row.status === status) return row;
      const set = 'UPDATE nfs_scores SET status = ?, slot = ?, reason = ? WHERE id = ?';
      const list = [];
      let slot = status === 'public' ? id : hiddenSlot(row);
      if (status === 'public' && keep === 'best') {
        const other = (await one(`SELECT id, score FROM nfs_scores WHERE board = ? AND player = ? AND slot = 'public'`, row.board, row.player)).rows[0];
        const wins = other && (higher ? row.score > other.score : row.score < other.score);
        if (other && !wins) { status = 'hidden'; reason = 'this player already has a better score'; }
        else {
          slot = 'public';
          if (other) list.push([set, ['hidden', other.id, 'beaten by an approved score', other.id]]);
        }
      }
      await run([...list, [set, [status, slot, reason, id]]]);
      return (await one(`SELECT ${COLS} FROM nfs_scores WHERE id = ?`, id)).rows[0];
    },
  };
}

// db: new DatabaseSync('scores.db') from 'node:sqlite'
export function sqliteStore(db) {
  db.exec('PRAGMA busy_timeout = 5000');
  const cache = new Map();
  const prepare = (sql) => { if (!cache.has(sql)) cache.set(sql, db.prepare(sql)); return cache.get(sql); };
  const store = sqlStore((list) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const out = list.map(([sql, values]) => {
        if (/^\s*CREATE/i.test(sql)) { db.exec(sql); return { rows: [], changes: 0 }; }
        if (/^\s*SELECT|RETURNING/i.test(sql)) return { rows: prepare(sql).all(...values).map((r) => ({ ...r })), changes: 0 };
        return { rows: [], changes: Number(prepare(sql).run(...values).changes) };
      });
      db.exec('COMMIT');
      return out;
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  });
  store.file = db.prepare('PRAGMA database_list').all().find((d) => d.name === 'main')?.file || null;
  store.backup = (to) => { db.prepare('VACUUM INTO ?').run(to); };
  return store;
}

// db: env.DB from a Cloudflare Worker. D1 runs a batch as one all-or-nothing step.
export function d1Store(db) {
  return sqlStore(async (list) => {
    const done = await db.batch(list.map(([sql, values]) => (values.length ? db.prepare(sql).bind(...values) : db.prepare(sql))));
    return done.map((d) => ({ rows: d.results ?? [], changes: Number(d.meta?.changes ?? 0) }));
  });
}
