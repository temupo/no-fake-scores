// For games where the same start and the same moves always give the same result.
// The browser sends its MOVES, the server plays them again and works out the score itself.
//
// Put the game's rules in ONE file that both the browser and the server load:
//   export const rules = {
//     setup(random)            -> the starting state
//     move(state, move, random) -> changes the state; THROW if the move is not allowed
//     score(state)             -> the score
//     over(state)              -> true when the game has ended (optional)
//     mustEnd: true            -> only finished games count (optional)
//   }
// Inside the rules use `random()`, never Math.random(), Date or the screen size.
// Math.sin, Math.pow and friends can differ a tiny bit between browsers: avoid them or round the result.

// Random numbers that are the same every time for the same seed.
export function seededRandom(seed) {
  let h = 2166136261;
  for (const c of String(seed)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Turn by turn games: puzzles, cards, 2048, sliding tiles.
// Browser: const game = playGame(rules, seed); game.move('left'); ... send game.moves
export function playGame(rules, seed) {
  const random = seededRandom(seed);
  const state = rules.setup(random);
  const moves = [];
  return {
    state, moves,
    move(m) {
      if (rules.over?.(state)) throw new Error('the game is already over');
      rules.move(state, m, random);
      moves.push(structuredClone(m));
    },
    get score() { return rules.score(state); },
    get over() { return !!rules.over?.(state); },
  };
}

// The server must not get stuck on one replay. Checked between moves: a loop INSIDE a move that never ends cannot
// be stopped, so never loop on a number that comes from the player.
function workLimit(maxWorkMs) {
  const end = Date.now() + maxWorkMs;
  return () => { if (Date.now() > end) throw new Error('the replay took the server too long'); };
}

// Server: createGuard({ replay: replayWith(rules, { maxMoves: 5000 }), ... })
export function replayWith(rules, { maxMoves = 5000, minMsPerMove = 0, maxWorkMs = 2000 } = {}) {
  return ({ seed, moves }) => {
    if (!Array.isArray(moves)) throw new Error('no moves were sent');
    if (moves.length > maxMoves) throw new Error('too many moves');
    const check = workLimit(maxWorkMs);
    const game = playGame(rules, seed);
    for (const m of moves) { game.move(m); check(); }
    if (rules.mustEnd && !game.over) throw new Error('the game was not finished');
    return { score: game.score, ms: moves.length * minMsPerMove };
  };
}

// Games that move by themselves: snake, falling blocks, runners. A full example is in references/replay.md.
// Here `move(state, input, random)` is called on EVERY step with the input held at that moment (or null).
//   rules.stepMs: how long a step lasts. A number, or (state) => number for games that speed up. 1000 / 60 if left out.
// Browser: const game = playSteps(rules, seed); game.input('left'); game.step(); setTimeout(next, game.stepMs);
//          ... send { steps: game.steps, inputs: game.inputs }
export function playSteps(rules, seed, { stepMs = rules.stepMs ?? 1000 / 60 } = {}) {
  const random = seededRandom(seed);
  const state = rules.setup(random);
  const inputs = [];
  let held = null;
  let steps = 0;
  let total = 0;
  const now = () => {
    const ms = typeof stepMs === 'function' ? stepMs(state) : stepMs;
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) throw new Error('stepMs must give a normal number');
    return ms;
  };
  return {
    state, inputs,
    input(i) { held = i; inputs.push([steps, structuredClone(i)]); },
    step() {
      if (rules.over?.(state)) return false;
      const ms = now(); // the wait before this step
      rules.move(state, held, random);
      steps++; total += ms;
      return true;
    },
    get steps() { return steps; },
    get stepMs() { return now(); },  // how long to wait before the next step
    get ms() { return total; },      // how long the game has lasted so far
    get score() { return rules.score(state); },
    get over() { return !!rules.over?.(state); },
  };
}

// Also checks that enough real time went by for all those steps.
//   maxSteps   longest game allowed (108000 = 30 minutes at 60 steps a second)
//   maxWorkMs  longest the server may spend on one replay
export function replayStepsWith(rules, { maxSteps = 108_000, maxWorkMs = 2000, stepMs } = {}) {
  return ({ seed, moves }) => {
    const { steps, inputs } = moves ?? {};
    if (!Number.isSafeInteger(steps) || steps < 0 || !Array.isArray(inputs)) throw new Error('no steps were sent');
    if (steps > maxSteps || inputs.length > maxSteps) throw new Error('too many steps');
    const check = workLimit(maxWorkMs);
    const game = playSteps(rules, seed, stepMs === undefined ? {} : { stepMs });
    let next = 0;
    for (let s = 0; s < steps; s++) {
      for (; next < inputs.length && inputs[next]?.[0] === s; next++) game.input(inputs[next][1]);
      if (!game.step()) throw new Error('the game had already ended');
      check();
    }
    if (next < inputs.length && inputs[next]?.[0] !== steps) throw new Error('inputs are out of order');
    if (rules.mustEnd && !game.over) throw new Error('the game was not finished');
    return { score: game.score, ms: game.ms };
  };
}
