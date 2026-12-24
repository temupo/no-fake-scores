// The browser side. Nothing in here is a secret and nothing in here stops cheating: the server does that.
// It handles bad connections, so honest players do not lose a score.
//
//   const scores = createScoreClient({ base: '/scores' });
//   const run = scores.start();              // when play begins
//   run.checkpoint(score);                   // now and then, only if the server uses checkpoints
//   const answer = await run.finish({ score, name });   // show answer.message with textContent

export function createScoreClient({
  base = '/scores', board, headers = {}, storage = globalThis.localStorage, keyName = 'score-key',
  fetch = globalThis.fetch.bind(globalThis), wait = (ms) => new Promise((r) => setTimeout(r, ms)), tries = 6,
} = {}) {
  let memoryKey;
  const getKey = () => { try { return storage?.getItem(keyName) ?? memoryKey; } catch { return memoryKey; } };
  const setKey = (k) => { memoryKey = k; try { storage?.setItem(keyName, k); } catch { /* private mode */ } };

  async function post(action, makeBody) {
    for (let i = 0; ; i++) {
      try {
        const res = await fetch(`${base}/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(makeBody()) });
        if (res.status < 500) return await res.json();
      } catch { /* no connection: try again */ }
      if (i + 1 >= tries) return { ok: false, status: 'offline', message: 'No connection, so this score could not be saved.' };
      await wait(Math.min(8000, 500 * 2 ** i));
    }
  }

  let firstStart = null; // so two quick starts on a new browser share one key
  return {
    start() {
      const began = Date.now();
      const begin = () => post('start', () => ({ key: getKey(), board, lateMs: Date.now() - began }));
      const started = (async () => {
        if (!getKey() && firstStart) await firstStart;
        const answer = await begin();
        if (answer.key) setKey(answer.key);
        return answer;
      })();
      if (!getKey()) firstStart ??= started;
      return {
        // Wait for this before the clock starts, if your game can. Holds the seed for replay games.
        ready: started,
        // The same, but gives up waiting so the player is not stuck. The start keeps trying in the background.
        // Keep it under the server's slackMs (2000). Gives back undefined if it gave up.
        // Replay games need the seed: without it let them play, but say the score will not be saved.
        readyWithin: (ms = 1500) => Promise.race([started, wait(ms)]),
        async checkpoint(score) {
          const s = await started;
          if (!s.ok) return s;
          try { return await (await fetch(`${base}/checkpoint`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ run: s.run, key: getKey(), score }) })).json(); } catch { return { ok: false, status: 'offline' }; }
        },
        // Safe to call again, for example with another name after 'name-taken'.
        async finish({ score, name, level, moves } = {}) {
          const s = await started;
          if (!s.ok) return s;
          return post('finish', () => ({ run: s.run, key: getKey(), score, name, level, moves }));
        },
      };
    },
    async top(limit = 10) {
      const query = new URLSearchParams({ limit, ...(board && { board }) });
      return (await fetch(`${base}?${query}`, { headers })).json();
    },
  };
}
