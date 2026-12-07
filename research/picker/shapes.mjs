// Element shape bonus for the picker: symmetric shapes score, nothing is penalised.
// 0.25 for each symmetry in the palette's tag (mirror lines and turns), plus up to 1 for near
// symmetry: how far past two thirds of its parts the shape's best turn or mirror (any centre)
// lands on parts of the same kind.
//   node research/picker/shapes.mjs [element…]   scores (all elements by default, best first)
import fs from 'fs';

const pal = JSON.parse(fs.readFileSync(new URL('../out/palettes.json', import.meta.url), 'utf8'));
const elems = {};
const tags = {};
// Parts on the doubled grid: a tile at (2x+1, 2y+1), a wall at the midpoint of its segment.
for (const e of pal.walls) (elems['w' + e.n + '-' + e.id] = e.segs.map(([a, b, c, d]) => [a + c, b + d])), (tags['w' + e.n + '-' + e.id] = e.sym);
for (const e of pal.tiles) (elems['t' + e.n + '-' + e.id] = e.cells.map(([x, y]) => [2 * x + 1, 2 * y + 1])), (tags['t' + e.n + '-' + e.id] = e.sym);
for (const e of pal.mixed) (elems[e.g + '-' + e.id] = e.els), (tags[e.g + '-' + e.id] = e.sym);

const tile = (p) => p[0] % 2 === 1 && p[1] % 2 === 1;
const maps = [([x, y]) => [-x, -y], ([x, y]) => [-y, x], ([x, y]) => [-x, y], ([x, y]) => [x, -y], ([x, y]) => [y, x], ([x, y]) => [-y, -x]];

export function nearSymmetry(parts) {
  const at = new Set(parts.map((p) => p + ''));
  let best = 0;
  for (const m of maps)
    for (const a of parts)
      for (const b of parts) {
        const ma = m(a);
        const t = [b[0] - ma[0], b[1] - ma[1]];
        if (t[0] % 2 || t[1] % 2) continue;
        const k = parts.filter((p) => {
          const q = m(p);
          const r = [q[0] + t[0], q[1] + t[1]];
          return at.has(r + '') && tile(r) === tile(p);
        }).length;
        best = Math.max(best, k);
      }
  return best / parts.length;
}

export function shapeBonus(element) {
  const parts = elems[element];
  if (!parts) return 0;
  return 0.25 * (tags[element] || '').length + 3 * Math.max(0, nearSymmetry(parts) - 2 / 3);
}

if (import.meta.url === 'file://' + process.argv[1]) {
  const ids = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(elems);
  const rows = ids.map((k) => [k, shapeBonus(k), tags[k] || '', nearSymmetry(elems[k] || [[0, 0]])]).sort((a, b) => b[1] - a[1]);
  for (const [k, s, tag, near] of rows) console.log(k.padEnd(12), s.toFixed(2), 'tag', (tag || '-').padEnd(7), 'near', near.toFixed(2));
}
