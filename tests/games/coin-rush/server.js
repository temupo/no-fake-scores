import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
const FILE = 'data/scores.json';
const send = (res, code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type }); res.end(type === 'application/json' ? JSON.stringify(body) : body); };
createServer(async (req, res) => {
  if (req.url === '/api/scores' && req.method === 'POST') {
    let text = ''; for await (const c of req) text += c;
    try {
      const { name, score } = JSON.parse(text);
      const list = JSON.parse(readFileSync(FILE, 'utf8'));
      list.push({ name, score, at: new Date().toISOString() });
      writeFileSync(FILE, JSON.stringify(list));
      return send(res, 200, { ok: true });
    } catch { return send(res, 400, { ok: false }); }
  }
  if (req.url === '/api/scores') return send(res, 200, JSON.parse(readFileSync(FILE, 'utf8')).sort((a, b) => b.score - a.score));
  if (req.url === '/') return send(res, 200, readFileSync('public/index.html'), 'text/html');
  if (req.url === '/game.js') return send(res, 200, readFileSync('public/game.js'), 'text/javascript');
  send(res, 404, {});
}).listen(Number(process.env.PORT), '127.0.0.1');
