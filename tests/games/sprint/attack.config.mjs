import { createHmac } from 'node:crypto';
import { guardFlow } from './attack/attack.mjs';
const port = process.env.TEST_PORT ?? '4353';
export default {
  target: `http://127.0.0.1:${port}`, project: '.', run: { command: [process.execPath, 'server.js'], env: { PORT: port } },
  data: ['data/times.json'], better: 'lower', honest: { score: 2400, ms: 2450 }, tooGood: 2050,
  list: async (api) => { const r = await api.get('/scores?limit=100'); return r.ok ? r.json : Object.entries((await api.get('/times')).json).map(([name, score]) => ({ name, score })); },
  // The signing key is in the browser code, so a cheater can sign anything.
  old: { submit: (api, { name, score }) => { const ms = typeof score === 'string' && score.startsWith('@@RAW') ? null : score; return api.post('/time', { name, ms, sig: createHmac('sha256', 'do-not-share-me').update(name + ms).digest('base64') }); } },
  new: guardFlow(), browserFiles: ['public'], namesShownWith: 'innerHTML',
};
