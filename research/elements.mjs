// Palette elements as `ba classic --elements` takes them, one per line:
//   node research/elements.mjs w4-0 t3-2 2w1t-1 > research/out/my-elements.txt
// Ids as the palette page shows them: walls `w<n>-<id>`, black tiles `t<n>-<id>`, mixed
// `<w>w<t>t-<id>`. Also `fine:walls`, `fine:tiles`, `fine:mixed` (with `sym:` instead of
// `fine:`, only the symmetric fine ones) for a whole palette. Reads research/out/palettes.json
// (node research/palette-data.mjs writes it).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const D = JSON.parse(readFileSync(fileURLToPath(new URL('out/palettes.json', import.meta.url)), 'utf8'));
const fine = (s) => s.a === 'ok' || s.b === 'ok';
// Doubled coordinates: a tile (2x+1, 2y+1), a wall from (x1, y1) to (x2, y2) at its middle.
const els = (s) => s.els ?? (s.cells ? s.cells.map(([x, y]) => [2 * x + 1, 2 * y + 1]) : s.segs.map(([a, b, c, d]) => [a + c, b + d]));
const out = [];
for (const arg of process.argv.slice(2)) {
  const whole = arg.match(/^(fine|sym):(walls|tiles|mixed)$/);
  if (whole) {
    for (const s of D[whole[2]].filter((s) => fine(s) && (whole[1] === 'fine' || s.sym))) out.push(`${whole[2][0]}${s.g ?? s.n}-${s.id} ${JSON.stringify(els(s))}`);
    continue;
  }
  const m = arg.match(/^(?:([wt])(\d)|(\dw\dt))-(\d+)$/);
  const s = m && (m[3] ? D.mixed.find((s) => s.g === m[3] && s.id === +m[4]) : D[m[1] === 'w' ? 'walls' : 'tiles'].find((s) => s.n === +m[2] && s.id === +m[4]));
  if (!s) {
    console.error(`no element ${arg}`);
    process.exit(2);
  }
  if (!fine(s)) console.error(`note: ${arg} is ruled out on an open board (${s.a})`);
  out.push(`${arg} ${JSON.stringify(els(s))}`);
}
console.log(out.join('\n'));
