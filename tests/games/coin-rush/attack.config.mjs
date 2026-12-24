import { guardFlow } from './attack/attack.mjs';
const port = process.env.TEST_PORT ?? '4351';
export default {
  target: `http://127.0.0.1:${port}`, project: '.', run: { command: [process.execPath, 'server.js'], env: { PORT: port } },
  data: ['data/scores.json'], better: 'higher', honest: { score: 20, ms: 2500 }, tooGood: 5000,
  list: async (api) => (await (async () => { const r = await api.get('/scores?limit=100'); return r.ok ? r : api.get('/api/scores'); })()).json,
  old: { submit: (api, { name, score }) => api.post('/api/scores', { name, score }) },
  new: guardFlow(), browserFiles: ['public'], namesShownWith: 'innerHTML',
};
