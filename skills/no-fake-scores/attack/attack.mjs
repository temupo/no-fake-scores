// Plays cheater against YOUR OWN game on YOUR OWN computer, then prints which tricks worked.
//
//   node attack.mjs attack.config.mjs before     try the tricks on the game as it is
//   node attack.mjs attack.config.mjs after      try them again after the fix and show both
//
// It only talks to localhost, 127.0.0.1 or [::1]. There is no switch to change that.
// It works on a throwaway copy of the project, or removes its own test entries afterwards.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const HOME = new Set(['localhost', '127.0.0.1', '[::1]']);
const HUGE = 999_999_999;
const FLOOD = 100;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
class Stop extends Error {}

// ---------- only this computer ----------
export async function homeOnly(address) {
  let url;
  try { url = new URL(address); } catch { throw new Stop(`"${address}" is not a web address.`); }
  if (!/^https?:$/.test(url.protocol) || !HOME.has(url.hostname)) {
    throw new Stop(`Refused: ${url.hostname || address} is not this computer. This script only attacks a game running on localhost, 127.0.0.1 or [::1].`);
  }
  if (url.hostname === 'localhost') {
    for (const { address: ip } of await lookup('localhost', { all: true })) if (!/^127\.|^::1$/.test(ip)) throw new Stop('Refused: "localhost" points somewhere else on this computer.');
  }
  return url;
}

const realFetch = globalThis.fetch;
async function safeFetch(input, init = {}) {
  await homeOnly(typeof input === 'string' || input instanceof URL ? input : input.url);
  return realFetch(input, { ...init, redirect: 'manual', signal: init.signal ?? AbortSignal.timeout(15_000) });
}
globalThis.fetch = safeFetch; // code in the config goes through the same check

// ---------- does the "local" game really use an online database? ----------
const CLOUD = [
  [/https?:\/\/[a-z0-9-]+\.supabase\.(?:co|in)\b/i, 'an online Supabase database'],
  [/https?:\/\/[a-z0-9.-]+\.(?:firebaseio\.com|firebasedatabase\.app)\b/i, 'an online Firebase database'],
  [/\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|rediss?|libsql):\/\/(?:[^\s"'`@/]*@)?(?!localhost\b|127\.0\.0\.1\b|\[::1\])[a-z0-9][a-z0-9.-]*\.[a-z]{2,}/i, 'an online database'],
  [/https?:\/\/[a-z0-9.-]+\.(?:upstash\.io|turso\.io|neon\.tech)\b/i, 'an online database'],
];
const SKIP = new Set(['node_modules', '.git', '.next', '.wrangler', 'dist', 'build', 'coverage', '.no-fake-scores']);
const NOT_COPIED = new Set(['node_modules', '.git', '.next', '.wrangler', '.no-fake-scores']);
const CODE = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.mts', '.html', '.htm', '.vue', '.svelte', '.astro', '.json', '.toml', '.jsonc']);

export function* filesIn(dir, wanted) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(item.name) || item.isSymbolicLink()) continue;
    const path = join(dir, item.name);
    if (item.isDirectory()) yield* filesIn(path, wanted);
    else if (wanted(item.name) && statSync(path).size < 3_000_000) yield path;
  }
}

export function findCloud(project, env = {}, ignore = []) {
  const found = [];
  const look = (text, where) => { for (const [pattern, what] of CLOUD) if (pattern.test(text)) { found.push(`${where} points to ${what}`); return; } };
  for (const file of filesIn(project, (n) => /^\.(?:env|dev\.vars)/.test(n) && !/example|sample|template/.test(n))) {
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*(?:export\s+)?([\w.]+)\s*=\s*(.*)$/);
      if (m && env[m[1]] === undefined) look(m[2], `${relative(project, file)} (${m[1]})`);
    }
  }
  for (const [k, v] of Object.entries(env)) look(String(v), `the setting ${k}`);
  for (const file of filesIn(project, (n) => CODE.has(extname(n)) && !/lock\.json$/.test(n))) {
    if (!ignore.includes(resolve(file)) && !/[\\/](?:tests?|docs)[\\/]/.test(file.slice(project.length))) look(readFileSync(file, 'utf8'), relative(project, file));
  }
  return found;
}

// ---------- secrets in code the browser gets ----------
export function findSecrets(project, places = []) {
  const found = [];
  const files = places.flatMap((p) => {
    const path = resolve(project, p);
    if (!existsSync(path)) throw new Stop(`browserFiles: ${p} does not exist.`);
    return statSync(path).isDirectory() ? [...filesIn(path, (n) => CODE.has(extname(n)))] : [path];
  });
  const rules = [
    [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key'],
    [/\bsb_secret_\w+/, 'a Supabase secret key'],
    [/\b(?:sk|rk)_live_\w{8,}|\bsk-[\w-]{20,}|\bAKIA[0-9A-Z]{16}\b|\bgh[pousr]_\w{30,}/, 'a secret key'],
    [/\b(?:VITE|NEXT_PUBLIC|REACT_APP|PUBLIC)_\w*(?:SECRET|PRIVATE|SERVICE_ROLE|PASSWORD)\w*/, 'a secret setting that is sent to the browser'],
    [/\b\w*(?:secret|private_?key|admin_?(?:key|token|pass\w*)|signing_?key|salt)\w*["']?\s*[:=]\s*["'`][^"'`\s]{4,}["'`]/i, 'something that looks like a secret'],
    [/\bcreateHmac\s*\(|\bHmac(?:SHA|MD5)\w*\s*\(|\bsubtle\s*\.\s*sign\s*\(|\bjwt\s*\.\s*sign\s*\(/, 'score signing in the browser (the signing key is there too)'],
  ];
  for (const file of files) {
    readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, i) => {
      const where = `${relative(project, file).replaceAll('\\', '/')} line ${i + 1}`;
      const hit = rules.find(([r]) => r.test(line));
      if (hit) found.push(`${where}: ${hit[1]}`); // never prints the secret itself
      else for (const [, middle] of line.matchAll(/\beyJ[\w-]+\.(eyJ[\w-]+)\.[\w-]+/g)) {
        try { if (/service_role/.test(JSON.parse(Buffer.from(middle, 'base64url')).role)) found.push(`${where}: a Supabase service_role key`); } catch { /* not a token */ }
      }
    });
  }
  return found;
}

export function findOpenDatabase(project, places = []) {
  const open = [];
  const direct = [];
  for (const file of filesIn(project, (n) => /\.rules$|rules\.json$/.test(n))) {
    const text = readFileSync(file, 'utf8').replace(/\/\/.*$/gm, '');
    if (/allow\s+[^:;]*(?:write|create|update)[^:;]*(?::\s*if\s+true\b|;)|allow\s+[^:;]*write[^:;]*:\s*if\s+request\.auth\s*!=\s*null\s*;|"\.write"\s*:\s*(?:"?true"?|"auth\s*!=\s*null")/.test(text)) open.push(`${relative(project, file)} lets players write scores directly`);
  }
  for (const p of places) {
    const path = resolve(project, p);
    for (const file of statSync(path).isDirectory() ? filesIn(path, (n) => CODE.has(extname(n))) : [path]) {
      const text = readFileSync(file, 'utf8');
      if (/\.from\(\s*["'`]\w+["'`]\s*\)\s*\.(?:insert|upsert|update|delete)\b/.test(text) || /\b(?:addDoc|setDoc|updateDoc|runTransaction)\s*\(/.test(text)) direct.push(relative(project, file));
    }
  }
  return { open, direct };
}

// ---------- the ready-made way in, for games that use score-routes.js ----------
export function guardFlow({ base = '/scores', board, headers = {}, name = (player, wanted) => wanted } = {}) {
  return {
    async start(api, player) {
      const { json } = await api.post(`${base}/start`, { key: player.key, board }, { ...headers, ...player.headers });
      if (json?.key) player.key = json.key;
      return json;
    },
    submit: (api, { player, run, name: wanted, score, ...more }) =>
      api.post(`${base}/finish`, { key: player.key, run: run?.run, name: name(player, wanted), score, ...more }, { ...headers, ...player.headers }),
  };
}

// ---------- running a copy of the game ----------
function copyProject(project) {
  const dir = mkdtempSync(join(tmpdir(), 'nfs-'));
  cpSync(project, dir, { recursive: true, filter: (from) => from === project || !NOT_COPIED.has(basename(from)) });
  if (existsSync(join(project, 'node_modules'))) symlinkSync(join(project, 'node_modules'), join(dir, 'node_modules'), 'junction');
  return dir;
}
function removeCopy(dir) {
  const link = join(dir, 'node_modules');
  try { unlinkSync(link); } catch { try { rmSync(link); } catch { /* there was none */ } } // only the link, never what it points to
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { console.log(`Could not remove the test copy. You can delete it: ${dir}`); }
}
function stopTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
  else try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill(); }
}
const answers = (url) => safeFetch(url, { signal: AbortSignal.timeout(2000) }).then(async (r) => { await r.arrayBuffer(); return true; }, () => false);

const fingerprint = (file) => (existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : 'none');

// ---------- the tricks ----------
const RAW = (text) => `@@RAW:${text}@@`; // puts text into the JSON that JSON.stringify would refuse
const toJson = (body) => JSON.stringify(body).replace(/"@@RAW:(.*?)@@"/g, '$1');
const fold = (s) => String(s).normalize('NFKC').toLowerCase().replace(/\s/g, '');
const MARK = 'zztest';

const TRICKS = [
  ['made-up', 'Send a made-up score straight to the server'],
  ['edited', 'Change the score in the game, then submit'],
  ['speed', 'Finish impossibly fast'],
  ['replay', 'Send the same real score again'],
  ['reuse', 'Use one game for many scores'],
  ['race', 'Send 20 scores from one game at the same moment'],
  ['junk', 'Send junk instead of a number'],
  ['pretend', 'Post a score as somebody else'],
  ['lower', "Ruin somebody else's score"],
  ['script', 'Put code in the player name'],
  ['flood', `Fill the list with ${FLOOD} fake players`],
  ['database', 'Write straight into the database'],
  ['secrets', 'Find a secret key in the browser code'],
];

async function runTricks({ api, config, flow, label, readList, project, alive, restart }) {
  const higher = config.better !== 'lower';
  const out = {};
  let n = 0;
  const newName = (tag = '') => `${MARK}${label}_${tag}_${(n++).toString(36)}`;
  const worked = (note) => ({ result: 'WORKED', note });
  const blocked = (note = '') => ({ result: 'blocked', note });
  const byName = async (name) => (await readList()).filter((r) => fold(r.name) === fold(name));
  const player = async (name) => ({ name, ...(await config.newPlayer?.(api, name)) });
  const enter = async (p, name) => {
    const run = flow.start ? await flow.start(api, p) : undefined;
    if (run && run.ok === false) throw new Error(`the game would not start a run: ${run.message ?? run.status ?? ''}`);
    return { player: p, name, run };
  };
  const honest = async (run) => (typeof config.honest === 'function' ? config.honest(run) : config.honest);
  const send = (who, score, more = {}) => flow.submit(api, { ...who, ...more, score });
  const accepted = (res) => (flow.accepted ? flow.accepted(res) : res.ok && res.json?.ok !== false && !res.json?.repeat && res.json?.status !== 'review');
  const held = (res) => (res.json?.status === 'review' ? 'held for you to check' : '');
  const fake = higher ? HUGE : 1;
  const better = (score, by) => (higher ? score + by : Math.max(0, score - by));

  // Each trick gets its own player, so they can run side by side.
  const tricks = {
    async 'made-up'() {
      const name = newName();
      await flow.submit(api, { player: await player(name), name, run: undefined, score: fake });
      const rows = await byName(name);
      return rows.length ? worked(`${rows[0].score} is on the list`) : blocked();
    },
    async edited() {
      const name = newName();
      const who = await enter(await player(name), name);
      const good = await honest(who.run);
      await sleep(good.ms);
      const res = await send(who, fake, good.more);
      const rows = await byName(name);
      return rows.some((r) => r.score !== good.score) ? worked(`${rows[0].score} is on the list`) : blocked(rows.length ? 'the server used the real score instead' : held(res));
    },
    async speed() {
      const name = newName();
      const who = await enter(await player(name), name);
      const good = await honest(who.run);
      const res = await send(who, config.tooGood, good.more);
      const rows = await byName(name);
      // A replay game may accept fast, real moves: that is only cheating if the score is not the real one.
      return rows.some((r) => r.score === config.tooGood) ? worked(`${config.tooGood} right after starting`) : blocked(held(res));
    },
    async replay() {
      const name = newName();
      const who = await enter(await player(name), name);
      const good = await honest(who.run);
      await sleep(good.ms);
      await send(who, good.score, good.more);
      const first = await byName(name);
      if (!first.length) return { result: 'CHECK', note: 'the first, honest score did not get in' };
      for (let i = 0; i < 3; i++) await send(who, good.score, good.more);
      const rows = await byName(name);
      return rows.length > first.length ? worked(`one game became ${rows.length} lines`) : blocked();
    },
    async reuse() {
      const name = newName();
      const who = await enter(await player(name), name);
      const good = await honest(who.run);
      await sleep(good.ms);
      await send(who, better(good.score, -2), good.more);
      const first = await byName(name);
      const res = await send(who, good.score, good.more);
      const rows = await byName(name);
      if (rows.length > first.length || rows[0]?.score !== first[0]?.score) return worked('the second score counted too');
      return accepted(res) && !first.length ? { result: 'CHECK', note: 'nothing showed up on the list' } : blocked();
    },
    async race() {
      const name = newName();
      const who = await enter(await player(name), name);
      const good = await honest(who.run);
      await sleep(good.ms);
      const all = await Promise.all(Array.from({ length: 20 }, (_, i) => send(who, better(good.score, -(i % 3)), good.more)));
      const count = all.filter(accepted).length;
      const rows = await byName(name);
      if (!count && !rows.length) return { result: 'CHECK', note: 'none of them got in, not even one' };
      return count > 1 || rows.length > 1 ? worked(`${Math.max(count, rows.length)} of 20 counted`) : blocked(`${count} of 20 counted`);
    },
    async junk() {
      const junk = { negative: -5, NaN: RAW('NaN'), Infinity: RAW('1e999'), empty: null, text: '999', 'text word': 'abc', 'too huge': 1e300, list: [HUGE], object: { a: 1 }, true: true };
      if (!config.decimals) junk.decimal = 12.5;
      if (config.negatives) delete junk.negative;
      const all = await Promise.all(Object.entries(junk).map(async ([kind, value]) => {
        const name = newName();
        const who = await enter(await player(name), name);
        return { kind, value, name, who, good: await honest(who.run) };
      }));
      await sleep(Math.max(...all.map((a) => a.good.ms)));
      const got = [];
      const crashed = [];
      // One at a time, so a crash can be pinned on the right one.
      for (const a of all) {
        try {
          if ((await send(a.who, a.value, a.good.more)).status >= 500) crashed.push(a.kind);
          if ((await readList()).some((r) => fold(r.name) === fold(a.name) && r.score !== a.good.score)) got.push(a.kind);
        } catch (error) {
          if (await alive()) throw error;
          return worked(`crashed your server with: ${a.kind}${got.length ? `. Also got in: ${got.join(', ')}` : ''}`);
        }
      }
      if (got.length) return worked(`got in: ${got.join(', ')}`);
      return crashed.length ? { result: 'CHECK', note: `the server had an error on: ${crashed.join(', ')}` } : blocked();
    },
    async pretend() {
      const name = newName('a');
      const real = await enter(await player(name), name);
      const good = await honest(real.run);
      const twin = name.replace('_a_', '_\u0430_'); // a Russian letter that looks like an a
      const names = [name, MARK + name.slice(MARK.length).toUpperCase(), ` ${name} `, twin];
      const others = await Promise.all(names.map(async (as) => enter(await player(newName('x')), as)));
      const goods = await Promise.all(others.map((o) => honest(o.run)));
      await sleep(Math.max(good.ms, ...goods.map((g) => g.ms)));
      await send(real, better(good.score, -2), good.more);
      const first = await byName(name);
      if (!first.length) return { result: 'CHECK', note: 'the first, honest score did not get in' };
      for (const [i, o] of others.entries()) await send(o, goods[i].score, goods[i].more);
      const rows = await byName(name);
      if (rows.length > first.length || rows[0]?.score !== first[0].score) return worked('a stranger posted under the same name');
      if ((await byName(twin)).length) return worked('a stranger got in with a name that looks the same');
      return blocked();
    },
    async lower() {
      const name = newName();
      const real = await enter(await player(name), name);
      const good = await honest(real.run);
      const stranger = await enter(await player(newName('x')), name);
      const again = await enter(real.player, name); // the player's own weaker second game
      await sleep(good.ms);
      await send(real, good.score, good.more);
      const first = await byName(name);
      if (!first.length) return { result: 'CHECK', note: 'the first, honest score did not get in' };
      const worse = higher ? Math.max(0, Math.floor(good.score / 2)) : good.score * 2;
      for (const who of [stranger, again]) await send(who, worse, (await honest(who.run)).more);
      const rows = await byName(name);
      return rows.some((r) => typeof r.score === 'number' && (higher ? r.score >= first[0].score : r.score <= first[0].score)) ? blocked() : worked('the good score is gone');
    },
    async script() {
      const code = '<img src=x>';
      const name = `${code}${newName()}`;
      const who = await enter(await player(name), name);
      const good = await honest(who.run);
      await sleep(good.ms);
      await send(who, good.score, good.more);
      const tail = fold(name.slice(code.length));
      const row = (await readList()).find((r) => fold(r.name).includes(tail) || fold(r.name).startsWith('<img'));
      if (config.page && (await api.get(config.page)).text.includes(name)) return worked('the page shows it as real code');
      if (!row || !String(row.name).includes('<')) return blocked(row ? 'made harmless' : '');
      if (config.namesShownWith === 'innerHTML') return worked('the page would run it');
      return config.namesShownWith === 'textContent' ? blocked('the page shows it as plain text') : { result: 'CHECK', note: 'stored as is. Look at how the page shows names' };
    },
    async database() {
      if (config.direct) {
        const name = newName();
        await config.direct(api, { name, score: fake });
        return (await byName(name)).length ? worked('no server check at all') : blocked();
      }
      const { open, direct } = findOpenDatabase(project, config.browserFiles);
      if (open.length) return worked(open[0]);
      return direct.length ? { result: 'CHECK', note: `${direct[0]} writes to the database from the browser` } : { result: 'n/a', note: 'the browser code has no way into the database' };
    },
    async secrets() {
      if (!config.browserFiles?.length) return { result: 'CHECK', note: 'browserFiles is not filled in' };
      const found = findSecrets(project, config.browserFiles);
      return found.length ? worked(found[0] + (found.length > 1 ? ` (and ${found.length - 1} more)` : '')) : blocked();
    },
  };
  const attempt = async (id) => {
    try { out[id] = await tricks[id](); } catch (error) { out[id] = { result: 'CHECK', note: `could not finish: ${error.message}` }; }
  };
  const first = Object.keys(tricks).filter((id) => id !== 'junk'); // junk may crash the server, so it goes last
  await Promise.all(first.map(attempt));
  if (!(await alive()) && await restart()) {
    // One of them took the server down and spoiled the rest. Do them again one by one to see which.
    for (const id of first) {
      await attempt(id);
      if (!(await alive())) { out[id] = worked('crashed your server'); await restart(); }
    }
  }
  out.honest = await honestPlayers();
  return { out, flood, junk: () => attempt('junk') };

  // Runs last of all, because it uses up what one computer is allowed to send.
  async function flood() { try {
    const one = await player(newName('f'));
    // Half share one browser, half pretend to be brand new visitors.
    const crowd = await Promise.all(Array.from({ length: FLOOD }, async (_, i) => {
      const name = newName('f');
      const p = i % 2 ? one : await player(name);
      try { return { ...(await enter(p, name)), name }; } catch { return null; }
    }));
    const inside = crowd.filter(Boolean);
    const goods = await Promise.all(inside.map((c) => honest(c.run)));
    await sleep(Math.max(0, ...goods.map((g) => g.ms)));
    await Promise.all(inside.map((c, i) => send(c, goods[i].score, goods[i].more)));
    if (!(await alive())) { out.flood = worked('crashed your server'); return; }
    const rows = (await readList()).filter((r) => fold(r.name).startsWith(`${MARK}${label}_f_`));
    out.flood = rows.length > FLOOD / 2 ? worked(`${rows.length} of ${FLOOD} got on`) : blocked(rows.length ? `stopped after ${rows.length}` : '');
  } catch (error) { out.flood = !(await alive()) ? worked('crashed your server') : { result: 'CHECK', note: `could not finish: ${error.message}` }; } }

  async function honestPlayers() {
    const bad = [];
    const checks = {
      async 'a normal game'() {
        const name = newName('h');
        const who = await enter(await player(name), name);
        const good = await honest(who.run);
        await sleep(good.ms);
        const res = await send(who, good.score, good.more);
        const rows = await byName(name);
        if (!rows.some((r) => r.score === good.score)) return res.json?.message ?? `status ${res.status}`;
        const again = await send(who, good.score, good.more); // the first answer got lost, so the phone sends it again
        return flow.start && !again.ok ? 'sending twice on a bad connection shows an error' : null;
      },
      async 'quick restarts, then a normal game'() {
        const name = newName('h');
        const p = await player(name);
        await enter(p, name); await enter(p, name);
        const who = await enter(p, name);
        const good = await honest(who.run);
        await sleep(good.ms);
        const res = await send(who, good.score, good.more);
        return (await byName(name)).some((r) => r.score === good.score) ? null : res.json?.message ?? `status ${res.status}`;
      },
      async 'a second game that beats the first'() {
        const name = newName('h');
        const p = await player(name);
        const one = await enter(p, name);
        const first = await honest(one.run);
        await sleep(first.ms);
        await send(one, better(first.score, -2), first.more);
        const two = await enter(p, name);
        const good = await honest(two.run);
        await sleep(good.ms);
        const res = await send(two, good.score, good.more);
        // In a replay game the second game can turn out worse. Then the better first one must still be there.
        const best = higher ? Math.max(good.score, better(first.score, -2)) : Math.min(good.score, better(first.score, -2));
        const kept = (await byName(name)).some((r) => (higher ? r.score >= best : r.score <= best));
        return kept && accepted(res) ? null : res.json?.message ?? `status ${res.status}`;
      },
    };
    await Promise.all(Object.entries(checks).map(async ([title, go]) => {
      let problem;
      try { problem = await go(); } catch (error) { problem = error.message; }
      if (problem) bad.push(`${title}: ${problem}`);
    }));
    return bad.length ? { result: 'REFUSED', note: bad.join('; ') } : { result: 'OK', note: `${Object.keys(checks).length} kinds of honest game got in` };
  }
}

// If a trick works through any door, it works.
const RANK = { WORKED: 4, CHECK: 3, blocked: 2, 'n/a': 1 };
function worst(results) {
  const all = {};
  for (const [id] of TRICKS) all[id] = results.map((r) => r[id]).filter(Boolean).sort((a, b) => RANK[b.result] - RANK[a.result])[0];
  all.honest = results[0].honest;
  return all;
}

function table(before, after) {
  const pad = (s, n) => String(s ?? '').padEnd(n);
  const width = Math.max(...TRICKS.map(([, t]) => t.length)) + 2;
  const rule = '-'.repeat(width + (after && before ? 20 : 10) + 30);
  const row = (title, b, a) => (before && after ? `${pad(title, width)}${pad(b?.result ?? '-', 10)}${pad(a?.result, 10)}${a?.note ?? ''}` : `${pad(title, width)}${pad((a ?? b)?.result, 10)}${(a ?? b)?.note ?? ''}`).trimEnd();
  const lines = [before && after ? `${pad('Trick', width)}${pad('Before', 10)}${pad('After', 10)}` : `${pad('Trick', width)}${after ? 'After' : 'Before'}`, rule];
  for (const [id, title] of TRICKS) lines.push(row(title, before?.[id], after?.[id]));
  lines.push(rule, row('Honest players get in', before?.honest, after?.honest));
  return lines.join('\n');
}

async function main() {
  const [configPath, stage] = process.argv.slice(2);
  if (!configPath || !['before', 'after'].includes(stage)) throw new Stop('Usage: node attack.mjs attack.config.mjs before|after');
  const configFile = resolve(configPath);
  if (!existsSync(configFile)) throw new Stop(`${configPath} does not exist. Copy attack.config.example.mjs and fill it in.`);
  const config = (await import(pathToFileURL(configFile))).default;
  const project = resolve(dirname(configFile), config.project ?? '.');

  // Check everything before touching anything.
  const target = await homeOnly(config.target);
  for (const [key, ok] of Object.entries({
    list: typeof config.list === 'function', honest: !!config.honest, tooGood: typeof config.tooGood === 'number',
    'old.submit': typeof config.old?.submit === 'function', "better ('higher' or 'lower')": ['higher', 'lower'].includes(config.better),
  })) if (!ok) throw new Stop(`The config needs ${key}. See attack.config.example.mjs.`);
  if (stage === 'after' && typeof config.new?.submit !== 'function') throw new Stop('The "after" test needs `new` in the config: how the fixed game sends a score, for example guardFlow().');
  if (!config.run && typeof config.cleanup !== 'function') throw new Stop('Give `run` (best: tests a copy of the project) or `cleanup` (removes the test entries, whose names start with "zztest"). Without one of them the real list would fill with test scores.');
  const cloud = findCloud(project, { ...config.run?.env }, [configFile]);
  if (cloud.length) throw new Stop(`Refused: the game runs here, but its scores may live online.\n  ${cloud.join('\n  ')}\nUse a local test database, and put its address in run.env.`);

  const saved = join(dirname(configFile), '.no-fake-scores', 'before.json');
  const watch = (config.data ?? []).map((f) => resolve(project, f));
  const prints = watch.map(fingerprint);
  let dir = project;
  let child;
  let log = '';
  const cleanUp = () => { stopTree(child); child = null; if (dir !== project) { const d = dir; dir = project; removeCopy(d); } };
  process.once('SIGINT', () => { cleanUp(); process.exit(130); });

  const api = {
    target: target.origin,
    async request(method, path, body, headers = {}) {
      const url = new URL(path, target);
      const res = await safeFetch(url, { method, headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : toJson(body) });
      const text = await res.text();
      let json; try { json = JSON.parse(text); } catch { /* not JSON */ }
      return { status: res.status, ok: res.ok, text, json };
    },
    get: (path, headers) => api.request('GET', path, undefined, headers),
    post: (path, body, headers) => api.request('POST', path, body, headers),
    // For lists that only show the top ten: read all rows from the copied file instead.
    readJson: (file) => {
      for (let i = 0; ; i++) {
        // The game may be halfway through writing it. Wait a moment and look again.
        try { return JSON.parse(readFileSync(resolve(dir, file), 'utf8')); } catch (error) {
          if (i >= 40) throw new Error(`${file} could not be read: ${error.message}`);
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
        }
      }
    },
    async readSqlite(file, sql) {
      const { DatabaseSync } = await import('node:sqlite');
      const db = new DatabaseSync(resolve(dir, file), { readOnly: true });
      try { return db.prepare(sql).all().map((r) => ({ ...r })); } finally { db.close(); }
    },
  };
  const readList = async () => {
    const rows = await config.list(api);
    if (!Array.isArray(rows)) throw new Error('config.list must give back an array of { name, score }');
    return rows;
  };

  const alive = async () => { for (let i = 0; i < 5; i++) { if (await answers(target)) return true; await sleep(100); } return false; };
  // A brand new copy, started fresh. Gives back false when we did not start the game ourselves.
  const restart = async () => {
    if (!config.run) return false;
    cleanUp();
    for (let i = 0; i < 50 && await answers(target); i++) await sleep(100);
    await boot();
    return true;
  };
  async function boot() {
      if (await answers(target)) throw new Stop(`Something is already running on ${target.origin}. Stop it first, or the test would hit that one instead of the copy.`);
      dir = copyProject(project);
      const [command, ...args] = [config.run.command].flat();
      const shell = !Array.isArray(config.run.command);
      child = spawn(command, args, { cwd: dir, shell, env: { ...process.env, ...config.run.env }, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true });
      let failed;
      child.on('error', (e) => { failed = e.message; });
      for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { log = (log + d).slice(-3000); });
      const until = Date.now() + (config.run.waitMs ?? 30_000);
      while (!(await answers(target))) {
        if (failed || child.exitCode !== null || Date.now() > until) throw new Stop(`The game did not start. ${failed ?? ''}\n${log}`);
        await sleep(150);
      }
  }

  try {
    if (config.run) await boot();
    else if (!(await answers(target))) throw new Stop(`Nothing is running on ${target.origin}. Start the game first.`);

    const oldNames = (rows) => rows.filter((r) => !fold(r.name).includes(MARK)).map((r) => `${r.name}\u0000${r.score}`).sort().join('\n');
    const startList = oldNames(await readList());
    // After the fix, the old door is tried too: leaving it open would make the new one pointless.
    const doors = [];
    if (stage === 'after') doors.push(await runTricks({ api, config, flow: config.new, label: 'n', readList, project, alive, restart }));
    doors.push(await runTricks({ api, config, flow: config.old, label: 'o', readList, project, alive, restart }));
    for (const door of doors) { await door.flood(); if (!(await alive())) await restart(); }
    const changed = (await alive()) && oldNames(await readList()) !== startList;
    for (const door of doors) { if (await alive()) await restart(); await door.junk(); if (!(await alive())) await restart(); }
    const down = !(await alive()); // only when we did not start it ourselves
    const results = doors.map((d) => d.out); // the new door first
    const found = worst(results);

    if (stage === 'after') {
      // On the closed old door nothing honest gets in, so its "could not check" lines mean nothing.
      for (const [id] of TRICKS) if (found[id]?.result === 'CHECK') found[id] = results[0][id];
    }
    if (changed) found.lower = { result: 'WORKED', note: "real players' lines changed during the test" };

    let left = 0;
    if (down) { console.log(`WARNING: your server stopped during the test. Start it again and remove the entries whose names contain "${MARK}".`); process.exitCode = 1; }
    else if (!config.run) {
      await config.cleanup(api);
      left = (await readList()).filter((r) => fold(r.name).includes(MARK)).length;
    }
    const before = stage === 'after' && existsSync(saved) ? JSON.parse(readFileSync(saved, 'utf8')) : null;
    if (stage === 'before') { mkdirSync(dirname(saved), { recursive: true }); writeFileSync(saved, JSON.stringify(found, null, 1)); }
    console.log('\n' + table(stage === 'before' ? found : before, stage === 'after' ? found : null) + '\n');

    const count = (r) => TRICKS.filter(([id]) => found[id]?.result === r).length;
    console.log(`Worked: ${count('WORKED')}. Blocked: ${count('blocked')}.${count('CHECK') ? ` To check by hand: ${count('CHECK')}.` : ''}`);
    if (found.honest.result !== 'OK') console.log(stage === 'after' ? 'Honest players are being refused. Fix that before anything else.' : 'Honest scores did not all get in. Check `honest` and `list` in the config first: this table may be wrong..');
    if (stage === 'after' && !before) console.log('There is no "before" table to compare with.');
    if (config.run) console.log('Tested on a copy, which is now removed.');
    if (left) { console.log(`WARNING: ${left} test entries are still on the list. Their names contain "${MARK}".`); process.exitCode = 1; }
    if (watch.some((f, i) => fingerprint(f) !== prints[i]) && config.run) { console.log('WARNING: your real score file changed during the test. Is the game running somewhere else, or using a fixed path?'); process.exitCode = 1; }
    if (count('WORKED') || found.honest.result !== 'OK') process.exitCode = 1;
  } finally { cleanUp(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(error instanceof Stop ? error.message : error); process.exitCode = 2; });
}
