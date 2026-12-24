// Runs the code blocks in references/replay.md for real, so the example cannot go out of date.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, attack, run } from './games.js';

const skill = fileURLToPath(new URL('../skills/no-fake-scores/', import.meta.url));
const blocks = Object.fromEntries([...readFileSync(join(skill, 'references/replay.md'), 'utf8').replaceAll('\r\n', '\n').matchAll(/```js\n\/\/ file: (\S+)\n([^]*?)```/g)].map((m) => [m[1], m[2]]));

const OLD_SERVER = `import { createServer } from 'node:http';
const list = [];
createServer(async (req, res) => {
  let text = ''; for await (const c of req) text += c;
  if (req.url !== '/api/scores') { res.writeHead(404); return res.end('{}'); }
  if (req.method === 'POST') { try { const { name, score } = JSON.parse(text); list.push({ name, score }); } catch { res.writeHead(400); } }
  res.end(JSON.stringify(list));
}).listen(Number(process.env.PORT), '127.0.0.1');`;
const NEW_SERVER = `import { createServer } from 'node:http';
import { createScoreRoutes, toNode } from './kit/score-routes.js';
import { guard } from './guard.js';
const scores = toNode(createScoreRoutes(guard, { base: '/scores', ip: 'direct' }));
createServer(async (req, res) => { if (await scores(req, res)) return; res.writeHead(404); res.end('{}'); }).listen(Number(process.env.PORT), '127.0.0.1');`;

test('the replay example: same config before and after, and the browser code plays a real game', async () => {
  assert.deepEqual(Object.keys(blocks).sort(), ['attack/attack.config.mjs', 'guard.js', 'public/game.js', 'public/rules.js']);
  const dir = mkdtempSync(join(tmpdir(), 'nfse-'));
  let server;
  try {
    for (const d of ['public', 'data', 'kit']) mkdirSync(join(dir, d));
    cpSync(join(skill, 'attack'), join(dir, 'attack'), { recursive: true });
    cpSync(join(skill, 'kit'), join(dir, 'kit'), { recursive: true });
    rmSync(join(dir, 'kit', 'replay.js')); // one shared copy, in public
    const put = (f, text = blocks[f]) => writeFileSync(join(dir, f), text);
    put('package.json', '{"type":"module"}'); put('server.js', OLD_SERVER); put('attack/attack.config.mjs');
    const go = (stage) => run(dir, ['attack/attack.mjs', 'attack/attack.config.mjs', stage], { PORT: '4369' });
    const before = await go('before');
    assert.match(before.out, /Worked: [89]\. /, before.out); assert.match(before.out, /Honest players get in\s+OK/, before.out);

    put('server.js', NEW_SERVER); put('guard.js'); put('public/rules.js'); put('public/game.js');
    for (const f of ['replay.js', 'score-client.js']) cpSync(join(skill, 'kit', f), join(dir, 'public', f));
    const done = await go('after');
    assert.equal(done.code, 0, done.out); assert.match(done.out, /Worked: 0\. Blocked: 12\.\s/, done.out);

    // The browser code, with just enough of a browser around it.
    put('browser.mjs', `const message = { textContent: '' }; const keys = [];
      globalThis.document = { getElementById: () => message }; globalThis.addEventListener = (_, f) => keys.push(f);
      const real = fetch; globalThis.fetch = (u, o) => (process.env.OFFLINE ? Promise.reject(new Error('offline')) : real('http://127.0.0.1:4369' + u, o));
      const { play } = await import('./public/game.js');
      let n = 0; let last;
      const answer = await play('Ann', (s) => { last = s; if (n++ === 1) keys[0]({ key: 'ArrowUp' }); });
      console.log(JSON.stringify({ message: message.textContent, answer, score: last.score })); process.exit(0);`);
    server = spawn(process.execPath, ['server.js'], { cwd: dir, env: { ...process.env, PORT: '4369' }, stdio: 'ignore' });
    for (let i = 0; i < 50; i++) if (await fetch('http://127.0.0.1:4369/scores').then(() => true, () => new Promise((r) => setTimeout(r, 100, false)))) break;
    const [online, offline] = await Promise.all([run(dir, ['browser.mjs']), run(dir, ['browser.mjs'], { OFFLINE: '1' })]);
    const read = (o) => JSON.parse(o.out.split('\n').find((l) => l.startsWith('{')) ?? assert.fail(o.out)); // Node may print a warning too
    const got = read(online);
    assert.equal(got.answer.status, 'saved', online.out); assert.equal(got.answer.score, got.score);
    assert.deepEqual(read(offline).answer, null, offline.out);
    assert.match(read(offline).message, /will not be saved/);
  } finally {
    if (server) { server.kill(); await new Promise((r) => (server.exitCode !== null || server.signalCode ? r() : server.once('exit', r))); }
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('readJson waits for a file the game is still writing', async () => {
  const game = build('coin-rush');
  try {
    const config = join(game.dir, 'attack.config.mjs');
    // Like a slow writeFileSync: the file is empty, then half there, then whole.
    const server = join(game.dir, 'server.js');
    writeFileSync(server, readFileSync(server, 'utf8')
      .replace('      writeFileSync(FILE, JSON.stringify(list));', "      const all = JSON.stringify(list); const nap = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4);\n      writeFileSync(FILE, ''); nap(); writeFileSync(FILE, all.slice(0, all.length / 2)); nap(); writeFileSync(FILE, all);"));
    writeFileSync(config, readFileSync(config, 'utf8').replace(/  list: async.*\n/, "  list: async (api) => api.readJson('data/scores.json'),\n"));
    const { out } = await attack(game.dir, 'before', 4370);
    assert.match(out, /Worked: 10\. Blocked: 2\.\s/, out);
  } finally { game.remove(); }
});
