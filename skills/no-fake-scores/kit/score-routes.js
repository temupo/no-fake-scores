// Turns a guard into web addresses. Uses the standard Request and Response, so the same
// code fits plain Node, Express, Next.js route handlers and Cloudflare Workers.
//
//   GET  {base}             the public list
//   POST {base}/start       a run begins
//   POST {base}/checkpoint  the score so far (optional)
//   POST {base}/finish      the run ended

const CODES = { saved: 200, review: 200, started: 200, noted: 200, 'name-taken': 409, 'too-many-names': 409, 'slow-down': 429, 'unknown-run': 410, refused: 422 };

export function createScoreRoutes(guard, {
  base = '/scores',
  // Where the visitor's address comes from: 'direct' (no proxy in front), or the header YOUR host sets, such as
  // 'x-forwarded-for' or 'cf-connecting-ip'. Leave out if unsure: then only the limits for everybody together apply.
  ip = null,
  // With accounts: async (request) => ({ id, name }) from your own login check, or null when not signed in.
  getPlayer = null,
  maxBody = 100_000,
} = {}) {
  const json = (body, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  });
  const bad = (message, status = 400) => json({ ok: false, status: 'bad-request', message }, status);

  // Gives back a Response, or null when the address is not one of ours.
  return async function handle(request, { address = null } = {}) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '');
    if (path !== base && !path.startsWith(base + '/')) return null;
    const action = path.slice(base.length + 1);

    if (!action) {
      if (request.method !== 'GET') return bad('Scores go in through the game.', 405);
      return json(await guard.top({ board: url.searchParams.get('board') ?? 'main', limit: url.searchParams.get('limit') ?? 10 }));
    }
    if (!['start', 'checkpoint', 'finish'].includes(action)) return bad('Not found.', 404);
    if (request.method !== 'POST') return bad('Use POST.', 405);
    // Another website cannot send this type from a visitor's browser without being let in first.
    if (!/^application\/json\b/i.test(request.headers.get('content-type') ?? '')) return bad('Send JSON.', 415);

    const text = await readText(request, maxBody);
    if (text === null) return bad('Too big.', 413);
    let body;
    try { body = JSON.parse(text || '{}'); } catch { return bad('Not JSON.'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return bad('Not JSON.');

    const visitor = !ip ? null : ip === 'direct' ? address
      // A visitor can write their own address at the front of this header. The last one was added by the host.
      : request.headers.get(ip)?.split(',').at(-1).trim() || null;
    const who = { key: body.key };
    let name = body.name;
    if (getPlayer) {
      const player = await getPlayer(request);
      if (!player?.id) return json({ ok: false, status: 'sign-in', message: 'Please sign in to save a score.' }, 401);
      who.player = player.id; who.key = undefined; name = player.name;
    }
    const { run, score, level, moves, board, lateMs } = body;
    const result = action === 'start' ? await guard.start({ ...who, board, lateMs, ip: visitor })
      : action === 'checkpoint' ? await guard.checkpoint({ ...who, run, score })
      : await guard.finish({ ...who, run, score, level, moves, name, ip: visitor });
    return json(result, CODES[result.status] ?? 400);
  };
}

async function readText(request, max) {
  if (Number(request.headers.get('content-length')) > max) return null;
  if (!request.body) return '';
  const parts = [];
  let size = 0;
  const decoder = new TextDecoder();
  for (const reader = request.body.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) return parts.join('') + decoder.decode();
    if ((size += value.byteLength) > max) { await reader.cancel(); return null; }
    parts.push(decoder.decode(value, { stream: true }));
  }
}

// For plain Node and Express: (req, res, next). Without `next`, gives back false when the address is not ours.
export function toNode(handle, { maxBody = 1_000_000 } = {}) {
  return async (req, res, next) => {
    try {
      const url = 'http://game.invalid' + (req.originalUrl ?? req.url);
      let body;
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        if (req.body !== undefined) body = typeof req.body === 'string' || req.body instanceof Uint8Array ? req.body : JSON.stringify(req.body); // express.json() already read it
        else {
          // Only read messages meant for us, so the game's other addresses still get theirs.
          const probe = await handle(new Request(url, { method: 'HEAD' }));
          if (probe) {
            const parts = [];
            let size = 0;
            for await (const part of req) { if ((size += part.length) <= maxBody) parts.push(part); }
            body = size > maxBody ? ' '.repeat(maxBody + 1) : Buffer.concat(parts);
          }
        }
      }
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (k !== 'content-length') headers.set(k, Array.isArray(v) ? v.join(', ') : v);
      const answer = await handle(new Request(url, { method: req.method, headers, body }), { address: req.socket?.remoteAddress ?? null });
      if (!answer) return next ? next() : false;
      res.writeHead(answer.status, Object.fromEntries(answer.headers));
      res.end(await answer.text());
      return true;
    } catch (error) {
      if (next) return next(error);
      console.error('no-fake-scores:', error);
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
      res.end('{"ok":false,"status":"error","message":"Something went wrong. Please try again."}');
      return true;
    }
  };
}
