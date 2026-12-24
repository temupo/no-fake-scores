import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attack, build, run } from './games.js';
import { findCloud, findOpenDatabase, findSecrets, homeOnly } from '../skills/no-fake-scores/attack/attack.mjs';

const script = new URL('../skills/no-fake-scores/attack/attack.mjs', import.meta.url);
const line = (out, start) => out.split('\n').find((l) => l.startsWith(start)) ?? '';

test('only this computer can be attacked', async () => {
  for (const ok of ['http://localhost:3000', 'http://127.0.0.1:3000/x', 'http://[::1]:3000']) await homeOnly(ok);
  for (const no of ['https://example.com', 'http://localhost.example.com', 'http://localhost@example.com', 'http://127.0.0.1.example.com', 'http://192.168.1.5:3000', 'http://0.0.0.0:3000', 'http://10.0.0.1',
    'file:///etc/hosts', 'ftp://localhost', '//example.com', '', 'http://[::ffff:8.8.8.8]', 'http://127.0.0.2']) await assert.rejects(homeOnly(no), undefined, no);
  // The same check covers code inside the config, and redirects are not followed.
  await assert.rejects(fetch('https://example.com'), /not this computer/);
  assert.doesNotMatch(readFileSync(script, 'utf8'), /--force|--allow|--unsafe/);
});

test('an online database behind a local game is noticed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nfsc-'));
  try {
    writeFileSync(join(dir, '.env.example'), 'DB=postgres://me:pw@db.host.com/x');
    writeFileSync(join(dir, '.env'), 'DATABASE_URL=postgres://me:pw@localhost:5432/x\nLOCAL=http://127.0.0.1:54321');
    assert.deepEqual(findCloud(dir), []);
    writeFileSync(join(dir, '.env.local'), 'SUPABASE_URL="https://abcd.supabase.co"\nDATABASE_URL=postgres://me:pw@db.host.com:5432/x');
    assert.equal(findCloud(dir).length, 2);
    assert.deepEqual(findCloud(dir, { SUPABASE_URL: 'http://127.0.0.1:54321', DATABASE_URL: 'postgres://me:pw@127.0.0.1/x' }), []);
    writeFileSync(join(dir, 'app.js'), "createClient('https://abcd.supabase.co', key)");
    assert.match(findCloud(dir, { SUPABASE_URL: '', DATABASE_URL: '' }).join(), /app\.js/);
  } finally { rmSync(dir, { recursive: true }); }
});

test('secrets and open databases are found, normal code is not', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nfsc-'));
  try {
    const jwt = (role) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.abc`;
    mkdirSync(join(dir, 'pub'));
    writeFileSync(join(dir, 'pub', 'ok.js'), `const anon = '${jwt('anon')}'; const apiKey = "AIzaSyExample"; // no secrets here\nconst monkey = 'banana'; localStorage.getItem('score-key');`);
    assert.deepEqual(findSecrets(dir, ['pub']), []);
    writeFileSync(join(dir, 'pub', 'bad.js'), `const k = '${jwt('service_role')}';\nconst SCORE_SECRET = 'hunter2hunter2';\nfoo(import.meta.env.VITE_ADMIN_SECRET)`);
    const found = findSecrets(dir, ['pub']);
    assert.equal(found.length, 3); assert.doesNotMatch(found.join(), /hunter2/);
    writeFileSync(join(dir, 'firestore.rules'), 'match /scores/{id} { allow read: if true; allow write: if false; }');
    assert.equal(findOpenDatabase(dir).open.length, 0);
    writeFileSync(join(dir, 'firestore.rules'), 'match /scores/{id} { allow read, write: if true; }');
    assert.equal(findOpenDatabase(dir).open.length, 1);
    writeFileSync(join(dir, 'pub', 'db.js'), "await supabase.from('scores').insert({ score })");
    assert.equal(findOpenDatabase(dir, ['pub']).direct.length, 1);
  } finally { rmSync(dir, { recursive: true }); }
});

test('it stops rather than guess: wrong host, busy port, no way to clean up, broken game', async () => {
  const game = build('coin-rush');
  // Its own temp folder, so copies made by the other test files do not count.
  const own = mkdtempSync(join(tmpdir(), 'nfsown-'));
  try {
    const config = join(game.dir, 'attack.config.mjs');
    const text = readFileSync(config, 'utf8');
    const attempt = async (from, to, want) => {
      writeFileSync(config, text.replace(from, to));
      const { code, out } = await attack(game.dir, 'before', 4364, { TEMP: own, TMP: own, TMPDIR: own });
      assert.equal(code, 2, out); assert.match(out, want);
    };
    await attempt('http://127.0.0.1:', 'http://192.168.0.10:', /not this computer/);
    await attempt(/run: \{.*\} \},/, '', /Give `run`/);
    await attempt("'server.js'", "'missing.js'", /did not start/);
    const other = createServer((q, r) => r.end('[]'));
    await new Promise((r) => other.listen(4364, '127.0.0.1', r));
    await attempt('x', 'x', /already running/);
    await new Promise((r) => other.close(r));
    assert.deepEqual(readdirSync(own), [], 'every copy was removed');
  } finally { game.remove(); rmSync(own, { recursive: true, force: true }); }
});

