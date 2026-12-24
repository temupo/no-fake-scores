# Replay games: a worked example

**Tested:** the code blocks on this page are run by this project's tests, with a plain Node server. It is a small snake that speeds up as it eats.

The browser sends its key presses. The server plays them again with the same rules and the same seed, and counts the points itself.

**Keep one copy of the shared files.** The browser and the server both need `rules.js` and `replay.js`. Put them in the public folder and let the server import them from there. Two copies drift apart, and then honest scores are refused. In a CommonJS project call both `.mjs` and fix the imports.

## The rules, shared

Move them out of the game's own code. Keep drawing, sound and timers out.

```js
// file: public/rules.js
const SIZE = 10;
const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const on = (cells, x, y) => cells.some((c) => c[0] === x && c[1] === y);
function placeFood(s, random) {
  do { s.food = [Math.floor(random() * SIZE), Math.floor(random() * SIZE)]; } while (on(s.body, ...s.food));
}

export const rules = {
  mustEnd: true,
  // How long one step lasts right now, in milliseconds. A number, or a function when the game speeds up.
  stepMs: (s) => Math.max(60, 154 - s.score / 5),
  setup(random) {
    const s = { body: [[2, 5]], dir: 'right', food: null, score: 0, dead: false };
    placeFood(s, random);
    return s;
  },
  // Called on every step. `input` is the last key pressed, or null. It comes from strangers: check it.
  move(s, input, random) {
    if (input !== null && !Object.hasOwn(DIRS, input)) throw new Error('unknown key');
    if (input && DIRS[input][0] + DIRS[s.dir][0] !== 0) s.dir = input; // no turning straight back
    const [x, y] = [s.body[0][0] + DIRS[s.dir][0], s.body[0][1] + DIRS[s.dir][1]];
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE || on(s.body, x, y)) { s.dead = true; return; }
    s.body.unshift([x, y]);
    if (x === s.food[0] && y === s.food[1]) {
      s.score += 10;
      if (s.body.length === SIZE * SIZE) s.dead = true; else placeFood(s, random);
    } else s.body.pop();
  },
  score: (s) => s.score,
  over: (s) => s.dead,
};
```

## The guard, on the server

```js
// file: guard.js
import { createGuard } from './kit/run-guard.js';
import { jsonStore } from './kit/store-json.js';
import { replayStepsWith } from './public/replay.js';
import { rules } from './public/rules.js';

export const guard = createGuard({
  store: jsonStore('data/guard-scores.json'),
  replay: replayStepsWith(rules, { maxSteps: 20_000 }), // far more than a real game needs
});
```

No `limits` needed. `rules.stepMs` also makes the server check that enough real time went by.

**Limits on the work.** `maxSteps` caps the length of a game. `maxWorkMs` (2000) caps how long the server may spend on one replay. Both refuse the score, so set `maxSteps` well above the longest honest game. They are checked between steps: a loop inside `move` that never ends would still hang the server. So never loop inside `move` on a number that comes from the player, and make sure loops such as `placeFood` always finish. Long games send more: raise `maxBody` in `createScoreRoutes` (100,000 letters) if needed, and the limit of `express.json()` if that runs first.

## The browser

`run.ready` holds the seed, so play has to wait for it. If it does not come, **let them play anyway** and say the score will not be saved.

```js
// file: public/game.js
import { createScoreClient } from './score-client.js';
import { playSteps } from './replay.js';
import { rules } from './rules.js';

const scores = createScoreClient({ base: '/scores' });
const say = (text) => { document.getElementById('message').textContent = text; };
const KEYS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
let game = null;
addEventListener('keydown', (e) => { if (game && KEYS[e.key]) game.input(KEYS[e.key]); });

export async function play(name, draw = () => {}) {
  say('Connecting...');
  const run = scores.start();
  const started = await run.readyWithin(5000);
  const online = !!started?.ok;
  say(online ? 'Go!' : 'No connection. You can play, but this score will not be saved.');
  game = playSteps(rules, online ? started.seed : String(Math.random()));

  await new Promise((done) => {
    const tick = () => {
      game.step();
      draw(game.state);
      if (game.over) done(); else setTimeout(tick, game.stepMs);
    };
    setTimeout(tick, game.stepMs);
  });

  const { score, steps, inputs } = game;
  game = null;
  if (!online) return null;
  const answer = await run.finish({ name, score, moves: { steps, inputs } });
  say(answer.message);
  return answer;
}
```

`setTimeout` gets slower in a hidden tab. That is fine: too slow is never refused, only too fast.

## The attack config

The test needs a player that really plays, from the seed. It only has to be good enough to score a little and then lose. The shared files are loaded only once there is a run, so the same config works **before** they exist and after.

```js
// file: attack/attack.config.mjs
import { guardFlow } from './attack.mjs';
const port = process.env.PORT ?? '3000';

async function honest(run) {
  if (!run?.seed) return { score: 20, ms: 300 }; // the game as it was: no seed, no shared rules
  const { playSteps } = await import('../public/replay.js');
  const { rules } = await import('../public/rules.js');
  const game = playSteps(rules, run.seed);
  while (!game.over) {
    const { body: [[x, y]], food, dir, score } = game.state;
    // Go to the food twice, then straight on into the wall.
    let want = score >= 20 ? dir : food[0] > x ? 'right' : food[0] < x ? 'left' : food[1] > y ? 'down' : 'up';
    if ({ left: 'right', right: 'left', up: 'down', down: 'up' }[want] === dir) want = ['left', 'right'].includes(dir) ? (y > 0 ? 'up' : 'down') : (x > 0 ? 'left' : 'right');
    if (want !== game.inputs.at(-1)?.[1]) game.input(want);
    game.step();
  }
  return { score: game.score, ms: game.ms, more: { moves: { steps: game.steps, inputs: game.inputs } } };
}

export default {
  target: `http://127.0.0.1:${port}`,
  project: '..',
  run: { command: ['node', 'server.js'], env: { PORT: port } },
  better: 'higher',
  honest,
  tooGood: 900,
  list: async (api) => {
    const fixed = await api.get('/scores?limit=100');
    return (fixed.ok ? fixed : await api.get('/api/scores')).json;
  },
  old: { submit: (api, { name, score }) => api.post('/api/scores', { name, score }) },
  new: guardFlow({ base: '/scores' }),
  browserFiles: ['public'],
  namesShownWith: 'textContent',
};
```

"Change the score in the game" then says "the server used the real score instead". That is the replay doing its job.
