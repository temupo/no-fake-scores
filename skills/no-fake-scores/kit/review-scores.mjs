// For the owner. Look at held scores and tidy the list. It never deletes: hidden scores can come back.
//
//   node review-scores.mjs ./guard.js check          public scores that look impossible (changes nothing)
//   node review-scores.mjs ./guard.js waiting        scores held for a check
//   node review-scores.mjs ./guard.js hidden         scores you hid
//   node review-scores.mjs ./guard.js approve <id>   put it on the public list
//   node review-scores.mjs ./guard.js hide <id>      take it off the public list
//
// The backup goes next to the score file.
// guard.js is your own file that has `export const guard = createGuard(...)`.
import { existsSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [file, command = 'check', ...ids] = process.argv.slice(2);
const stop = (text) => { console.error(text); process.exit(2); };
if (!file || !existsSync(file)) stop('Usage: node review-scores.mjs ./guard.js check|waiting|hidden|approve|hide [id]');
const { guard } = await import(pathToFileURL(resolve(file)));
if (!guard?.listAll) stop(`${file} does not export a guard.`);

const show = (rows, empty) => {
  if (!rows.length) return console.log(empty);
  // Names come from strangers. JSON keeps odd characters from messing with the terminal.
  for (const r of rows) console.log(`${r.id}  ${r.score}  ${JSON.stringify(r.name)}  ${r.at ? new Date(r.at).toISOString().slice(0, 16).replace('T', ' ') : 'no date'}  ${r.board}  ${r.reason ?? ''}`);
};

if (command === 'check') {
  const { impossible, unsure } = await guard.suspicious();
  if (impossible.length) { console.log(`${impossible.length} impossible:`); show(impossible); }
  else console.log('No score breaks the limits.');
  if (unsure.length) {
    console.log(`\nCould not judge ${unsure.length} old score${unsure.length === 1 ? '' : 's'}: there is no record of how long the game took. Look at the best ones yourself:`);
    show(unsure.slice(0, 10));
  }
}
else if (command === 'waiting') show(await guard.listAll('review'), 'Nothing is waiting.');
else if (command === 'hidden') show(await guard.listAll('hidden'), 'Nothing is hidden.');
else if (command === 'approve' || command === 'hide') {
  if (!ids.length) stop('Which one? Give the id from the list.');
  if (!guard.store.backup) stop('This store cannot make a backup by itself. Make one first, then call guard.hide(id) or guard.approve(id).');
  const data = guard.store.file && resolve(guard.store.file);
  if (!data) stop('This store has no file to put a backup next to. Make one yourself first.');
  if (/[\\/](?:public|static|www|htdocs|dist)[\\/]/i.test(data)) stop(`${data} looks like it is in a folder the website serves, so anyone could download it. Move the score file out of there first.`);
  const backup = join(dirname(data), `${basename(data)}-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.bak`);
  await guard.store.backup(backup);
  console.log('Backup: ' + backup);
  for (const id of ids) {
    let row;
    try { row = await guard[command](id); } catch (error) { console.log(`${id}: ${error.message}`); continue; }
    if (row?.gotName) {
      console.log(`Done. This player now owns the name ${JSON.stringify(row.name)}, and new scores under it go straight on the list.`);
      console.log(row.status === 'public' ? `Their score ${row.score} is on the public list.` : `Their score ${row.score} is not shown, because ${JSON.stringify(row.name)} already has a better one there.`);
    } else console.log(row ? `${id} is now ${row.status}${row.reason ? ` (${row.reason})` : ''}` : `${id} was not found`);
  }
} else stop('Unknown command: ' + command);
