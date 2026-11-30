// Self and total time per function in a .cpuprofile, top N.
// Usage: node research/profile/hot.mjs FILE.cpuprofile [N]
import { readFileSync } from 'node:fs';

const prof = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const top = Number(process.argv[3] ?? 30);
const byId = new Map(prof.nodes.map((n) => [n.id, n]));
const parent = new Map();
for (const n of prof.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
const counts = new Map();
for (const s of prof.samples) counts.set(s, (counts.get(s) ?? 0) + 1);
const key = (n) => {
  const f = n.callFrame;
  const file = f.url.replace(/^.*\/BendyArrows\//, '').replace(/\?.*$/, '');
  return `${f.functionName || '(anon)'} ${file}:${f.lineNumber + 1}`;
};
const self = new Map();
const total = new Map();
let all = 0;
for (const [id, c] of counts) {
  all += c;
  const n = byId.get(id);
  self.set(key(n), (self.get(key(n)) ?? 0) + c);
  const seen = new Set();
  for (let x = id; x !== undefined; x = parent.get(x)) {
    const k = key(byId.get(x));
    if (seen.has(k)) continue;
    seen.add(k);
    total.set(k, (total.get(k) ?? 0) + c);
  }
}
const pct = (c) => ((100 * c) / all).toFixed(1).padStart(5) + '%';
console.log('self');
for (const [k, c] of [...self].sort((a, b) => b[1] - a[1]).slice(0, top)) console.log(pct(c), k);
console.log('\ntotal');
for (const [k, c] of [...total].sort((a, b) => b[1] - a[1]).slice(0, top)) console.log(pct(c), k);
