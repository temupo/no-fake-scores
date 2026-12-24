import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGuard, memoryStore } from '../skills/no-fake-scores/kit/run-guard.js';
import { playGame, playSteps, replayStepsWith, replayWith, seededRandom } from '../skills/no-fake-scores/kit/replay.js';
import { rules } from './games/number-pick/public/rules.js';

test('the same seed gives the same numbers, spread out evenly', () => {
  const [a, b, c] = [seededRandom('x'), seededRandom('x'), seededRandom('y')];
  const list = Array.from({ length: 10_000 }, a);
  assert.deepEqual(list, Array.from({ length: 10_000 }, b));
  assert.notEqual(list[0], c());
  assert.ok(list.every((x) => x >= 0 && x < 1));
  const tenth = Array(10).fill(0); for (const x of list) tenth[Math.floor(x * 10)]++;
  assert.ok(tenth.every((x) => x > 850 && x < 1150), tenth.join());
});

test('the server works the score out itself', async () => {
  const guard = createGuard({ store: memoryStore(), replay: replayWith(rules, { maxMoves: 30 }) });
  const fresh = async (player) => { const s = await guard.start({ player }); return { s, send: (moves, score) => guard.finish({ run: s.run, player, name: 'P' + player, moves, score }) }; };
  const play = (seed) => { const g = playGame(rules, seed); while (!g.over) g.move(g.state.piles.findIndex((p) => p.length)); return g; };

  const a = await fresh(1);
  const game = play(a.s.seed);
  const r = await a.send(game.moves, 999_999_999);
  assert.equal(r.status, 'saved'); assert.equal(r.score, game.score);

  for (const bad of [undefined, 'x', {}, [], [0, 0], [9], [0, 0, 0, 0, 0, 0], [...game.moves, 0], ['0'], [null], Array(1e5).fill(0)]) {
    assert.equal((await (await fresh(2)).send(bad, 500)).status, 'refused', JSON.stringify(bad)?.slice(0, 50));
  }
  // Moves from another game give that game's numbers, not the ones you saw.
  const b = await fresh(3);
  assert.equal((await b.send(game.moves)).score, play(b.s.seed).score);
});

test('games that move by themselves replay step by step, and take real time', async () => {
  // A dot runs right; "up" lifts it. Coins sit at random heights.
  const run = {
    setup: () => ({ x: 0, y: 0, coins: 0, coin: 3 }),
    move(s, input, random) { s.x++; s.y = Math.max(0, s.y + (input === 'up' ? 1 : -1)); if (s.x % 10 === 0) { if (Math.abs(s.y - s.coin) < 3) s.coins++; s.coin = Math.floor(random() * 10); } },
    score: (s) => s.coins, over: (s) => s.x >= 600,
  };
  const clock = { t: 1e12 };
  const guard = createGuard({ store: memoryStore(), now: () => clock.t, replay: replayStepsWith(run, { maxSteps: 600, stepMs: 1000 / 60 }) });
  const play = (seed) => { const g = playSteps(run, seed); while (!g.over) { const want = g.state.y < g.state.coin ? 'up' : null; if (want !== g.inputs.at(-1)?.[1]) g.input(want); g.step(); } return g; };
  const s = await guard.start({ player: 1 });
  const g = play(s.seed);
  assert.ok(g.score > 20);
  clock.t += 10_000;
  const r = await guard.finish({ run: s.run, player: 1, name: 'A', moves: { steps: g.steps, inputs: g.inputs } });
  assert.equal(r.status, 'saved'); assert.equal(r.score, g.score);

  const fast = await guard.start({ player: 2 });
  const h = play(fast.seed);
  assert.equal((await guard.finish({ run: fast.run, player: 2, name: 'B', moves: { steps: h.steps, inputs: h.inputs } })).status, 'refused', 'ten seconds of play in no time');
  for (const moves of [{ steps: 601, inputs: [] }, { steps: 1e9, inputs: [] }, { steps: 10, inputs: [[5, 'up'], [2, null]] }, { steps: -1, inputs: [] }, { steps: 5 }, { steps: 5, inputs: [null] }]) {
    const x = await guard.start({ player: 3 }); clock.t += 60_000;
    assert.equal((await guard.finish({ run: x.run, player: 3, name: 'C', moves })).status, 'refused', JSON.stringify(moves));
  }
});

test('a step can get shorter as the game goes on, and the time still has to be real', async () => {
  const rules = { setup: () => ({ n: 0 }), move: (s) => { s.n++; }, score: (s) => s.n, over: (s) => s.n >= 100, stepMs: (s) => Math.max(60, 154 - s.n) };
  let sum = 0; for (let n = 0; n < 100; n++) sum += Math.max(60, 154 - n);
  const g = playSteps(rules, 'x'); while (g.step()); assert.equal(g.ms, sum);
  assert.deepEqual(replayStepsWith(rules)({ seed: 'x', moves: { steps: 100, inputs: [] } }), { score: 100, ms: sum });
  assert.equal(replayStepsWith(rules, { stepMs: 10 })({ seed: 'x', moves: { steps: 100, inputs: [] } }).ms, 1000);
  for (const stepMs of [() => NaN, () => -5, () => '60', () => Infinity]) assert.throws(() => replayStepsWith(rules, { stepMs })({ seed: 'x', moves: { steps: 5, inputs: [] } }), /stepMs/);
  const clock = { t: 1e12 };
  const guard = createGuard({ store: memoryStore(), now: () => clock.t, replay: replayStepsWith(rules) });
  for (const [wait, want] of [[sum, 'saved'], [sum / 10, 'refused']]) {
    const s = await guard.start({ player: 1 }); clock.t += wait;
    assert.equal((await guard.finish({ run: s.run, player: 1, name: 'A', moves: { steps: 100, inputs: [] } })).status, want);
  }
});

test('a replay cannot keep the server busy', () => {
  const busy = { setup: () => ({ n: 0 }), move: (s) => { s.n++; const end = Date.now() + 5; while (Date.now() < end); }, score: (s) => s.n };
  for (const go of [() => replayStepsWith(busy, { maxWorkMs: 100 })({ seed: 'x', moves: { steps: 100_000, inputs: [] } }), () => replayWith(busy, { maxWorkMs: 100 })({ seed: 'x', moves: Array(5000).fill(0) })]) {
    const t = Date.now(); assert.throws(go, /too long/); assert.ok(Date.now() - t < 1500);
  }
});
