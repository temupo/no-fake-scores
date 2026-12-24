// Did you write your own store (Supabase, Firebase, another database)? Run it through this first,
// on a LOCAL TEST database. It checks the promises run-guard.js relies on, and throws at the first broken one.
//
//   import { checkStore } from './check-store.mjs';
//   await checkStore(myStore);
//
// It adds rows on a list called "zztest-..." and names starting with "zztest".
import { randomId } from '../kit/run-guard.js';

export async function checkStore(store) {
  const must = (ok, what) => { if (!ok) throw new Error('This store is not safe to use: ' + what); };
  const board = 'zztest-' + randomId().slice(0, 8);
  const now = Date.now();
  const newRun = async () => {
    const run = { id: randomId(), seed: randomId(), owner: 'k:zztest', board, startedAt: now, late: false, status: 'open', last: null, flag: null, result: null };
    await store.createRun(run);
    return run;
  };
  const line = (player, score, status = 'public') => ({ id: randomId(), board, player, slot: status, name: 'zztest ' + player, score, ms: 1000, status, reason: null, at: now });
  const race = (n, go) => Promise.all(Array.from({ length: n }, (_, i) => go(i)));
  const list = (higher = true) => store.top(board, 50, higher);

  must((await store.getRun('zztest-none')) === null, 'getRun must give null for an unknown run');
  const a = await newRun();
  const got = await store.getRun(a.id);
  must(got?.run?.seed === a.seed && got.run.startedAt === now, 'getRun must give back { rev, run } as it was saved');
  must((await race(10, () => store.putRun(a.id, got.rev, { ...a, last: { score: 1, at: now } }))).filter((x) => x === true).length === 1, 'putRun let two changes through at once');

  const { rev } = await store.getRun(a.id);
  must((await store.finishRun(a.id, got.rev, a, line('early', 5), true)) === false, 'finishRun accepted an old version of the run');
  const wins = (await race(20, (i) => store.finishRun(a.id, rev, { ...a, status: 'used' }, line('racer' + i, 100 + i), true))).filter((x) => x === true).length;
  must(wins === 1, `one run was used ${wins} times at once`);
  must((await list()).length === 1, 'a losing request still saved its score');
  must((await store.getRun(a.id)).run.status === 'used', 'finishRun did not mark the run as used');

  const finish = async (entry, higher) => { const r = await newRun(); return store.finishRun(r.id, (await store.getRun(r.id)).rev, { ...r, status: 'used' }, entry, higher); };
  for (const s of [50, 80, 60]) must(await finish(line('high', s), true), 'finishRun must say true even when the old score was better');
  must((await list()).filter((r) => r.player === 'high').map((r) => Number(r.score)).join() === '80', 'the best (highest) score per player was not kept');
  for (const s of [50, 30, 60]) await finish(line('low', s), false);
  must((await list()).filter((r) => r.player === 'low').map((r) => Number(r.score)).join() === '30', 'the best (lowest) score per player was not kept');
  await finish(line('odd', 999, 'review'), true);
  must(!(await list()).some((r) => r.player === 'odd'), 'a held score is on the public list');
  const up = (await list(true)).map((r) => Number(r.score));
  const down = (await list(false)).map((r) => Number(r.score));
  must(up.every((s, i) => !i || s <= up[i - 1]) && down.every((s, i) => !i || s >= down[i - 1]), 'top is not sorted');

  const name = 'zztest' + randomId().slice(0, 8);
  const owners = await race(10, (i) => store.claimName(name, 'zztest-owner' + i, 10));
  must(new Set(owners).size === 1 && owners[0], 'two players got the same name');
  must((await store.nameOwner(name)) === owners[0], 'nameOwner does not know the owner');
  must((await store.nameOwner(name + 'x')) === null, 'nameOwner must give null for a free name');
  must((await store.giveName(name, 'zztest-wrong', 'zztest-new')) === owners[0], 'giveName took a name from the wrong owner');
  must((await store.giveName(name, owners[0], 'zztest-new')) === 'zztest-new' && (await store.nameOwner(name)) === 'zztest-new', 'giveName did not hand the name over');
  const allowed = await race(20, () => store.hit(name, 60_000, 7, now));
  must(allowed.filter(Boolean).length === 7, 'hit miscounts when many requests arrive at once');
  must(await store.hit(name, 60_000, 7, now + 61_000), 'hit does not start again after the time is up');
  return true;
}
