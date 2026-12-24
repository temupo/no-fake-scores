import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createScoreRoutes, toNode } from './kit/score-routes.js';
import { guard } from './guard.js';
const scores = toNode(createScoreRoutes(guard, { base: '/scores', ip: 'direct' }));
const FILES = { '/': ['public/index.html', 'text/html'], '/game.js': ['public/game.js', 'text/javascript'], '/score-client.js': ['kit/score-client.js', 'text/javascript'] };
createServer(async (req, res) => {
  if (await scores(req, res)) return;
  const file = FILES[req.url];
  res.writeHead(file ? 200 : 404, { 'content-type': file?.[1] ?? 'text/plain' });
  res.end(file ? readFileSync(file[0]) : 'not found');
}).listen(Number(process.env.PORT), '127.0.0.1');
