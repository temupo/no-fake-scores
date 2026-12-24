// Fill this in from the game's own code, then: node attack.mjs attack.config.mjs before
// Keep this file and attack.mjs out of the folder the website serves.
import { guardFlow } from './attack.mjs';

export default {
  // Only localhost, 127.0.0.1 or [::1] works.
  target: 'http://127.0.0.1:3000',
  // The project folder, seen from this file.
  project: '..',

  // Best: the script copies the project to a temp folder, starts it there, and removes it afterwards.
  // `command` is a list, or one string such as 'npm run dev'. `env` can point to a test database.
  run: { command: ['node', 'server.js'], env: { PORT: '3000' } },
  // If the game cannot run from a copy, leave out `run`, start it yourself on a test database, and give:
  // cleanup: async (api) => { /* remove every entry whose name contains "zztest" */ },

  // Real score files. The script checks they did not change.
  data: ['data/scores.json'],

  better: 'higher', // or 'lower' for a race
  decimals: false,  // true if real scores can be 12.5
  // An honest score, how long it takes to get (keep it to a few seconds), and anything else the game sends.
  // For a replay game use a function: (run) => ({ score, ms, more: { moves } }), working from run.seed.
  honest: { score: 20, ms: 2500, more: {} },
  // A score that is possible, but not seconds after starting.
  tooGood: 5000,

  // ALL public rows, not just the top ten. Or read the copied file: api.readJson('data/scores.json')
  // or api.readSqlite('data/scores.db', "SELECT name, score FROM nfs_scores WHERE status = 'public'")
  // If the fix moves the scores somewhere else, read the new place and fall back to the old one, so the same
  // config works before and after:
  list: async (api) => {
    const fixed = await api.get('/scores?limit=100');
    const answer = fixed.ok ? fixed : await api.get('/api/scores');
    return answer.json.map((r) => ({ name: r.name, score: r.score }));
  },

  // How the game sends a score TODAY. Keep this after the fix, to prove the old door is closed.
  old: { submit: (api, { name, score }) => api.post('/api/scores', { name, score }) },
  // How the fixed game sends one. guardFlow() fits score-routes.js.
  new: guardFlow({ base: '/scores' }),

  // Only for games with accounts: make or sign in a test player, and give back what its requests need.
  // newPlayer: async (api, name) => ({ headers: { cookie: '...' } }),

  // Files and folders the browser downloads. Searched for secret keys.
  browserFiles: ['public'],
  // How the page puts names on screen: 'innerHTML' or 'textContent'. Look it up in the code.
  namesShownWith: 'innerHTML',
  // Only if the browser can reach a (local, test) database without your server:
  // direct: async (api, { name, score }) => fetch('http://127.0.0.1:54321/rest/v1/scores', { ... }),
};
