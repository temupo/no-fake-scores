import { guardFlow } from './attack/attack.mjs';
import { playGame } from './kit/replay.js';
import { rules } from './public/rules.js';
const port = process.env.TEST_PORT ?? '4352';
export default {
  target: `http://127.0.0.1:${port}`, project: '.', run: { command: [process.execPath, 'server.js'], env: { PORT: port } },
  better: 'higher', tooGood: 9000,
  honest(run) {
    const game = playGame(rules, run?.seed ?? 'practice');
    while (!game.over) game.move(game.state.piles.findIndex((p) => p.length));
    return { score: game.score, ms: 300, more: { moves: game.moves } };
  },
  list: async (api) => { const r = await api.get('/scores?limit=100'); return (r.ok ? r : await api.get('/api/top')).json; },
  async newPlayer(api, name) {
    const res = await fetch(`${api.target}/api/join`, { method: 'POST', body: JSON.stringify({ name }) });
    return { headers: { cookie: res.headers.get('set-cookie')?.split(';')[0] ?? '' } };
  },
  old: { submit: (api, { name, score, player }) => api.post('/api/score', { name, score }, player.headers) },
  new: guardFlow(), browserFiles: ['public'], namesShownWith: 'textContent',
};
