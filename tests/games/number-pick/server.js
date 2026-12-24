import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
const db = new DatabaseSync('data/game.db');
db.exec('CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, name TEXT, session TEXT); CREATE TABLE IF NOT EXISTS scores (name TEXT PRIMARY KEY, score)');
const send = (res, code, body, more = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...more }); res.end(JSON.stringify(body)); };
createServer(async (req, res) => {
  let text = ''; for await (const c of req) text += c;
  try {
    if (req.url === '/api/join') {
      const session = randomUUID();
      db.prepare('INSERT INTO users (name, session) VALUES (?, ?)').run(JSON.parse(text).name, session);
      return send(res, 200, { ok: true }, { 'set-cookie': `session=${session}; HttpOnly; SameSite=Lax` });
    }
    if (req.url === '/api/score') {
      const { name, score } = JSON.parse(text);
      db.prepare('INSERT INTO scores VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET score = max(score, excluded.score)').run(name, score);
      return send(res, 200, { ok: true });
    }
    if (req.url === '/api/top') return send(res, 200, db.prepare('SELECT name, score FROM scores ORDER BY score DESC').all());
    send(res, 404, {});
  } catch { send(res, 500, {}); }
}).listen(Number(process.env.PORT), '127.0.0.1');
