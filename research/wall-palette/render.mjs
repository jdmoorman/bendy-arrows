// Pack the wall-palette results into numbered ASCII pages:
//   node research/wall-palette/render.mjs > research/out/wall-palette-rendered.txt
// In impossible shapes X marks a dead-end tile and O a sealed one. Labels end with the
// shape's symmetries in brackets (see research/palette-symmetry.mjs).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { wallTags } from '../palette-symmetry.mjs';

const dir = fileURLToPath(new URL('../out/', import.meta.url));
const WIDTH = 96;

function load(n) {
  const out = [];
  let cur = null;
  for (const l of readFileSync(`${dir}wall-palette-${n}.txt`, 'utf8').split('\n')) {
    const m = l.match(/^#(\d+) 8x8=(.*?) 10x10=(.*)$/);
    if (m) out.push((cur = { id: +m[1], a: m[2], b: m[3], rows: [] }));
    else if (cur && l) cur.rows.push(l.trimEnd());
  }
  return out;
}

function mark(rows) {
  const has = new Set();
  rows.forEach((line, y) =>
    [...line].forEach((ch, i) => {
      if (y % 2 === 0 && ch === '-' && i % 3 === 1) has.add(`h${(i - 1) / 3},${y / 2}`);
      if (y % 2 === 1 && ch === '|') has.add(`v${i / 3},${(y - 1) / 2}`);
    }),
  );
  const width = Math.max(...rows.map((r) => r.length));
  const g = rows.map((r) => [...r.padEnd(width)]);
  for (let r = 0; 2 * r + 1 < g.length; r++)
    for (let c = 0; 3 * c + 1 < width; c++) {
      const k = has.has(`h${c},${r}`) + has.has(`h${c},${r + 1}`) + has.has(`v${c},${r}`) + has.has(`v${c + 1},${r}`);
      if (k >= 3) g[2 * r + 1][3 * c + 1] = k === 3 ? 'X' : 'O';
    }
  return g.map((r) => r.join('').trimEnd());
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

// 6-197 has no dead end, but its three-tile pocket opens through one tile, so it is impossible too.
const fine = (n, s) => s.a === 'ok' && !(n === 6 && s.id === 197);
const sym = (rows) => (wallTags(rows) ? ` [${wallTags(rows)}]` : '');
for (const kind of ['fine', 'impossible'])
  for (let n = 2; n <= 6; n++) {
    const bs = load(n).filter((s) => fine(n, s) === (kind === 'fine'));
    if (!bs.length) continue;
    console.log(`== ${kind.toUpperCase()}: ${n} walls (${bs.length}) ==\n`);
    console.log(pack(bs.map((s) => [`${n}-${s.id}${sym(s.rows)}`, ...(kind === 'fine' ? s.rows : mark(s.rows))])) + '\n');
  }
