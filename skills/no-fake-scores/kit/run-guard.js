// no-fake-scores: the run guard. Runs on the SERVER. No packages needed.
//
// A player starts a run, the server notes the time and hands out a one-time run id.
// At the end the server checks the score against its own clock and the game's own limits.
//   saved   on the public list
//   review  kept, but only the owner sees it until they approve it
//   refused not kept
// Broken limits by a little go to review, by a lot are refused.

const REFUSE_AT = 3; // more than 3 times past a limit = refused, less = review

const PLAYER_MESSAGES = {
  saved: 'Score saved!',
  review: 'Score sent! It will show up after a quick check.',
  refused: 'That score could not be saved.',
  'unknown-run': 'This game has expired. Start a new one to save a score.',
  'bad-score': 'That is not a score this game can give.',
  'name-needed': 'Please type a name.',
  'name-taken': 'Someone already uses that name. Please pick another.',
  'too-many-names': 'This browser has used too many names. Please use one you had before.',
  'slow-down': 'Too many tries. Please wait a minute.',
  'bad-request': 'That request does not look right.',
};

const OLD = 'old'; // the owner of names that came from an old list
const APPROVED = 'approved by the owner';
// Names games hand out by default. With a number behind them too: Player42.
const SHARED_NAMES = ['player', 'someone', 'somebody', 'anonymous', 'anon', 'guest', 'unknown', 'no name', 'nobody', 'user', 'you', 'me'];

const LIMIT_NAMES = new Set(['maxScore', 'minScore', 'maxPerSecond', 'startPoints', 'minMs',
  'maxPerLevel', 'minMsPerLevel', 'scoreIsTime', 'maxHiddenMs', 'checkpointEveryMs', 'reviewOver', 'extra']);
const REAL_LIMITS = ['maxScore', 'minScore', 'maxPerSecond', 'minMs', 'maxPerLevel', 'minMsPerLevel', 'scoreIsTime', 'extra'];

export function createGuard(options) {
  const {
    store,
    limits,
    replay = null,            // async ({ seed, moves, board }) => ({ score, ms? })  see replay.js
    better = 'higher',        // or 'lower' for races and golf
    keep = 'best',            // one line per player, or 'all' for every run
    boards = ['main'],        // names of your lists, or a function (name) => true/false
    decimals = false,         // true if scores can be 12.5
    negatives = false,        // true if scores can go below zero
    slackMs = 2000,           // forgives slow connections
    maxRunMs = 24 * 60 * 60 * 1000,
    maxNameLength = 20,
    maxNamesPerBrowser = 10,
    blankName = null,         // the name for players who leave it empty, such as 'someone'. null asks them for one
    sharedNames = [],         // more names nobody can own, next to blankName, Player, Guest, Player123 and the like
    checkName = null,         // (name) => true if fine, or a message to show
    rates = {},
    now = Date.now,
  } = options ?? {};
  if (!store) throw new Error('createGuard needs a store, for example memoryStore()');
  if (better !== 'higher' && better !== 'lower') throw new Error("better must be 'higher' or 'lower'");
  if (keep !== 'best' && keep !== 'all') throw new Error("keep must be 'best' or 'all'");
  if (!limits && !replay) throw new Error('createGuard needs limits (read them from the game code) or a replay function');
  if (limits && typeof limits !== 'function') checkLimits(limits, replay);

  const rate = {
    startsPerMinute: 60,        // one player
    startsPerMinuteByIp: 240,   // one address: a whole class may share it
    newNamesPerHourByIp: 40,
    startsPerMinuteUnknown: 1200, // everybody together, when the address is not known
    newNamesPerHourUnknown: 1200,
    checkpointsPerMinute: 120,
    ...rates,
  };
  const higher = better === 'higher';
  const shared = new Set([...SHARED_NAMES, ...sharedNames, ...(blankName ? [blankName] : [])].map(nameKey));
  const isShared = (name) => shared.has(nameKey(name)) || shared.has(nameKey(name).replace(/[-_#.]*\d+$/, ''));
  let startsSinceSweep = 0;

  const limitsFor = (board) => {
    const l = (typeof limits === 'function' ? limits(board) : limits) ?? {};
    if (typeof limits === 'function') checkLimits(l, replay);
    return l;
  };
  const boardOk = (b) => typeof b === 'string' && b.length <= 64 && (typeof boards === 'function' ? boards(b) === true : boards.includes(b));
  const answer = (status, more = {}) => ({
    ok: status === 'saved' || status === 'review', status, message: PLAYER_MESSAGES[status], ...more,
  });

  // `player` is an account id YOUR SERVER checked. `key` is a secret this browser keeps when there are no accounts.
  async function ownerOf({ player, key }) {
    if (player !== undefined && player !== null && player !== '') return 'a:' + String(player);
    if (typeof key === 'string' && key.length >= 32 && key.length <= 200) return 'k:' + await sha256(key);
    return null;
  }

  async function start({ player, key, board = 'main', ip = null, lateMs = 0 } = {}) {
    if (!boardOk(board)) return answer('bad-request');
    let newKey;
    let owner = await ownerOf({ player, key });
    if (!owner) { newKey = randomId(); owner = await ownerOf({ key: newKey }); }
    const t = now();
    const allowed = ip
      ? await store.hit('start-ip:' + ip, 60_000, rate.startsPerMinuteByIp, t)
      : await store.hit('start-everyone', 60_000, rate.startsPerMinuteUnknown, t);
    if (!allowed || !(await store.hit('start:' + owner, 60_000, rate.startsPerMinute, t))) return answer('slow-down');
    if (startsSinceSweep++ % 200 === 0) await store.sweep(t - maxRunMs, t - 3_600_000);

    const run = {
      id: randomId(), seed: randomId(), owner, board, startedAt: t,
      late: Number(lateMs) > slackMs, status: 'open', last: null, flag: null, result: null,
    };
    await store.createRun(run);
    return { ok: true, status: 'started', run: run.id, seed: run.seed, ...(newKey && { key: newKey }) };
  }

  async function loadRun(id, who) {
    if (typeof id !== 'string' || id.length > 100) return null;
    const owner = await ownerOf(who);
    const row = await store.getRun(id);
    // Same answer for "no such run" and "not yours", so nobody can go fishing.
    if (!row || !owner || row.run.owner !== owner || now() - row.run.startedAt > maxRunMs) return null;
    return row;
  }

  const scoreOk = (s) => typeof s === 'number' && Number.isFinite(s) && Math.abs(s) <= Number.MAX_SAFE_INTEGER
    && (decimals || Number.isInteger(s)) && (negatives || s >= 0);

  // Send the score so far every now and then. Never tells the browser that something looked odd.
  async function checkpoint({ player, key, run: id, score } = {}) {
    if (!scoreOk(score)) return answer('bad-score');
    for (let i = 0; i < 8; i++) {
      const row = await loadRun(id, { player, key });
      if (!row || row.run.status !== 'open') return answer('unknown-run');
      const { run, rev } = row;
      const t = now();
      if (i === 0 && !(await store.hit('check:' + run.owner, 60_000, rate.checkpointsPerMinute, t))) return answer('slow-down');
      const l = limitsFor(run.board);
      run.flag ??= checkProgress(run, score, t, l, slackMs);
      // An older checkpoint can arrive late on a bad connection. Keep the newest.
      if (!run.last || score >= run.last.score || (!l.scoreIsTime && negatives)) run.last = { score, at: t };
      if (await store.putRun(id, rev, run)) return { ok: true, status: 'noted' };
    }
    return answer('slow-down');
  }

  async function finish({ player, key, run: id, score, name, level, moves, ip = null } = {}) {
    for (let i = 0; i < 8; i++) {
      const row = await loadRun(id, { player, key });
      if (!row) return answer('unknown-run');
      const { run, rev } = row;
      // Sent twice (bad connection, or copied on purpose): same answer, nothing added.
      if (run.status === 'used') return { ...run.result, repeat: true };

      const t = now();
      const l = limitsFor(run.board);
      let real = score;
      let verdict = null;
      let replayMs = 0;
      if (replay) {
        // The browser's own number is ignored. Only the replay counts.
        try {
          const played = await replay({ seed: run.seed, moves, board: run.board });
          real = played?.score;
          replayMs = Number(played?.ms) || 0;
          if (!scoreOk(real)) verdict = { status: 'refused', reason: 'the replay did not give a normal score' };
        } catch (error) {
          verdict = { status: 'refused', reason: 'the moves do not replay: ' + String(error?.message ?? error).slice(0, 200) };
        }
      } else if (!scoreOk(score)) {
        return answer('bad-score'); // the run stays open, so a normal score can still be sent
      }
      if (real === 0) real = 0; // turns -0 into 0
      verdict ??= judge({ run, score: real, level, moves, now: t, limits: l, slackMs, replayMs, higher });

      let entry = null;
      if (verdict.status !== 'refused') {
        const shown = cleanName(name, maxNameLength) || (blankName ? cleanName(blankName, maxNameLength) : '');
        if (!shown) return answer('name-needed');
        const opinion = checkName ? await checkName(shown) : true;
        if (opinion !== true) return answer('name-needed', { message: typeof opinion === 'string' ? opinion : 'Please pick a different name.' });
        let who = run.owner;
        let fromOldList = false;
        if (run.owner.startsWith('k:')) {
          // Names like "Player" belong to nobody: each browser gets its own line under them.
          if (isShared(shown)) who = 'd:' + run.owner;
          else {
            const claimed = await claim(shown, run.owner, ip, t);
            if (claimed === OLD) fromOldList = true;
            else if (claimed !== true) return answer(claimed); // the run stays open, so another name can be tried
            who = 'n:' + nameKey(shown);
          }
        }
        const entryId = randomId();
        if (fromOldList) {
          const why = `says they are "${shown}" from the old list. Approve only if you believe it: this browser then owns the name`;
          verdict = { status: 'review', reason: [why, verdict.reason].filter(Boolean).join('; ') };
        }
        const status = verdict.status === 'saved' ? 'public' : 'review';
        entry = {
          id: entryId, board: run.board, player: who, slot: fromOldList ? 'claim:' + run.owner : keep === 'best' ? status : entryId,
          name: shown, score: real, ms: Math.max(0, t - run.startedAt), status, reason: verdict.reason ?? null, at: t,
        };
      }
      const result = answer(verdict.status, verdict.status === 'refused' ? {} : {
        score: real, ...(entry?.slot.startsWith('claim:') && { message: 'That name is from the old list. Your score will show up once the owner has checked it is you.' }),
      });
      const used = { ...run, status: 'used', reason: verdict.reason ?? null, result };
      // Marks the run as used AND saves the score in one step. Only one request can win.
      if (await store.finishRun(id, rev, used, entry, higher)) return result;
    }
    return answer('slow-down');
  }

  async function claim(name, owner, ip, t) {
    const keys = nameKeys(name);
    const owners = [];
    for (const key of keys) owners.push(await store.nameOwner(key));
    if (owners.every((o) => o === owner)) return true;
    if (owners.some((o) => o && o !== owner && o !== OLD)) return 'name-taken';
    const allowed = ip
      ? await store.hit('names-ip:' + ip, 3_600_000, rate.newNamesPerHourByIp, t)
      : await store.hit('names-everyone', 3_600_000, rate.newNamesPerHourUnknown, t);
    if (!allowed) return 'slow-down';
    if (owners.includes(OLD)) return OLD;
    for (const key of keys) {
      const after = await store.claimName(key, owner, maxNamesPerBrowser);
      if (after !== owner) return after ? 'name-taken' : 'too-many-names';
    }
    return true;
  }

  // The public list. Leaves out player ids, run ids and reasons on purpose.
  async function top({ board = 'main', limit = 10 } = {}) {
    if (!boardOk(board)) return [];
    const n = Math.min(100, Math.max(1, Math.trunc(Number(limit)) || 10));
    const rows = await store.top(board, n, higher);
    return rows.map((r, i) => ({ rank: i + 1, name: r.name, score: r.score, at: r.at }));
  }

  // ---- For the owner only. Never put these on a public route. ----
  const listAll = (status) => store.list(status);
  // Looks at the public list and changes nothing. Gives back two lists, best scores first:
  //   impossible  the limits say this cannot happen
  //   unsure      old scores with no timing. They MAY be fake: nobody can tell from the number alone
  async function suspicious() {
    const found = [];
    const unsure = [];
    for (const row of await store.list('public')) {
      let reason = null;
      if (!scoreOk(row.score)) reason = 'not a normal score';
      else {
        const l = limitsFor(row.board);
        if (l.maxScore !== undefined && row.score > l.maxScore) reason = `over the most this game can give (${l.maxScore})`;
        else if (l.minScore !== undefined && row.score < l.minScore) reason = `under the least this game can give (${l.minScore})`;
        else if (l.reviewOver !== undefined && beyond(row.score, l.reviewOver, higher)) reason = `past your "please check" line (${l.reviewOver})`;
        else if (row.ms === null && l.maxPerSecond > 0 && row.score > (l.startPoints ?? 0) + l.maxPerSecond * maxRunMs / 1000) reason = `needs ${playTime(row.score, l)} of perfect play in one run`;
        else if (row.ms > 0 && l.maxPerSecond !== undefined && row.score > (l.startPoints ?? 0) + l.maxPerSecond * (row.ms + slackMs) / 1000) reason = 'too fast';
      }
      if (reason) found.push({ ...row, reason });
      else if (row.ms === null && row.reason !== APPROVED) {
        const l = limitsFor(row.board);
        unsure.push({ ...row, reason: 'old score, no timing saved' + (l.maxPerSecond > 0 ? `. Needs at least ${playTime(row.score, l)} of perfect play` : '') });
      }
    }
    const best = (a, b) => (higher ? b.score - a.score : a.score - b.score);
    return { impossible: found.sort(best), unsure: unsure.sort(best) };
  }
  const hide = (id, reason = 'hidden by the owner') => store.setStatus(id, 'hidden', reason, higher, keep);
  async function approve(id) {
    const row = (await store.list()).find((r) => r.id === id);
    if (!row) return null;
    const claimant = row.slot.match(/^(?:claim|gone):(k:[0-9a-f]+)/)?.[1];
    if (claimant) {
      // Approving someone who says they are from the old list also hands them the name.
      for (const key of nameKeys(row.name)) {
        if (await store.giveName(key, OLD, claimant) !== claimant) throw new Error(`"${row.name}" already belongs to another player.`);
      }
    }
    const after = await store.setStatus(id, 'public', APPROVED, higher, keep);
    return claimant ? { ...after, gotName: true } : after;
  }
  // Brings an old list in. rows: [{ name, score, at?, player? }]. `player` is an account id, if you have accounts.
  // If an old list has the same name twice, all lines are kept; in 'best' mode the extra ones are stored as hidden.
  // Without accounts nobody can prove an old name is theirs, so old names are reserved: a new score under one
  // waits on the review list, and approving it hands over the name.
  async function importScores(rows, board = 'main') {
    if (!boardOk(board)) throw new Error('unknown board: ' + board);
    const skipped = [];
    const ready = [];
    for (const [i, r] of rows.entries()) {
      const name = cleanName(r.name, 60) || 'player';
      if (typeof r.score !== 'number' || !Number.isFinite(r.score)) { skipped.push(r); continue; }
      const at = Number(new Date(r.at ?? 0)) || 0;
      ready.push({
        id: 'old-' + (await sha256(JSON.stringify([board, i, r.name, r.score, at]))).slice(0, 24), board,
        player: r.player != null ? 'a:' + r.player : isShared(name) ? 'd:old-' + i : 'n:' + nameKey(name), name, score: r.score, ms: null, at,
      });
    }
    ready.sort((a, b) => (higher ? b.score - a.score : a.score - b.score) || a.at - b.at);
    let added = 0;
    let hidden = 0;
    const seen = new Set();
    for (const r of ready) {
      const extra = keep === 'best' && seen.has(r.player);
      seen.add(r.player);
      const status = extra ? 'hidden' : 'public';
      const slot = extra || keep === 'all' ? r.id : status;
      if (await store.addOld({ ...r, status, slot, reason: extra ? 'old list: not this player\'s best' : 'from the old list' })) { added++; if (extra) hidden++; }
      if (r.player.startsWith('n:')) for (const key of nameKeys(r.name)) await store.claimName(key, OLD, 1e9);
    }
    return { added, hidden, skipped };
  }

  return { start, checkpoint, finish, top, listAll, suspicious, hide, approve, importScores, store };
}

const playTime = (score, l) => {
  const hours = Math.max(0, score - (l.startPoints ?? 0)) / l.maxPerSecond / 3600;
  return hours >= 48 ? `${Math.round(hours / 24)} days` : hours >= 1 ? `${hours.toFixed(1)} hours` : `${(hours * 60).toFixed(1)} minutes`;
};

const beyond = (score, line, higher) => (higher ? score > line : score < line);

function checkLimits(l, replay) {
  for (const [k, v] of Object.entries(l)) {
    if (!LIMIT_NAMES.has(k)) throw new Error(`limits: "${k}" is not a limit. Use: ${[...LIMIT_NAMES].join(', ')}`);
    if (k === 'extra' ? typeof v !== 'function' : !(typeof v === 'number' && Number.isFinite(v))) throw new Error(`limits: ${k} is not filled in correctly`);
  }
  if (!replay && !REAL_LIMITS.some((k) => l[k] !== undefined)) throw new Error('limits is empty. Read the game code and fill in at least one real limit.');
}

// How far past each limit is this? severity 1 = right on it.
function judge({ run, score, level, moves, now, limits: l, slackMs, replayMs, higher }) {
  const elapsed = Math.max(0, now - run.startedAt);
  const forgiving = elapsed + slackMs;
  const problems = [];
  const add = (severity, reason) => problems.push({ severity, reason });
  const secs = (ms) => (ms / 1000).toFixed(1) + ' s';

  if (l.maxScore !== undefined && score > l.maxScore) add(l.maxScore > 0 ? score / l.maxScore : Infinity, `score ${score} is over the most possible, ${l.maxScore}`);
  if (l.minScore !== undefined && score < l.minScore) add(score > 0 ? l.minScore / score : Infinity, `score ${score} is under the least possible, ${l.minScore}`);
  if (l.maxPerSecond !== undefined) {
    const allowed = (ms) => (l.startPoints ?? 0) + l.maxPerSecond * ms / 1000;
    if (score > allowed(forgiving)) add(score / Math.max(allowed(elapsed), 1e-9), `${score} points in ${secs(elapsed)} is faster than the game gives`);
  }
  const minMs = Math.max(l.minMs ?? 0, replayMs);
  if (forgiving < minMs) add(minMs / Math.max(elapsed, 1), `finished in ${secs(elapsed)}, a run takes at least ${secs(minMs)}`);
  if (l.maxPerLevel !== undefined || l.minMsPerLevel !== undefined) {
    if (!Number.isSafeInteger(level) || level < 0) add(Infinity, 'no level was sent');
    else {
      if (l.maxPerLevel !== undefined && score > l.maxPerLevel * Math.max(level, 1)) add(score / (l.maxPerLevel * Math.max(level, 1)), `${score} points is too many for level ${level}`);
      const need = (l.minMsPerLevel ?? 0) * Math.max(0, level - 1);
      if (forgiving < need) add(need / Math.max(elapsed, 1), `level ${level} after only ${secs(elapsed)}`);
    }
  }
  if (l.scoreIsTime !== undefined) {
    const claimed = score * l.scoreIsTime;
    if (claimed > forgiving) add(claimed / Math.max(elapsed, 1), `says it took ${secs(claimed)}, but only ${secs(elapsed)} went by`);
    else if (elapsed - claimed > (l.maxHiddenMs ?? 10_000)) add(2, `says it took ${secs(claimed)}, but ${secs(elapsed)} went by (a pause, a slow connection or a slowed clock)`);
    if (run.last && score < run.last.score) add(2, 'the final time is lower than a time sent during the run');
  }
  if (l.checkpointEveryMs !== undefined && l.maxPerSecond !== undefined) {
    // Five missed checkpoints are forgiven. More than that and a person should look.
    const since = score - (run.last?.score ?? 0);
    if (since > (l.startPoints ?? 0) + l.maxPerSecond * (5 * l.checkpointEveryMs + slackMs) / 1000) add(2, `${since} points came all at once, without progress reports`);
  }
  if (l.reviewOver !== undefined && beyond(score, l.reviewOver, higher)) add(2, `past the "please check" line, ${l.reviewOver}`);
  if (run.flag) add(2, run.flag);
  const extra = l.extra?.({ score, level, moves, ms: elapsed, board: run.board });
  if (extra) add(2, String(extra));

  if (!problems.length) return { status: 'saved' };
  problems.sort((a, b) => b.severity - a.severity);
  // If the start message got stuck on a bad connection, the server clock began late. Let a person decide.
  const refuse = problems[0].severity > REFUSE_AT && !run.late;
  return { status: refuse ? 'refused' : 'review', reason: problems.map((p) => p.reason).join('; ') };
}

function checkProgress(run, score, t, l, slackMs) {
  const ms = Math.max(0, t - run.startedAt) + slackMs;
  if (l.scoreIsTime !== undefined && score * l.scoreIsTime > ms) return 'a time sent during the run was ahead of the clock';
  if (l.maxPerSecond === undefined) return null;
  if (score > (l.startPoints ?? 0) + l.maxPerSecond * ms / 1000) return 'progress during the run was too fast';
  if (run.last) {
    const gap = Math.max(0, t - run.last.at) + slackMs;
    if (score - run.last.score > (l.startPoints ?? 0) + l.maxPerSecond * gap / 1000) return 'the score jumped during the run';
  }
  return null;
}

// Makes a name safe to show, without refusing names like "I <3 cats" or "O'Neil".
// Still show names with textContent, never innerHTML.
export function cleanName(name, max = 20) {
  if (typeof name !== 'string') return '';
  const text = name.slice(0, 400).normalize('NFC')
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/(?!\u200d)\p{Cf}|\p{Cs}|\p{Co}/gu, '')
    .replace(/(\p{M}{3})\p{M}+/gu, '$1')
    .replace(/</g, '‹').replace(/>/g, '›').replace(/"/g, '”').replace(/'/g, '’').replace(/`/g, '‘')
    .replace(/\s+/g, ' ').trim();
  const cut = [...text].slice(0, max).join('').trim();
  return nameKey(cut) ? cut : '';
}

// Letters from other alphabets that look just like an English one.
const LOOKS = new Map();
for (const [from, to] of [
  ['авсԁеһіјӏорԛѕԝхуѵ', 'abcdehijlopqswxyv'], ['АВСЕНІЈКМОРԚЅТԜХУҮ', 'ABCEHIJKMOPQSTWXYY'], // Cyrillic
  ['αικνορυχ', 'aikvopux'], ['ΑΒΕΖΗΙΚΜΝΟΡΤΥΧ', 'ABEZHIKMNOPTYX'], // Greek
  ['օոսհց', 'onuhg'], ['ՕՍ', 'OU'], ['ıɑɡ', 'iag'], // Armenian, and odd Latin letters
].map((pair) => pair.map((s) => [...s]))) from.forEach((c, i) => LOOKS.set(c, to[i]));
LOOKS.delete('в'); // only the capital looks like B
const LATIN = /\p{Script=Latin}/u;
const PLAIN = /^[\p{Script=Latin}\p{N}\p{P}\p{S}]*$/u;
const asLatin = (word) => [...word].map((c) => LOOKS.get(c) ?? c).join('');

function plainWord(word) {
  if (/[ıɑɡ]/.test(word)) word = word.replace(/[ıɑɡ]/g, (c) => LOOKS.get(c));
  const other = ['Cyrillic', 'Greek', 'Armenian'].find((s) => new RegExp(`\\p{Script=${s}}`, 'u').test(word));
  if (!other || !LATIN.test(word)) return word; // one alphabet: leave it alone
  if (PLAIN.test(asLatin(word))) return asLatin(word); // an English word with foreign letters hidden in it
  const is = new RegExp(`\\p{Script=${other}}`, 'u'); // or the other way round
  return [...word].map((c) => (LATIN.test(c) ? [...LOOKS].find(([from, to]) => to === c && is.test(from))?.[0] ?? c : c)).join('');
}

const squash = (s) => s.toLowerCase().replace(/[\s\p{Cf}\p{Cc}\u115f\u1160\u3164\u2800]/gu, '');
const words = (name) => String(name).normalize('NFKC').replace(/[\p{Cf}\p{Cc}]/gu, '').split(/\s+/);

// Two names with the same key count as the same name: "Sam", "SAM", "s a m", and "Sam" with a Russian "a" in it.
export function nameKey(name) {
  return squash(words(name).map(plainWord).join(''));
}

// Everything a name would block. A name wholly in another alphabet keeps its own key, and also
// blocks the English name it cannot be told apart from (such as the Russian letters for "MAX").
export function nameKeys(name) {
  const key = nameKey(name);
  const looks = words(name).map(asLatin).join('');
  return PLAIN.test(looks) && squash(looks) !== key ? [key, squash(looks)] : [key];
}

// Hidden rows keep who asked for an old name, so approving them later still works.
export const hiddenSlot = (row) => {
  const asked = row.slot.match(/^claim:(.+)$/);
  return asked ? `gone:${asked[1]}:${row.id}` : row.slot.startsWith('gone:') ? row.slot : row.id;
};

export function randomId() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256(text) {
  const hash = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}

// ---- Memory store: forgets everything on restart. Fine for trying things out. ----
// Every change happens in one go without waiting, so two requests can never mix.
export function memoryStore({ data, changed = () => {} } = {}) {
  const s = data ?? { runs: {}, scores: [], names: {} };
  const runs = new Map(Object.entries(s.runs));
  const names = new Map(Object.entries(s.names));
  let scores = s.scores;
  const hits = new Map();
  const save = () => changed(() => ({ runs: Object.fromEntries(runs), scores, names: Object.fromEntries(names) }));
  const copy = (x) => structuredClone(x);
  const wins = (a, b, higher) => (higher ? a.score > b.score : a.score < b.score);
  const inSlot = (e) => scores.findIndex((r) => r.board === e.board && r.player === e.player && r.slot === e.slot);
  const order = (higher) => (a, b) => (higher ? b.score - a.score : a.score - b.score) || a.at - b.at;

  return {
    createRun(run) { runs.set(run.id, { rev: 0, run: copy(run) }); save(); },
    getRun(id) { const row = runs.get(id); return row ? copy(row) : null; },
    putRun(id, rev, run) {
      if (runs.get(id)?.rev !== rev) return false;
      runs.set(id, { rev: rev + 1, run: copy(run) }); save(); return true;
    },
    finishRun(id, rev, run, entry, higher) {
      if (runs.get(id)?.rev !== rev) return false;
      runs.set(id, { rev: rev + 1, run: copy(run) });
      if (entry) {
        const at = inSlot(entry);
        if (at < 0) scores.push(copy(entry));
        else if (wins(entry, scores[at], higher)) scores[at] = copy(entry);
      }
      save(); return true;
    },
    nameOwner(key) { return names.get(key) ?? null; },
    claimName(key, owner, max) {
      if (!names.has(key)) {
        let n = 0;
        for (const o of names.values()) if (o === owner) n++;
        if (n >= max) return null;
        names.set(key, owner); save();
      }
      return names.get(key);
    },
    giveName(key, from, to) {
      if (names.get(key) === from) { names.set(key, to); save(); }
      return names.get(key) ?? null;
    },
    hit(key, windowMs, max, now) {
      let h = hits.get(key);
      if (!h || now - h.start >= windowMs) hits.set(key, h = { start: now, n: 0 });
      return ++h.n <= max;
    },
    sweep(runsBefore, hitsBefore) {
      for (const [id, r] of runs) if (r.run.startedAt < runsBefore) runs.delete(id);
      for (const [k, h] of hits) if (h.start < hitsBefore) hits.delete(k);
    },
    top(board, limit, higher) { return copy(scores.filter((r) => r.board === board && r.status === 'public').sort(order(higher)).slice(0, limit)); },
    list(status) { return copy(status ? scores.filter((r) => r.status === status) : scores); },
    addOld(entry) {
      if (scores.some((r) => r.id === entry.id) || inSlot(entry) >= 0) return false;
      scores.push(copy(entry)); save(); return true;
    },
    setStatus(id, status, reason, higher, keep) {
      const row = scores.find((r) => r.id === id);
      if (!row) return null;
      if (row.status === status) return copy(row);
      if (status === 'public' && keep === 'best') {
        const other = scores.find((r) => r.board === row.board && r.player === row.player && r.slot === 'public');
        if (other && !wins(row, other, higher)) { status = 'hidden'; reason = 'this player already has a better score'; }
        else if (other) Object.assign(other, { status: 'hidden', slot: other.id, reason: 'beaten by an approved score' });
      }
      Object.assign(row, { status, reason, slot: status === 'public' ? (keep === 'best' ? 'public' : row.id) : hiddenSlot(row) });
      save(); return copy(row);
    },
  };
}
