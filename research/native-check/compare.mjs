// Compares research/out/native-check/ts.jsonl with native.jsonl (or a named set's), line by line, field by field.
import { readFileSync } from 'node:fs';
const read = (f) => readFileSync(`research/out/native-check/${f}`, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
// An argument names a set (ts-<set>.jsonl and native-<set>.jsonl).
const set = process.argv[2] ? `-${process.argv[2]}` : '';
const ts = read(`ts${set}.jsonl`);
const native = new Map(read(`native${set}.jsonl`).map((r) => [r.code, r]));
let bad = 0;
for (const t of ts) {
  const n = native.get(t.code);
  const diffs = [];
  const walk = (a, b, path) => {
    if (typeof a === 'object' && a && b && typeof b === 'object') {
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) walk(a[k], b[k], `${path}.${k}`);
    } else if (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) > 1e-5 : JSON.stringify(a) !== JSON.stringify(b)) {
      diffs.push(`${path}: ts ${JSON.stringify(a)} native ${JSON.stringify(b)}`);
    }
  };
  if (!n) diffs.push('missing');
  else walk(t, n, '');
  if (diffs.length) {
    bad++;
    console.log(t.code, '\n  ' + diffs.join('\n  '));
  }
}
console.log(`${ts.length - bad}/${ts.length} match`);
