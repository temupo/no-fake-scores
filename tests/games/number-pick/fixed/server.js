import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { createScoreRoutes, toNode } from './kit/score-routes.js';
import { db, guard } from './guard.js';
db.exec('CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, name TEXT, session TEXT); CREATE TABLE IF NOT EXISTS joins (at INTEGER)');
const getPlayer = async (request) => {
  const session = request.headers.get('cookie')?.match(/session=([\w-]+)/)?.[1];
  return session ? db.prepare('SELECT id, name FROM users WHERE session = ?').get(session) : null;
};
const scores = toNode(createScoreRoutes(guard, { base: '/scores', ip: 'direct', getPlayer }));
const send = (res, code, body, more = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...more }); res.end(JSON.stringify(body)); };
createServer(async (req, res) => {
  if (await scores(req, res)) return;
  let text = ''; for await (const c of req) text += c;
  if (req.url === '/api/join') {
    // The game's own sign-up needs a limit too, or one person can make a crowd. And no two accounts with one name.
    const name = String(JSON.parse(text).name).trim();
    if (db.prepare('SELECT COUNT(*) AS n FROM joins WHERE at > ?').get(Date.now() - 3_600_000).n >= 80) return send(res, 429, { ok: false });
    if (db.prepare('SELECT 1 FROM users WHERE lower(name) = lower(?)').get(name)) return send(res, 409, { ok: false });
    db.prepare('INSERT INTO joins VALUES (?)').run(Date.now());
    const session = randomUUID();
    db.prepare('INSERT INTO users (name, session) VALUES (?, ?)').run(name, session);
    return send(res, 200, { ok: true }, { 'set-cookie': `session=${session}; HttpOnly; SameSite=Lax` });
  }
  send(res, 404, {});
}).listen(Number(process.env.PORT), '127.0.0.1');
