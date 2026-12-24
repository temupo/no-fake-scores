const http = require('node:http'), fs = require('node:fs');
import('./guard.mjs').then(({ scores }) => {
  http.createServer(async (req, res) => {
    if (await scores(req, res)) return;
    if (req.url === '/game.js') return res.end(fs.readFileSync('public/game.js'));
    res.writeHead(404); res.end('{}');
  }).listen(Number(process.env.PORT), '127.0.0.1');
});
