// Progress bar for a palette search: node research/wall-palette/progress.mjs [wall-palette|black-palette|mixed-palette]
// Counts the "#" lines (one per shape) in research/out/<name>-*.txt.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../out/', import.meta.url));
const NAME = process.argv[2] ?? 'wall-palette';
const TOTAL = { 'wall-palette': 2 + 5 + 16 + 55 + 222, 'black-palette': 2 + 5 + 22 + 94 + 524, 'mixed-palette': 6055 }[NAME];
const fmt = (s) => (s === Infinity || isNaN(s) ? '?' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`);

function tick() {
  const files = readdirSync(dir).filter((f) => f.startsWith(NAME + '-') && /^[\w-]+-\d[\w-]*\.txt$/.test(f) && !f.includes('show'));
  if (!files.length) return process.stdout.write('\rwaiting for output…');
  let done = 0;
  let start = Infinity;
  for (const f of files) {
    const path = dir + f;
    start = Math.min(start, statSync(path).birthtimeMs);
    done += readFileSync(path, 'utf8').split('\n').filter((l) => l.startsWith('#')).length;
  }
  const el = (Date.now() - start) / 1000;
  const rate = done / el;
  const width = 30;
  const fill = Math.min(width, Math.round((done / TOTAL) * width));
  process.stdout.write(
    `\r${String(Math.round((done / TOTAL) * 100)).padStart(3)}%|${'█'.repeat(fill)}${' '.repeat(width - fill)}| ${done}/${TOTAL} [${fmt(el)}<${fmt((TOTAL - done) / rate)}, ${rate.toFixed(2)} shapes/s]  `,
  );
  if (done >= TOTAL) (process.stdout.write('\n'), process.exit(0));
}
// On a terminal the bar redraws in place every second; written to a file (a background
// shell), it adds a line every 5 seconds instead.
const tty = process.stdout.isTTY;
const write = process.stdout.write.bind(process.stdout);
if (!tty) process.stdout.write = (s) => (s.startsWith('\r') ? write(s.slice(1).trimEnd() + '\n') : write(s));
tick();
setInterval(tick, tty ? 1000 : 5000);
