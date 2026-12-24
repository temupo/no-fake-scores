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

test('without a copy, test entries are cleaned up, and leftovers are reported', async () => {
  const game = build('coin-rush');
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, ['server.js'], { cwd: game.dir, env: { ...process.env, PORT: '4365' }, stdio: 'ignore' });
  try {
    for (let i = 0; i < 50; i++) if (await fetch('http://127.0.0.1:4365/').then(() => true, () => new Promise((r) => setTimeout(r, 100, false)))) break;
    const config = join(game.dir, 'attack.config.mjs');
    const text = readFileSync(config, 'utf8');
    const file = JSON.stringify(join(game.dir, 'data', 'scores.json'));
    const start = JSON.parse(readFileSync(JSON.parse(file), 'utf8'));
    writeFileSync(config, text.replace(/run: \{.*\} \},/, `cleanup: async () => { const fs = await import('node:fs'); fs.writeFileSync(${file}, JSON.stringify(JSON.parse(fs.readFileSync(${file}, 'utf8')).filter((r) => !String(r.name).includes('zztest')))); },`));
    const clean = await attack(game.dir, 'before', 4365);
    assert.doesNotMatch(clean.out, /WARNING/, clean.out);
    assert.deepEqual(JSON.parse(readFileSync(JSON.parse(file), 'utf8')), start);
    writeFileSync(config, text.replace(/run: \{.*\} \},/, 'cleanup: async () => {},'));
    assert.match((await attack(game.dir, 'before', 4365)).out, /WARNING: \d+ test entries/);
  } finally { child.kill(); await new Promise((r) => (child.exitCode !== null || child.signalCode ? r() : child.once('exit', r))); game.remove(); }
});

