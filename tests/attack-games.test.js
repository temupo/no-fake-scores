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

const EXPECT = { 'coin-rush': [4361, 10], 'number-pick': [4362, 8], sprint: [4363, 11] };
describe('the practice games', { concurrency: true }, () => { for (const [name, [port, worked]] of Object.entries(EXPECT)) {
  test(`${name}: tricks work before, none after, honest players get in, real files untouched`, async () => {
    const game = build(name);
    try {
      const data = () => readdirSync(join(game.dir, 'data')).map((f) => f + readFileSync(join(game.dir, 'data', f), 'utf8')).join();
      const start = data();
      const before = await attack(game.dir, 'before', port);
      assert.match(before.out, new RegExp(`Worked: ${worked}\\.`), before.out);
      assert.match(line(before.out, 'Honest'), /OK/);
      game.fix();
      const done = await attack(game.dir, 'after', port);
      assert.equal(done.code, 0, done.out);
      assert.match(done.out, /Worked: 0\. Blocked: 12\.\s/);
      assert.match(line(done.out, 'Honest'), /OK\s+OK/);
      assert.match(line(done.out, 'Send 20'), /1 of 20/);
      assert.equal(data(), start);
    } finally { game.remove(); }
  });
} });

