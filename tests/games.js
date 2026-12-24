// Builds one of the practice games in a temp folder, the way Claude would add the kit to a real one.
import { cpSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const here = fileURLToPath(new URL('.', import.meta.url));
const skill = join(here, '..', 'skills', 'no-fake-scores');

export function build(name) {
  const dir = mkdtempSync(join(tmpdir(), 'nfsg-'));
  cpSync(join(here, 'games', name), dir, { recursive: true });
  cpSync(join(skill, 'kit'), join(dir, 'kit'), { recursive: true });
  cpSync(join(skill, 'attack'), join(dir, 'attack'), { recursive: true });
  if (name === 'sprint') { // not "type": "module", so the kit files become .mjs, as SKILL.md says
    for (const f of readdirSync(join(dir, 'kit')).filter((n) => n.endsWith('.js'))) {
      const text = readFileSync(join(dir, 'kit', f), 'utf8').replaceAll("'./run-guard.js'", "'./run-guard.mjs'");
      writeFileSync(join(dir, 'kit', f), text);
      renameSync(join(dir, 'kit', f), join(dir, 'kit', f.replace(/\.js$/, '.mjs')));
    }
  }
  return { dir, fix: () => cpSync(join(dir, 'fixed'), dir, { recursive: true }), remove: () => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) };
}

export function run(dir, args, env = {}) {
  return new Promise((done) => {
    const child = spawn(process.execPath, args, { cwd: dir, env: { ...process.env, ...env }, windowsHide: true });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => done({ code, out }));
  });
}
export const attack = (dir, stage, port, env) => run(dir, ['attack/attack.mjs', 'attack.config.mjs', stage], { TEST_PORT: String(port), ...env });
