import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { cleanName, createGuard, memoryStore, nameKey, nameKeys } from '../skills/no-fake-scores/kit/run-guard.js';
import { jsonStore } from '../skills/no-fake-scores/kit/store-json.js';
import { d1Store, sqliteStore } from '../skills/no-fake-scores/kit/store-sql.js';
import { run as runNode } from './games.js';

const temp = mkdtempSync(join(tmpdir(), 'nfst-'));
const open = [];
after(() => { for (const db of open) db.close(); rmSync(temp, { recursive: true, force: true, maxRetries: 5 }); });
let n = 0;
const file = (end) => join(temp, `${n++}.${end}`);
const sqlite = () => { const db = new DatabaseSync(file('db')); open.push(db); return db; };

// A stand-in that behaves like Cloudflare D1: async, and a batch is all or nothing. Not the real D1.
function fakeD1() {
  const db = sqlite();
  const make = (sql, values = []) => ({ sql, values, bind: (...v) => make(sql, v) });
  return {
    prepare: (sql) => make(sql),
    async batch(list) {
      await new Promise((r) => setImmediate(r));
      db.exec('BEGIN');
      try {
        const out = list.map(({ sql, values }) => {
          const s = db.prepare(sql);
          if (/^\s*SELECT|RETURNING/i.test(sql)) return { results: s.all(...values), meta: { changes: 0 } };
          return { results: [], meta: { changes: Number(s.run(...values).changes) } };
        });
        db.exec('COMMIT');
        return out;
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}
const stores = { memory: () => memoryStore(), json: () => jsonStore(file('json')), sqlite: () => sqliteStore(sqlite()), 'd1 stand-in': () => d1Store(fakeD1()) };

// A guard with a clock the test controls. 10 points a second, plus 5 at the start.
function setup(store = memoryStore(), more = {}) {
  const clock = { t: 1_800_000_000_000, add(ms) { this.t += ms; } };
  const guard = createGuard({ store, now: () => clock.t, limits: { maxPerSecond: 10, startPoints: 5 }, ...more });
  const play = async (name, score, ms, extra = {}) => {
    const s = await guard.start(extra);
    clock.add(ms);
    return { s, r: await guard.finish({ run: s.run, key: s.key ?? extra.key, player: extra.player, name, score, ...extra }) };
  };
  return { guard, clock, play, names: async () => (await guard.top({ limit: 100 })).map((x) => `${x.name} ${x.score}`) };
}

for (const [kind, make] of Object.entries(stores)) {
  test(`${kind}: honest games, one-time runs, races, ownership`, async () => {
    const { guard, clock, play, names } = setup(make());
    const { s, r } = await play('Sam', 90, 10_000);
    assert.equal(r.status, 'saved');
    // Sent again after a lost answer: same answer, nothing added.
    const again = await guard.finish({ run: s.run, key: s.key, name: 'Sam', score: 100 });
    assert.equal(again.ok, true); assert.equal(again.repeat, true); assert.equal(again.score, 90);
    assert.deepEqual(await names(), ['Sam 90']);

    // 40 at the same moment with one run: exactly one counts.
    const one = await guard.start({ key: s.key });
    clock.add(20_000);
    const all = await Promise.all(Array.from({ length: 40 }, (_, i) => guard.finish({ run: one.run, key: s.key, name: 'Sam', score: 100 + i })));
    assert.equal(all.filter((x) => x.status === 'saved' && !x.repeat).length, 1);
    const winner = all.find((x) => x.status === 'saved' && !x.repeat).score;
    assert.deepEqual(await names(), [`Sam ${winner}`]);

    // A weaker game later does not lower the best.
    assert.equal((await play('Sam', 3, 5000, { key: s.key })).r.ok, true);
    assert.deepEqual(await names(), [`Sam ${winner}`]);

    // Somebody else: cannot use the name (any spelling of capitals or spaces) or the run, and can pick another name.
    const thief = await guard.start();
    clock.add(30_000);
    for (const name of ['Sam', 'SAM', ' s a m ', 'Sａm']) assert.equal((await guard.finish({ run: thief.run, key: thief.key, name, score: 250 })).status, 'name-taken');
    assert.equal((await guard.finish({ run: thief.run, key: thief.key, name: 'Kim', score: 250 })).status, 'saved');
    const mine = await guard.start({ key: s.key });
    clock.add(5000);
    assert.equal((await guard.finish({ run: mine.run, key: thief.key, name: 'Kim', score: 20 })).status, 'unknown-run');
    assert.deepEqual(await names(), ['Kim 250', `Sam ${winner}`]);
  });

  test(`${kind}: many people claim one name at once, only one gets it`, async () => {
    const { guard, clock } = setup(make());
    const runs = await Promise.all(Array.from({ length: 15 }, () => guard.start()));
    clock.add(10_000);
    const got = await Promise.all(runs.map((s, i) => guard.finish({ run: s.run, key: s.key, name: 'Zed', score: 50 + i })));
    assert.equal(got.filter((r) => r.status === 'saved').length, 1);
    assert.equal(got.filter((r) => r.status === 'name-taken').length, 14);
    assert.equal((await guard.top()).length, 1);
  });

  test(`${kind}: review, approve, hide and old lists never lose a row`, async () => {
    const { guard, play, names } = setup(make());
    const rows = [{ name: 'Old', score: 70 }, { name: 'Old', score: 20 }, { name: 'Cheat', score: 999999999 }, { name: 'Odd', score: 'lots' }];
    const done = await guard.importScores(rows);
    assert.equal(done.added, 3); assert.equal(done.skipped.length, 1);
    assert.equal((await guard.importScores(rows)).added, 0, 'bringing it in twice adds nothing');
    assert.deepEqual(await names(), ['Cheat 999999999', 'Old 70']);

    const { s, r } = await play('Fast', 160, 10_000); // a bit past the limit
    assert.equal(r.status, 'review'); assert.equal(r.ok, true);
    assert.ok(!(await names()).some((x) => x.startsWith('Fast')));
    const [waiting] = await guard.listAll('review');
    assert.match(waiting.reason, /faster than the game gives/);
    await play('Fast', 100, 10_000, { key: s.key });
    await guard.approve(waiting.id);
    assert.ok((await names()).includes('Fast 160'));
    assert.ok(!(await names()).includes('Fast 100'));

    const cheat = (await guard.listAll('public')).find((x) => x.name === 'Cheat');
    await guard.hide(cheat.id);
    assert.deepEqual(await names(), ['Fast 160', 'Old 70']);
    assert.equal((await guard.listAll()).length, 5, 'nothing was deleted');
    await guard.approve(cheat.id);
    assert.equal((await names())[0], 'Cheat 999999999');
  });

  test(`${kind}: lower is better`, async () => {
    const { guard, clock, names } = setup(make(), { better: 'lower', limits: { minScore: 20_000, minMs: 20_000, scoreIsTime: 1 } });
    const race = async (name, claimed, took, key) => {
      const s = await guard.start({ key });
      clock.add(took);
      return { key: key ?? s.key, r: await guard.finish({ run: s.run, key: key ?? s.key, name, score: claimed }) };
    };
    const a = await race('Ana', 31_200, 31_500);
    assert.equal(a.r.status, 'saved');
    await race('Ana', 40_000, 40_100, a.key);
    assert.deepEqual(await names(), ['Ana 31200']);
    await race('Ana', 29_000, 29_100, a.key);
    assert.deepEqual(await names(), ['Ana 29000']);
    assert.equal((await race('Bo', 1, 30_000)).r.status, 'refused');
    assert.equal((await race('Cy', 21_000, 300)).r.status, 'refused');
    assert.equal((await race('Di', 21_000, 60_000)).r.status, 'review', 'a slowed clock, or an honest pause');
    assert.deepEqual(await names(), ['Ana 29000']);
  });

  test(`${kind}: too many tries are slowed down, then allowed again`, async () => {
    const { guard, clock } = setup(make(), { rates: { startsPerMinute: 5, startsPerMinuteByIp: 8 } });
    const { key } = await guard.start({ ip: 'a' });
    const all = await Promise.all(Array.from({ length: 10 }, () => guard.start({ key, ip: 'b' })));
    assert.equal(all.filter((x) => x.ok).length, 4);
    clock.add(61_000);
    assert.equal((await guard.start({ key, ip: 'b' })).ok, true);
  });
}

test('sqlite: separate programs sharing one file still count a run once', async () => {
  const path = file('db');
  const db = new DatabaseSync(path); open.push(db);
  const guard = createGuard({ store: sqliteStore(db), limits: { maxPerSecond: 1000 } });
  const s = await guard.start();
  await new Promise((r) => setTimeout(r, 200));
  const kit = new URL('../skills/no-fake-scores/kit/', import.meta.url).href;
  const script = `
    const { createGuard } = await import(${JSON.stringify(kit + 'run-guard.js')});
    const { sqliteStore } = await import(${JSON.stringify(kit + 'store-sql.js')});
    const { DatabaseSync } = await import('node:sqlite');
    const guard = createGuard({ store: sqliteStore(new DatabaseSync(${JSON.stringify(path)})), limits: { maxPerSecond: 1000 } });
    const all = await Promise.all(Array.from({ length: 10 }, (_, i) => guard.finish({ run: '${s.run}', key: '${s.key}', name: 'P', score: 10 + i })));
    console.log(all.filter((r) => r.status === 'saved' && !r.repeat).length + '/' + all.filter((r) => r.ok).length);`;
  const out = await Promise.all(Array.from({ length: 5 }, () => runNode(temp, ['--input-type=module', '-e', script])));
  const lines = out.map((o) => o.out.match(/(\d+)\/(\d+)/));
  assert.ok(lines.every(Boolean), out.map((o) => o.out).join('\n'));
  assert.equal(lines.reduce((sum, m) => sum + Number(m[1]), 0), 1);
  assert.equal(lines.reduce((sum, m) => sum + Number(m[2]), 0), 50);
  assert.equal((await guard.top()).length, 1);
});

test('json: survives a restart, notices outside changes, never overwrites a damaged file', async () => {
  const path = file('json');
  const one = setup(jsonStore(path));
  const s = await one.guard.start();
  const two = setup(jsonStore(path)); // the server restarted in the middle of a game
  two.clock.add(10_000);
  assert.equal((await two.guard.finish({ run: s.run, key: s.key, name: 'Sam', score: 90 })).status, 'saved');
  assert.deepEqual(await one.names(), ['Sam 90']);
  writeFileSync(path, '{"runs":');
  assert.throws(() => jsonStore(path), /damaged/);
  assert.equal(readFileSync(path, 'utf8'), '{"runs":');
});

test('junk is refused and does not use up the run', async () => {
  const { guard, clock } = setup();
  const s = await guard.start();
  clock.add(100_000);
  for (const score of [-1, NaN, Infinity, -Infinity, '50', 12.5, 1e300, 2 ** 53, [50], { a: 1 }, null, undefined, true, 5n]) {
    assert.equal((await guard.finish({ run: s.run, key: s.key, name: 'J', score })).status, 'bad-score', String(score));
  }
  for (const run of [null, 5, {}, [], '', 'x'.repeat(5000), '__proto__', 'constructor']) assert.equal((await guard.finish({ run, key: s.key, name: 'J', score: 5 })).status, 'unknown-run');
  assert.equal((await guard.finish({ run: s.run, key: s.key, name: 'J', score: -0 })).score, 0);
  assert.equal((await guard.start({ board: 'other' })).status, 'bad-request');
});

test('honest players: pauses, slow connections, restarts, late starts, perfect games', async () => {
  const { guard, clock, play } = setup();
  assert.equal((await play('Pause', 100, 3 * 3_600_000)).r.status, 'saved', 'paused for three hours');
  assert.equal((await play('Perfect', 605, 60_000)).r.status, 'saved', 'the very best the game allows');
  assert.equal((await play('Laggy', 105, 9000)).r.status, 'saved', 'the start message took a second');
  assert.equal((await play('Zero', 0, 100)).r.status, 'saved', 'lost at once');
  const first = await guard.start();
  for (let i = 0; i < 20; i++) { clock.add(1500); assert.equal((await guard.start({ key: first.key })).ok, true); }
  // The start message only got through at the end. The server clock is no use, so a person decides.
  const late = await guard.start({ lateMs: 60_000 });
  assert.equal((await guard.finish({ run: late.run, key: late.key, name: 'Train', score: 500 })).status, 'review');
  // No name yet, or a name that is refused, does not lose the score.
  const s = await guard.start();
  clock.add(10_000);
  assert.equal((await guard.finish({ run: s.run, key: s.key, name: '  ', score: 50 })).status, 'name-needed');
  assert.equal((await guard.finish({ run: s.run, key: s.key, name: 'Nia', score: 50 })).status, 'saved');
});

test('the clock going backwards does not crash or refuse a slow, small score', async () => {
  const { guard, clock } = setup();
  const s = await guard.start();
  clock.add(-5000);
  assert.notEqual((await guard.finish({ run: s.run, key: s.key, name: 'Clock', score: 5 })).status, 'refused');
});

test('checkpoints: honest play passes, a sudden jump goes to review', async () => {
  const { guard, clock } = setup(undefined, { limits: { maxPerSecond: 10, startPoints: 5, checkpointEveryMs: 5000 } });
  const game = async (name, steps, last) => {
    const s = await guard.start();
    for (const [ms, score] of steps) { clock.add(ms); await guard.checkpoint({ run: s.run, key: s.key, score }); }
    return (await guard.finish({ run: s.run, key: s.key, name, score: last })).status;
  };
  assert.equal(await game('Fair', [[5000, 40], [5000, 95], [5000, 140]], 141), 'saved');
  assert.equal(await game('Lost', [[5000, 40], [25_000, 280]], 281), 'saved', 'a few checkpoints got lost');
  assert.equal(await game('Swap', [[5000, 40], [5000, 95], [10, 41]], 96), 'saved', 'an old one arrived late');
  assert.equal(await game('Jump', [[600_000, 0], [100, 5000]], 5000), 'review', 'waited ten minutes, then a huge jump');
  assert.equal(await game('Dump', [[600_000, 10]], 5000), 'review', 'everything at the very end');
});

test('levels, own rules and the "please check" line', async () => {
  const { play } = setup(undefined, { limits: { maxPerLevel: 100, minMsPerLevel: 5000, reviewOver: 900, extra: ({ score }) => score % 10 !== 0 && 'scores go up in tens' } });
  assert.equal((await play('A', 300, 16_000, { level: 3 })).r.status, 'saved');
  assert.equal((await play('B', 300, 16_000, { level: 1 })).r.status, 'review');
  assert.equal((await play('C', 1000, 100, { level: 50 })).r.status, 'refused');
  assert.equal((await play('D', 300, 16_000)).r.status, 'refused');
  assert.equal((await play('E', 305, 60_000, { level: 9 })).r.status, 'review');
  assert.equal((await play('F', 950, 90_000, { level: 12 })).r.status, 'review');
});

test('accounts: the server decides who is playing', async () => {
  const { guard, clock, names } = setup();
  const s = await guard.start({ player: 7 });
  assert.equal(s.key, undefined);
  clock.add(10_000);
  assert.equal((await guard.finish({ run: s.run, player: 8, name: 'Eve', score: 90 })).status, 'unknown-run');
  assert.equal((await guard.finish({ run: s.run, player: 7, name: 'Ada', score: 90 })).status, 'saved');
  assert.deepEqual(await names(), ['Ada 90']);
  assert.deepEqual(Object.keys((await guard.top())[0]), ['rank', 'name', 'score', 'at'], 'no ids on the public list');
});

test("keep: 'all' keeps every run once", async () => {
  const { guard, play, names } = setup(undefined, { keep: 'all' });
  const { s } = await play('Sam', 50, 10_000);
  await play('Sam', 30, 10_000, { key: s.key });
  await guard.finish({ run: s.run, key: s.key, name: 'Sam', score: 50 });
  assert.deepEqual(await names(), ['Sam 50', 'Sam 30']);
});

test('one browser cannot take endless names, one address cannot make endless players', async () => {
  const { guard, clock, names } = setup();
  const { key } = await guard.start();
  for (let i = 0; i < 30; i++) { const s = await guard.start({ key }); clock.add(3000); await guard.finish({ run: s.run, key, name: `bot${i}`, score: 5 }); }
  assert.equal((await names()).length, 10);
  const runs = [];
  for (let i = 0; i < 80; i++) runs.push(await guard.start({ ip: 'x' }));
  clock.add(3000);
  for (const [i, s] of runs.entries()) await guard.finish({ run: s.run, key: s.key, name: `new${i}`, score: 5, ip: 'x' });
  assert.equal((await names()).length, 50);
});

test('names are made safe without refusing normal ones', () => {
  assert.equal(cleanName('<img src=x onerror=alert(1)>', 60).includes('<'), false);
  assert.equal(cleanName('I <3 cats'), 'I ‹3 cats');
  for (const ok of ['Zoë', '田中さくら', 'José Nuñez', 'Mr. 99', '🐸 frog']) assert.equal(cleanName(ok), ok);
  assert.equal(cleanName("O'Neil"), 'O’Neil');
  assert.equal(cleanName('a\u202eb\u200bc\nd'), 'abc d');
  for (const empty of ['', '   ', '\u200b\u200b', '\u3164', null, 5, {}]) assert.equal(cleanName(empty), '');
  assert.equal([...cleanName('🐸'.repeat(50))].length, 20);
  assert.equal(nameKey('S A M'), nameKey('sam'));
});

test('a guard without real limits is refused', () => {
  const store = memoryStore();
  assert.throws(() => createGuard({ store }), /limits/);
  assert.throws(() => createGuard({ store, limits: {} }), /empty/);
  assert.throws(() => createGuard({ store, limits: { maxPerSec: 5 } }), /not a limit/);
  assert.throws(() => createGuard({ store, limits: { maxScore: '5' } }), /not filled in/);
});

test('review-scores.mjs: finds, backs up, hides, brings back, deletes nothing', async () => {
  const list = file('json');
  writeFileSync(join(temp, 'my-guard.mjs'), `
    import { createGuard } from ${JSON.stringify(new URL('../skills/no-fake-scores/kit/run-guard.js', import.meta.url).href)};
    import { jsonStore } from ${JSON.stringify(new URL('../skills/no-fake-scores/kit/store-json.js', import.meta.url).href)};
    export const guard = createGuard({ store: jsonStore(${JSON.stringify(list)}), limits: { maxScore: 1000 } });`);
  const { guard } = setup(jsonStore(list), { limits: { maxScore: 1000 } });
  await guard.importScores([{ name: 'Good', score: 900 }, { name: 'Bad', score: 5000 }]);
  const cli = (...args) => runNode(temp, [fileURLToPath(new URL('../skills/no-fake-scores/kit/review-scores.mjs', import.meta.url)), 'my-guard.mjs', ...args]);
  const before = readFileSync(list, 'utf8');
  const { out } = await cli('check');
  assert.match(out, /"Bad"/);
  assert.equal(readFileSync(list, 'utf8'), before, 'looking changes nothing');
  const id = out.match(/^(old-\w+) /m)[1];
  assert.match(out, /1 impossible/); assert.match(out, /Could not judge 1 old score:[^]*"Good"/, 'the other old score is shown, not called fine');
  assert.match((await cli('hide', id)).out, /now hidden/);
  const backup = readdirSync(temp).find((f) => f.startsWith(basename(list) + '-backup'));
  assert.equal(readFileSync(join(temp, backup), 'utf8'), before);
  assert.deepEqual((await guard.top()).map((r) => r.name), ['Good'], 'the running game sees it at once');
  assert.match((await cli('approve', id)).out, /now public/);
  const db = sqlite(); const s = sqliteStore(db); await s.list();
  const copy = file('db'); s.backup(copy); assert.ok(existsSync(copy));
});

// ---- fixes after the first outside try ----
for (const [kind, make] of Object.entries(stores)) {
  test(`${kind}: a returning player waits for the owner, a stranger cannot take an old name`, async () => {
    const { guard, clock, play, names } = setup(make());
    await guard.importScores([{ name: 'Mia', score: 70 }]);
    const stranger = await play('Mia', 95, 10_000);
    assert.equal(stranger.r.status, 'review'); assert.match(stranger.r.message, /old list/);
    const mia = await play('mia', 80, 10_000);
    assert.equal(mia.r.status, 'review', 'a better claim by a stranger does not push hers out');
    assert.deepEqual(await names(), ['Mia 70']);
    const held = await guard.listAll('review');
    assert.equal(held.length, 2); assert.match(held[0].reason, /Approve only if/);
    // Hidden first, approved after all: the name still goes to the right browser.
    const hers = held.find((r) => r.score === 80);
    await guard.hide(hers.id);
    await guard.approve(hers.id);
    assert.deepEqual(await names(), ['mia 80']);
    assert.equal((await play('Mia', 90, 10_000, { key: mia.s.key })).r.status, 'saved', 'the name is hers now');
    assert.equal((await play('Mia', 99, 10_000, { key: stranger.s.key })).r.status, 'name-taken');
    await assert.rejects(guard.approve(held.find((r) => r.score === 95).id), /belongs to another player/);
    clock.add(1);
    assert.deepEqual(await names(), ['Mia 90']);
  });
}

test('old scores without timing: impossible ones are found, the rest are never called fine', async () => {
  const { guard } = setup(undefined, { limits: { maxPerSecond: 12.5, startPoints: 25 } });
  await guard.importScores([{ name: 'HACKER', score: 999999999 }, { name: 'Leo', score: 388 }, { name: 'Maya', score: 90_000 }]);
  const { impossible, unsure } = await guard.suspicious();
  assert.deepEqual(impossible.map((r) => r.name), ['HACKER']); assert.match(impossible[0].reason, /days of perfect play/);
  assert.deepEqual(unsure.map((r) => r.name), ['Maya', 'Leo'], 'best first'); assert.match(unsure[0].reason, /2\.0 hours/);
  // Limits that say nothing about an old score: still not "fine".
  const other = setup(undefined, { limits: { minMs: 5000 } });
  await other.guard.importScores([{ name: 'HACKER', score: 999999999 }]);
  assert.equal((await other.guard.suspicious()).unsure.length, 1);
  // Scores the guard timed itself are neither.
  const timed = setup(); await timed.play('Sam', 50, 10_000);
  assert.deepEqual(await timed.guard.suspicious(), { impossible: [], unsure: [] });
  const race = setup(undefined, { better: 'lower', limits: { minScore: 2000 } });
  await race.guard.importScores([{ name: 'A', score: 5 }, { name: 'B', score: 2400 }]);
  const r = await race.guard.suspicious();
  assert.deepEqual([r.impossible[0].name, r.unsure[0].name], ['A', 'B']);
});

test('blank and default names belong to nobody', async () => {
  const { guard, play, names } = setup(undefined, { blankName: 'Mystery player' });
  const one = await play('', 90, 10_000);
  await play(undefined, 80, 10_000);
  await play('someone', 70, 10_000); await play('Someone', 60, 10_000);
  await play('', 40, 10_000, { key: one.s.key });
  assert.deepEqual(await names(), ['Mystery player 90', 'Mystery player 80', 'someone 70', 'Someone 60'], 'one line per browser');
  // A game that makes up a new default every time: never runs out of names.
  for (let i = 0; i < 25; i++) assert.equal((await play('Guest' + (1000 + i), 50 + i, 10_000, { key: one.s.key })).r.status, 'saved');
  assert.equal((await names()).length, 4);
  await guard.importScores([{ name: 'Player', score: 10 }, { name: 'Player', score: 9 }]);
  assert.equal((await names()).length, 6, 'old default names are different people');
  assert.equal((await play('Player', 20, 10_000)).r.status, 'saved', 'and are not held back');
  // Real names that only start like one are still owned.
  await play('Playera', 50, 10_000);
  assert.equal((await play('Playera', 50, 10_000)).r.status, 'name-taken');
});

test('review-scores.mjs: approving a returning player says they own the name, also when the score is lower', async () => {
  const list = file('json');
  const { guard, play } = setup(jsonStore(list));
  await guard.importScores([{ name: 'Mia', score: 70 }]);
  await play('Mia', 50, 10_000);
  const kit = new URL('../skills/no-fake-scores/kit/', import.meta.url).href;
  writeFileSync(join(temp, 'mia.mjs'), `import { createGuard } from '${kit}run-guard.js'; import { jsonStore } from '${kit}store-json.js';
    export const guard = createGuard({ store: jsonStore(${JSON.stringify(list)}), limits: { maxPerSecond: 10 } });`);
  const [held] = await guard.listAll('review');
  const { out } = await runNode(temp, [fileURLToPath(kit + 'review-scores.mjs'), 'mia.mjs', 'approve', held.id]);
  assert.match(out, /now owns the name "Mia"/); assert.match(out, /50 is not shown, because "Mia" already has a better one/);
  assert.doesNotMatch(out, /now hidden/);
});

test('running out of names says so', async () => {
  const { guard, play } = setup();
  const { key } = await guard.start();
  for (let i = 0; i < 10; i++) await play('Bot' + i, 5, 3000, { key });
  assert.equal((await play('Bot99', 5, 3000, { key })).r.status, 'too-many-names');
});

test('names that look the same are the same, names in other alphabets are fine', async () => {
  const { play } = setup();
  await play('racer', 50, 10_000);
  for (const twin of ['r\u0430cer', 'rac\u0435r', 'R\u0410CER', '\u0433acer'.replace('\u0433', 'r\u200b')]) assert.equal((await play(twin, 60, 10_000)).r.status, 'name-taken', twin);
  await play('MAX', 50, 10_000);
  assert.equal((await play('\u041c\u0410\u0425', 60, 10_000)).r.status, 'name-taken', 'wholly Russian letters, but it reads MAX');
  await play('Вова', 50, 10_000);
  assert.equal((await play('В\u006fва', 60, 10_000)).r.status, 'name-taken', 'the other way round');
  await play('boba', 50, 10_000); await play('Capa', 50, 10_000);
  for (const real of ['Анна', 'Иван', 'Мария', 'Борис', 'Νίκος', 'Ελένη', 'Արամ', 'DJ Вова', 'Sam и Иван', '田中さくら', 'محمد', 'दीपक', 'Łukasz', 'José', 'Şirin']) assert.equal((await play(real, 60, 10_000)).r.status, 'saved', real);
  assert.deepEqual(nameKeys('Иван'), ['иван']);
});

test('importScores says how many lines the best-only list hides', async () => {
  const rows = [{ name: 'A', score: 5 }, { name: 'A', score: 4 }, { name: 'B', score: 3 }];
  assert.equal((await setup().guard.importScores(rows)).hidden, 1);
  const all = setup(undefined, { keep: 'all' });
  assert.equal((await all.guard.importScores(rows)).hidden, 0);
  assert.equal((await all.names()).length, 3);
});

test('review-scores.mjs puts the backup beside the data, and never in a served folder', async () => {
  const { mkdirSync } = await import('node:fs');
  const base = join(temp, 'proj'); const web = join(base, 'public');
  mkdirSync(join(base, 'data'), { recursive: true }); mkdirSync(web);
  const kit = new URL('../skills/no-fake-scores/kit/', import.meta.url).href;
  const cli = fileURLToPath(kit + 'review-scores.mjs');
  const write = (name, store) => writeFileSync(join(base, name), `
    import { DatabaseSync } from 'node:sqlite';
    import { createGuard } from '${kit}run-guard.js'; import { jsonStore } from '${kit}store-json.js'; import { sqliteStore } from '${kit}store-sql.js';
    export const guard = createGuard({ store: ${store}, limits: { maxScore: 1000 } });
    await guard.importScores([{ name: 'Bad', score: 5000 }]);`);
  write('sql.mjs', `sqliteStore(new DatabaseSync(${JSON.stringify(join(base, 'data', 's.db'))}))`);
  write('bad.mjs', `jsonStore(${JSON.stringify(join(web, 's.json'))})`);
  const idOf = async (f) => (await runNode(web, [cli, '../' + f, 'check'])).out.match(/^(old-\w+) /m)[1];
  assert.match((await runNode(web, [cli, '../sql.mjs', 'hide', await idOf('sql.mjs')])).out, /now hidden/);
  assert.equal(readdirSync(join(base, 'data')).filter((f) => f.startsWith('s.db-backup')).length, 1);
  const no = await runNode(web, [cli, '../bad.mjs', 'hide', await idOf('bad.mjs')]);
  assert.equal(no.code, 2); assert.match(no.out, /folder the website serves/);
  assert.deepEqual(readdirSync(web), ['s.json']);
});
