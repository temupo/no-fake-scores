// Keeps the list in one JSON file. Good for a small game with ONE server process.
// Two servers sharing the file could overwrite each other: use store-sql.js for that.
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { memoryStore } from './run-guard.js';

export function jsonStore(file) {
  let inner;
  let seen; // what the file looked like when we last read or wrote it
  const stamp = () => { try { const s = statSync(file); return `${s.mtimeMs}/${s.size}`; } catch { return 'none'; } };

  function load() {
    let data;
    if (existsSync(file)) {
      try { data = JSON.parse(readFileSync(file, 'utf8')); } catch { throw new Error(`${file} is damaged. It was left alone, so you can repair it or put a backup back.`); }
      if (!data?.runs || !data?.names || !Array.isArray(data?.scores)) throw new Error(`${file} is not a no-fake-scores file. Use a new file name and importScores() for an old list.`);
    }
    seen = stamp();
    inner = memoryStore({ data, changed: write });
  }
  function write(all) {
    // Write next to it, then swap, so a crash halfway cannot damage the list.
    const text = JSON.stringify(all());
    const temp = file + '.tmp';
    writeFileSync(temp, text);
    try { renameSync(temp, file); } catch { writeFileSync(file, text); } // Windows can briefly lock a file
    seen = stamp();
  }
  mkdirSync(dirname(file), { recursive: true });
  load();

  const store = {};
  for (const name of Object.keys(inner)) {
    // If review-scores.mjs changed the file while the game is running, read it again first.
    store[name] = (...args) => { if (stamp() !== seen) load(); return inner[name](...args); };
  }
  store.file = file;
  store.backup = (to) => { if (existsSync(file)) copyFileSync(file, to); };
  return store;
}
