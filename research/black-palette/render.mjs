// Pack the black-palette results into numbered ASCII pages:
//   node research/black-palette/render.mjs > research/out/black-palette-rendered.txt
// X = black tile, . = open tile; in impossible shapes * marks a dead-end tile and O a sealed one.
// Labels end with the shape's symmetries in brackets (see research/palette-symmetry.mjs).
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tileTags } from '../palette-symmetry.mjs';

const dir = fileURLToPath(new URL('../out/', import.meta.url));
const WIDTH = 96;

// Verdicts from the retry pass (research/black-palette/retry-*.test.ts) replace first-pass unknowns.
const retried = new Map();
for (const f of readdirSync(dir).filter((f) => f.startsWith('black-palette-retry-')))
  for (const l of readFileSync(dir + f, 'utf8').split('\n')) {
    const m = l.match(/^(\d+-\d+) 8x8=(.*?) 10x10=(.*)$/);
    if (m) retried.set(m[1], { a: m[2], b: m[3] });
  }

function load(n) {
  const out = [];
  for (const f of readdirSync(dir).filter((f) => f.startsWith(`black-palette-${n}-`) && f.endsWith('.txt'))) {
    let cur = null;
    for (const l of readFileSync(dir + f, 'utf8').split('\n')) {
      const m = l.match(/^#(\d+) 8x8=(.*?) 10x10=(.*)$/);
      if (m) out.push((cur = { id: +m[1], a: m[2], b: m[3], rows: [], ...retried.get(`${n}-${m[1]}`) }));
      else if (cur && l) cur.rows.push(l);
    }
  }
  return out.sort((x, y) => x.id - y.id);
}

function mark(rows) {
  const g = rows.map((r) => r.split(' '));
  const H = g.length, W = g[0].length;
  const open = (y, x) => y < 0 || x < 0 || y >= H || x >= W || g[y][x] !== 'X';
  return g.map((r, y) =>
    r.map((ch, x) => {
      if (ch === 'X') return ch;
      const d = open(y - 1, x) + open(y + 1, x) + open(y, x - 1) + open(y, x + 1);
      return d === 0 ? 'O' : d === 1 ? '*' : ch;
    }).join(' '),
  );
}

function pack(blocks) {
  const rows = [];
  let row = [], w = 0;
  for (const b of blocks) {
    const bw = Math.max(...b.map((l) => l.length)) + 4;
    if (w + bw > WIDTH && row.length) (rows.push(row), (row = []), (w = 0));
    row.push([b, bw]);
    w += bw;
  }
  if (row.length) rows.push(row);
  return rows
    .map((r) => {
      const h = Math.max(...r.map(([b]) => b.length));
      return Array.from({ length: h }, (_, i) => r.map(([b, bw]) => (b[i] ?? '').padEnd(bw)).join('').trimEnd()).join('\n');
    })
    .join('\n\n');
}

const verdict = (s) => (s.a === 'ok' || s.b === 'ok' ? 'fine' : s.a.startsWith('NO') ? s.a.slice(3, -1) : 'unknown');
const sym = (rows) => (tileTags(rows) ? ` [${tileTags(rows)}]` : '');
const tag = (s) => (s.a !== 'ok' && s.b === 'ok' ? '†' : ''); // † = solved on 10×10, not shown solvable on 8×8
for (const kind of ['fine', 'unknown', 'dead end', 'sealed tile', 'colour imbalance']) {
  for (let n = 2; n <= 6; n++) {
    const bs = load(n).filter((s) => verdict(s) === kind);
    if (!bs.length) continue;
    console.log(`== ${kind.toUpperCase()}: ${n} tiles (${bs.length}) ==\n`);
    console.log(pack(bs.map((s) => [`${n}-${s.id}${tag(s)}${sym(s.rows)}`, ...(kind === 'fine' ? s.rows : mark(s.rows))])) + '\n');
  }
}
