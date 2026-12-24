let score = 0, last = 0;
const $ = (id) => document.getElementById(id);
const add = (n) => { score += n; $('score').textContent = score; };
// One coin every 100 ms at most. A gold coin worth 25 shows up every 10 seconds.
$('coin').onclick = () => { if (Date.now() - last >= 100) { last = Date.now(); add(1); } };
$('gold').onclick = () => { add(25); $('gold').hidden = true; };
setInterval(() => { $('gold').hidden = false; }, 10_000);
$('start').onclick = () => { score = 0; add(0); };
async function submitScore() {
  await fetch('/api/scores', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: $('name').value, score }) });
  show();
}
$('end').onclick = submitScore;
async function show() {
  const list = await (await fetch('/api/scores')).json();
  $('list').innerHTML = list.slice(0, 10).map((r) => `<li>${r.name} ${r.score}</li>`).join('');
}
show();
