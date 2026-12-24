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
const copies = () => readdirSync(tmpdir()).filter((f) => /^nfs-/.test(f)).length;

describe('odd servers', { concurrency: true }, () => {
test('node_modules is linked into the copy, and the real one survives', async () => {
  const game = build('coin-rush');
  try {
    mkdirSync(join(game.dir, 'node_modules', 'thing'), { recursive: true });
    writeFileSync(join(game.dir, 'node_modules', 'thing', 'index.js'), 'export default 1;');
    writeFileSync(join(game.dir, 'node_modules', 'thing', 'package.json'), '{"type":"module"}');
    writeFileSync(join(game.dir, 'server.js'), "import 'thing';\n" + readFileSync(join(game.dir, 'server.js'), 'utf8'));
    const { out } = await attack(game.dir, 'before', 4366);
    assert.match(out, /Worked: 10/, out);
    assert.ok(existsSync(join(game.dir, 'node_modules', 'thing', 'index.js')));
  } finally { game.remove(); }
});

test('a server that crashes on junk: named as a trick that worked, the rest of the table still true', async () => {
  const game = build('coin-rush');
  try {
    const server = join(game.dir, 'server.js');
    const text = readFileSync(server, 'utf8');
    const broken = text.replace('} catch { return send(res, 400, { ok: false }); }', '} finally { /* nobody catches the error */ }');
    assert.notEqual(broken, text);
    writeFileSync(server, broken);
    const { out } = await attack(game.dir, 'before', 4367);
    assert.match(line(out, 'Send junk'), /WORKED\s+crashed your server with: NaN\. Also got in: negative/, out);
    assert.match(out, /Worked: 10\. Blocked: 2\.\s/, out);
    assert.match(line(out, 'Honest'), /OK/);
  } finally { game.remove(); }
});

test('a server that crashes on another trick is restarted, and the culprit is named', async () => {
  const game = build('coin-rush');
  try {
    const server = join(game.dir, 'server.js');
    writeFileSync(server, readFileSync(server, 'utf8').replace('      const list =', "      if (String(name).startsWith('<')) process.exit(1);\n      const list ="));
    const { out } = await attack(game.dir, 'before', 4368);
    assert.match(line(out, 'Put code'), /WORKED\s+crashed your server/, out);
    assert.match(out, /Worked: 10\. Blocked: 2\.\s/, out);
    assert.match(line(out, 'Honest'), /OK/);
  } finally { game.remove(); }
});
});
