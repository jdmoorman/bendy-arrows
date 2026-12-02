// Classic levels built from one palette element at a time (turned and mirrored freely):
//   node research/element-levels/run.mjs [--palettes walls,tiles,mixed] [--sizes 6,7,8,9,10]
//     [--tries 20] [--jobs 10] [--only ID,ID…]
// For each fine element and size, `ba classic --difficulty veryhard --build max` tries
// --tries seeds (the builds land on every difficulty up to their best). Each build's levels go
// to research/out/element-levels/levels.jsonl as it finishes, with the element and size; a
// rerun skips the builds already done (research/out/element-levels/done.txt). The progress bar
// prints on this shell's output. Needs research/out/palettes.json (research/palette-data.mjs)
// and native/target/release/ba.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const out = `${root}research/out/element-levels/`;
mkdirSync(out, { recursive: true });
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? def : args[i + 1];
};
const palettes = opt('palettes', 'walls,tiles,mixed').split(',');
const sizes = opt('sizes', '6,7,8,9,10').split(',').map(Number);
const tries = +opt('tries', 20);
const jobs = +opt('jobs', cpus().length);
const only = opt('only', '') ? new Set(opt('only', '').split(',')) : null;

const D = JSON.parse(readFileSync(`${root}research/out/palettes.json`, 'utf8'));
const fine = (s) => s.a === 'ok' || s.b === 'ok';
const els = (s) => s.els ?? (s.cells ? s.cells.map(([x, y]) => [2 * x + 1, 2 * y + 1]) : s.segs.map(([a, b, c, d]) => [a + c, b + d]));
const idOf = (pal, s) => (pal === 'mixed' ? `${s.g}-${s.id}` : `${pal[0]}${s.n}-${s.id}`);

const done = new Set(existsSync(out + 'done.txt') ? readFileSync(out + 'done.txt', 'utf8').split('\n').filter(Boolean) : []);
const todo = [];
for (const pal of palettes)
  for (const s of D[pal].filter(fine)) {
    const id = idOf(pal, s);
    if (only && !only.has(id)) continue;
    for (const n of sizes) if (!done.has(`${id} ${n}`)) todo.push({ pal, id, n, els: JSON.stringify(els(s)) });
  }

// A palette at a time (walls, then tiles, then mixed), smallest boards first so results come
// early.
todo.sort((a, b) => palettes.indexOf(a.pal) - palettes.indexOf(b.pal) || a.n - b.n);
const total = todo.length;
let finished = 0;
let levels = 0;
const t0 = Date.now();
const fmt = (s) => (!isFinite(s) ? '?' : s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(Math.round(s % 60)).padStart(2, '0')}` : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`);
const tty = process.stdout.isTTY;
function bar() {
  const el = (Date.now() - t0) / 1000;
  const rate = finished / el;
  const fill = Math.round((finished / Math.max(total, 1)) * 30);
  const line = `${String(Math.round((finished / Math.max(total, 1)) * 100)).padStart(3)}%|${'█'.repeat(fill)}${' '.repeat(30 - fill)}| ${finished}/${total} builds, ${levels} levels [${fmt(el)}<${fmt((total - finished) / rate)}]`;
  process.stdout.write(tty ? `\r${line}  ` : `${line}\n`);
}
const timer = setInterval(bar, tty ? 1000 : 10000);
bar();

function build(job) {
  return new Promise((resolve) => {
    const p = spawn(`${root}native/target/release/ba`, ['classic', '--size', `${job.n}x${job.n}`, '--difficulty', 'veryhard', '--build', 'max', '--elements', job.els, '--rotate', '--reflect', '--tries', String(tries), '--seed', '1', '--threads', '1'], { stdio: ['ignore', 'pipe', 'ignore'] });
    // Each level written as soon as it's found.
    let text = '';
    p.stdout.on('data', (d) => {
      text += d;
      const lines = text.split('\n');
      text = lines.pop();
      const found = lines.filter((l) => l.startsWith('{')).map((l) => `{"element":"${job.id}","palette":"${job.pal}",${l.slice(1)}`);
      if (found.length) appendFileSync(out + 'levels.jsonl', found.join('\n') + '\n');
      levels += found.length;
    });
    p.on('exit', (code) => {
      // A killed build isn't done: a rerun builds it again.
      if (code === 0) appendFileSync(out + 'done.txt', `${job.id} ${job.n}\n`);
      finished++;
      resolve();
    });
  });
}

let next = 0;
await Promise.all(
  Array.from({ length: jobs }, async () => {
    while (next < todo.length) await build(todo[next++]);
  }),
);
clearInterval(timer);
bar();
if (tty) process.stdout.write('\n');
console.log(`done: research/out/element-levels/levels.jsonl`);
