import { createScoreClient } from './score-client.js';
const scores = createScoreClient({ base: '/scores' });
let score = 0, last = 0, run = null, timer;
const $ = (id) => document.getElementById(id);
const add = (n) => { score += n; $('score').textContent = score; };
$('coin').onclick = () => { if (run && Date.now() - last >= 100) { last = Date.now(); add(1); } };
$('gold').onclick = () => { if (run) add(25); $('gold').hidden = true; };
setInterval(() => { $('gold').hidden = false; }, 10_000);
$('start').onclick = () => {
  score = 0; add(0); run = scores.start(); $('msg').textContent = 'go!';
  clearInterval(timer); timer = setInterval(() => run?.checkpoint(score), 5000);
};
$('end').onclick = async () => {
  if (!run) return;
  const answer = await run.finish({ score, name: $('name').value });
  $('msg').textContent = answer.message;
  if (answer.ok) { run = null; clearInterval(timer); }
  show();
};
async function show() {
  $('list').replaceChildren(...(await scores.top()).map((r) => { const li = document.createElement('li'); li.textContent = `${r.name} ${r.score}`; return li; }));
}
show();
