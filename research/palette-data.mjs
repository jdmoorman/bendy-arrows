// Export both palettes as JSON for the palette page:
//   node research/palette-data.mjs   (writes research/out/palettes.json)
// Walls are [x1,y1,x2,y2] lattice segments, tiles are [x,y] cells; verdicts per board size.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { wallTags, tileTags } from './palette-symmetry.mjs';

const dir = fileURLToPath(new URL('./out/', import.meta.url));

function parse(file, re) {
  const out = [];
  let cur = null;
  for (const l of readFileSync(dir + file, 'utf8').split('\n')) {
    const m = l.match(re);
    if (m) out.push((cur = { id: +m[1], a: m[2], b: m[3], rows: [] }));
    else if (cur && l.trim()) cur.rows.push(l.trimEnd());
  }
  return out;
}
const verdict = (v) => (v === 'ok' ? 'ok' : v.startsWith('NO(') ? v.slice(3, -1) : 'unknown');

// Taken out by taste (marked disliked: still on the palette page, never built from), with the level
// that showed each. Find a level's element with research/picker/element-of.py.
const disliked = new Set([
  'w6-166', // BwhEaig____8JEhEhEhEhOP_-WnQAAA
  'w6-72', // BwhU-MgS____-ZNqLjPH2AByABnYAFAAQAAA
  'w5-34', // Bwhc_EgSf____XGjAoNBqJP8gCgBQAP8dgBA
]);
const taste = (id, a, b) => (disliked.has(id) ? { a: 'disliked', b: 'disliked' } : { a, b });

const walls = [];
for (let n = 2; n <= 6; n++)
  for (const s of parse(`wall-palette-${n}.txt`, /^#(\d+) 8x8=(.*?) 10x10=(.*)$/)) {
    const segs = [];
    s.rows.forEach((line, y) =>
      [...line].forEach((ch, i) => {
        if (y % 2 === 0 && ch === '-' && i % 3 === 1) segs.push([(i - 1) / 3, y / 2, (i - 1) / 3 + 1, y / 2]);
        if (y % 2 === 1 && ch === '|') segs.push([i / 3, (y - 1) / 2, i / 3, (y + 1) / 2]);
      }),
    );
    // Straight lines are left out of the palette (ids of the rest stay as they were).
    if (segs.every((g) => g[1] === g[3] && g[1] === segs[0][1]) || segs.every((g) => g[0] === g[2] && g[0] === segs[0][0])) continue;
    let a = verdict(s.a), b = verdict(s.b);
    // 6-197: no dead end, but its three-tile pocket opens through one tile.
    if (n === 6 && s.id === 197) a = b = 'gateway';
    if (disliked.has(`w${n}-${s.id}`)) a = b = 'disliked';
    walls.push({ n, id: s.id, a, b, sym: wallTags(s.rows), segs });
  }

const retry = {};
for (const f of readdirSync(dir).filter((f) => /^black-palette-retry-\d-\d+\.txt$/.test(f)))
  for (const l of readFileSync(dir + f, 'utf8').split('\n')) {
    const m = l.match(/^(\d-\d+) 8x8=(\S+) 10x10=(\S+)/);
    if (m) retry[m[1]] = [m[2], m[3]];
  }
const tiles = [];
for (const f of readdirSync(dir).filter((f) => /^black-palette-\d-\d\.txt$/.test(f)))
  for (const s of parse(f, /^#(\d+) 8x8=(.*?) 10x10=(.*)$/)) {
    const n = +f.split('-')[2];
    const cells = [];
    s.rows.forEach((line, y) => line.split(' ').forEach((ch, x) => ch === 'X' && cells.push([x, y])));
    // Straight lines are left out, as with walls.
    if (cells.every((c) => c[0] === cells[0][0]) || cells.every((c) => c[1] === cells[0][1])) continue;
    const [a, b] = retry[`${n}-${s.id}`] ?? [s.a, s.b];
    tiles.push({ n, id: s.id, ...taste(`t${n}-${s.id}`, verdict(a), verdict(b)), sym: tileTags(s.rows), cells });
  }
tiles.sort((p, q) => p.n - q.n || p.id - q.id);

// Mixed shapes: elements in doubled coordinates (tile (2x+1,2y+1), walls on the even lines).
const MAPS = [['|', ([x, y]) => [-x, y]], ['-', ([x, y]) => [x, -y]], ['\\', ([x, y]) => [y, x]], ['/', ([x, y]) => [-y, -x]], ['2', ([x, y]) => [-x, -y]], ['4', ([x, y]) => [-y, x]]];
const ekey = (els) => {
  // Shift by even amounts so a tile never lands on a wall's spot.
  const mx = Math.min(...els.map((e) => e[0])) & ~1;
  const my = Math.min(...els.map((e) => e[1])) & ~1;
  return els.map(([x, y]) => `${x - mx},${y - my}`).sort().join(' ');
};
const mixedTags = (els) => MAPS.filter(([, f]) => ekey(els.map(f)) === ekey(els)).map(([t]) => t).join('');
const mixed = [];
for (const f of readdirSync(dir).filter((f) => /^mixed-palette-\dw\dt-\d\.txt$/.test(f))) {
  const g = f.slice(14, 18);
  for (const l of readFileSync(dir + f, 'utf8').split('\n')) {
    const m = l.match(/^#(\d+) 8x8=(.*?) 10x10=(.*?) els=(.*)$/);
    if (!m) continue;
    const els = JSON.parse(m[4]);
    mixed.push({ g, n: +g[0] + +g[2], id: +m[1], ...taste(`${g}-${+m[1]}`, verdict(m[2]), verdict(m[3])), sym: mixedTags(els), els });
  }
}
mixed.sort((p, q) => (p.g < q.g ? -1 : p.g > q.g ? 1 : p.id - q.id));

writeFileSync(dir + 'palettes.json', JSON.stringify({ walls, tiles, mixed }));
const sum = (xs) => `${xs.length} shapes, ${xs.filter((s) => s.a === 'ok' || s.b === 'ok').length} fine, ${xs.filter((s) => s.sym).length} symmetric`;
console.log('walls', sum(walls), '| tiles', sum(tiles), '| mixed', sum(mixed));
