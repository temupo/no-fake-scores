const http = require('node:http'), fs = require('node:fs'), crypto = require('node:crypto');
const sign = (t) => crypto.createHmac('sha256', 'do-not-share-me').update(t).digest('base64');
http.createServer((req, res) => {
  let text = '';
  req.on('data', (c) => { text += c; }).on('end', () => {
    const times = JSON.parse(fs.readFileSync('data/times.json', 'utf8'));
    if (req.method === 'POST' && req.url === '/time') {
      let b; try { b = JSON.parse(text); } catch { res.writeHead(400); return res.end('{}'); }
      if (b.sig !== sign(b.name + b.ms)) { res.writeHead(403); return res.end('{}'); }
      times[b.name] = b.ms;
      fs.writeFileSync('data/times.json', JSON.stringify(times));
      return res.end('{"ok":true}');
    }
    if (req.url === '/times') return res.end(JSON.stringify(times));
    res.writeHead(404); res.end('{}');
  });
}).listen(Number(process.env.PORT), '127.0.0.1');
