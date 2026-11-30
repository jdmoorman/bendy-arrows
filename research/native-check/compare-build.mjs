// Compares the builders' TS and native lines per seed: code (difficulty stripped), points.
import { readFileSync } from 'node:fs';
const OUT = 'research/out/native-check';
const read = (f) => readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
const plain = (c) => c?.replace(/^[1-4]?/, '');
for (const name of ['os-easy6', 'os-med6x7', 'cl-easy6', 'cl-med6', 'cl-hard6']) {
  const ts = read(`${OUT}/build-${name}-ts.jsonl`);
  const nat = new Map(read(`${OUT}/build-${name}-native.jsonl`).map((x) => [x.seed, x]));
  let same = 0;
  const diff = [];
  for (const t of ts) {
    const n = nat.get(t.seed);
    const ok = n && (t.none ? n.none : !n.none && t.points === n.points && t.black === n.black && t.walls === n.walls);
    if (ok) same++;
    else diff.push(`seed ${t.seed}: ts ${t.none ? 'none' : `${t.code} ${t.points}`} native ${n?.none ? 'none' : `${n?.code} ${n?.points}`}`);
  }
  console.log(`${name}: ${same}/${ts.length} match, ts ${Math.round(ts.reduce((a, t) => a + t.ms, 0) / 1000)}s`);
  for (const d of diff) console.log('  ' + d);
}
