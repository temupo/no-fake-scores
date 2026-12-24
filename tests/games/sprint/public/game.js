// Track 100 long, top speed 50 a second: 2 seconds at the very best.
const LENGTH = 100, TOP_SPEED = 50;
const SIGN_SECRET = 'do-not-share-me';
async function submitTime(name, ms) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SIGN_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(name + ms));
  return fetch('/time', { method: 'POST', body: JSON.stringify({ name, ms, sig: btoa(String.fromCharCode(...new Uint8Array(sig))) }) });
}
