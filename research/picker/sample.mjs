// A review sample of generated levels, for tuning a picker on the user's verdicts:
//   node research/picker/sample.mjs [--from element-levels-2] [--name review-1] [--seed 1]
// Takes levels at random (seeded) from research/out/<--from>/levels.jsonl in quotas per palette
// and difficulty, each from a different element and, where it can, a different size; no two the
// same board. Writes research/out/picker/<--name>.jsonl (the level's line, its pick facts from
// `ba pick`, and its number in the review) and prints the codes. Needs native/target/release/ba.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? def : args[i + 1];
};
const from = opt('from', 'element-levels-2');
const name = opt('name', 'review-1');
let x = +opt('seed', 1) >>> 0 || 1;
const rnd = () => ((x = (Math.imul(x ^ (x >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 2 ** 32);
const ba = `${root}native/target/release/ba`;

const QUOTA = { easy: 3, medium: 4, hard: 5, veryhard: 6 };
const PALETTES = ['walls', 'tiles', 'mixed'];
const L = readFileSync(`${root}research/out/${from}/levels.jsonl`, 'utf8').trim().split('\n').map(JSON.parse);
// The board without its arrows' directions: reversed ends are the same level.
const board = (code) => execFileSync(ba, ['show', code]).toString().split('\n').slice(1).join('\n').replace(/[<>^v]/g, ' ');
const seen = new Set();
const out = [];
for (const d of Object.keys(QUOTA))
  for (const pal of PALETTES) {
    const pool = L.filter((l) => l.palette === pal && l.difficulty === d);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const els = new Set();
    const sizes = new Set();
    const took = [];
    // First pass new sizes only; then any size.
    for (const fresh of [true, false])
      for (const l of pool) {
        if (took.length >= QUOTA[d]) break;
        if (els.has(l.element) || (fresh && sizes.has(l.size))) continue;
        const b = board(l.code);
        if (seen.has(b)) continue;
        seen.add(b);
        els.add(l.element);
        sizes.add(l.size);
        took.push(l);
      }
    out.push(...took);
  }
const area = (s) => s.split('x').reduce((a, b) => a * b);
const D = Object.keys(QUOTA);
out.sort((a, b) => D.indexOf(a.difficulty) - D.indexOf(b.difficulty) || area(a.size) - area(b.size) || a.points - b.points);
mkdirSync(`${root}research/out/picker`, { recursive: true });
const lines = out.map((l, i) => {
  const facts = execFileSync(ba, ['pick', '--max-walls', '999', '--max-density', '1', '--min-hints', '0', '--threads', '1'], { input: l.code }).toString().split('\n')[1]?.split('\t')[1] ?? '';
  return { n: i + 1, ...l, facts };
});
writeFileSync(`${root}research/out/picker/${name}.jsonl`, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
for (const l of lines) console.log(`${String(l.n).padStart(2)} ${l.code} ${l.palette} ${l.element} ${l.size} ${l.difficulty} ${l.points}p · ${l.facts}`);
