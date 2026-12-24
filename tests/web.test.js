import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createGuard, memoryStore } from '../skills/no-fake-scores/kit/run-guard.js';
import { createScoreRoutes, toNode } from '../skills/no-fake-scores/kit/score-routes.js';
import { createScoreClient } from '../skills/no-fake-scores/kit/score-client.js';

const guardFor = (more) => createGuard({ store: memoryStore(), limits: { maxPerSecond: 1000 }, ...more });
const post = (path, body, headers = {}) => new Request('http://x.test' + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

test('routes: bad requests get a calm answer, other addresses are left alone', async () => {
  const handle = createScoreRoutes(guardFor(), { maxBody: 1000 });
  assert.equal(await handle(new Request('http://x.test/scoresheet')), null);
  assert.equal(await handle(new Request('http://x.test/')), null);
  const code = async (r) => (await handle(r)).status;
  assert.equal(await code(post('/scores', {})), 405);
  assert.equal(await code(new Request('http://x.test/scores', { method: 'DELETE' })), 405);
  assert.equal(await code(new Request('http://x.test/scores/start')), 405);
  assert.equal(await code(post('/scores/nope', {})), 404);
  assert.equal(await code(post('/scores/start', '{oops')), 400);
  assert.equal(await code(post('/scores/start', '[1]')), 400);
  assert.equal(await code(post('/scores/start', 'null')), 400);
  assert.equal(await code(post('/scores/start', {}, { 'content-type': 'text/plain' })), 415);
  assert.equal(await code(post('/scores/finish', { name: 'x'.repeat(5000) })), 413);
  assert.equal(await code(post('/scores/finish', {})), 410);
  assert.deepEqual(await (await handle(new Request('http://x.test/scores?limit=abc&board=nope'))).json(), []);
});

test('routes: the address comes from the part of the header the host wrote', async () => {
  const handle = createScoreRoutes(guardFor({ rates: { startsPerMinuteByIp: 3 } }), { ip: 'x-forwarded-for' });
  const codes = [];
  for (let i = 0; i < 5; i++) codes.push((await handle(post('/scores/start', {}, { 'x-forwarded-for': `made-up-${i}, 203.0.113.9` }))).status);
  assert.deepEqual(codes, [200, 200, 200, 429, 429]);
});

test('routes: accounts come from the login check, never from the message', async () => {
  const handle = createScoreRoutes(guardFor(), { getPlayer: (r) => (r.headers.get('cookie') === 'ok' ? { id: 1, name: 'Ada' } : null) });
  assert.equal((await handle(post('/scores/start', { player: 1 }))).status, 401);
  const s = await (await handle(post('/scores/start', {}, { cookie: 'ok' }))).json();
  await handle(post('/scores/finish', { run: s.run, score: 5, name: 'Someone Else', player: 99 }, { cookie: 'ok' }));
  assert.equal((await (await handle(new Request('http://x.test/scores'))).json())[0].name, 'Ada');
});

test('node and express style servers, and a client on a terrible connection', async (t) => {
  const scores = toNode(createScoreRoutes(guardFor(), { ip: 'direct', maxBody: 1000 }));
  const server = createServer(async (req, res) => {
    if (req.url.startsWith('/ex/')) { // like Express: the start of the address is cut off and the body is already read
      let text = ''; for await (const c of req) text += c;
      req.originalUrl = req.url.slice(3); req.body = JSON.parse(text || '{}');
      return scores(req, res, () => { res.writeHead(404); res.end(); });
    }
    if (await scores(req, res)) return;
    let text = ''; for await (const c of req) text += c;
    res.end('other:' + text);
  });
  await new Promise((r) => server.listen(4390, '127.0.0.1', r));
  t.after(() => server.close());
  const at = 'http://127.0.0.1:4390';
  assert.equal(await (await fetch(at + '/api/other', { method: 'POST', body: 'hello' })).text(), 'other:hello');
  assert.equal((await fetch(at + '/scores/finish', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ a: 'x'.repeat(5000) }) })).status, 413);
  assert.equal((await fetch(at + '/ex/scores/start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 200);
  assert.equal((await fetch(at + '/ex/none', { method: 'POST', body: '{}' })).status, 404);

  const box = new Map();
  let calls = 0;
  const client = createScoreClient({
    base: at + '/scores', storage: { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, v) }, wait: async () => {},
    // Every message fails once before it leaves, and once after the server already handled it.
    fetch: async (...a) => { const turn = calls++ % 3; if (turn === 0) throw new Error('no connection'); const r = await fetch(...a); if (turn === 1) throw new Error('answer lost'); return r; },
  });
  const run = client.start();
  assert.equal((await run.ready).ok, true);
  await new Promise((r) => setTimeout(r, 50));
  const done = await run.finish({ score: 40, name: 'Tunnel' });
  assert.equal(done.ok, true); assert.equal(done.status, 'saved');
  assert.deepEqual((await (await fetch(at + '/scores')).json()).map((r) => [r.name, r.score]), [['Tunnel', 40]]);

  // Two quick starts on a brand new browser still end up as one player.
  box.clear();
  const good = createScoreClient({ base: at + '/scores', storage: { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, v) } });
  const [one, two] = [good.start(), good.start()];
  assert.equal((await one.finish({ score: 10, name: 'Twice' })).ok, true);
  assert.equal((await two.finish({ score: 20, name: 'Twice' })).ok, true);

  // A start that hangs does not leave the player stuck.
  const slow = createScoreClient({ base: at + '/scores', storage: null, fetch: () => new Promise(() => {}) });
  const t0 = Date.now(); await slow.start().readyWithin(100); assert.ok(Date.now() - t0 < 1000);

  const offline = createScoreClient({ base: at + '/scores', storage: null, wait: async () => {}, fetch: async () => { throw new Error('offline'); } });
  assert.equal((await offline.start().finish({ score: 1, name: 'x' })).status, 'offline');
});
