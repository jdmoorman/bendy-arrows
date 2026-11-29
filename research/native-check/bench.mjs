// Times ba on the jobs bench.test.ts timed in TS (same seeds, same finds), on one thread and on all.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
const ts = JSON.parse(readFileSync('research/out/native-check/bench-ts.json', 'utf8'));
// The TS on every core (bench-ts.mjs), if timed.
let tsAll = {};
try {
  tsAll = JSON.parse(readFileSync('research/out/native-check/bench-ts-all.json', 'utf8'));
} catch {}
const args = {
  'gen 6x6 mixed': ['gen', '--size', '6x6', '--clues', 'mixed'],
  'gen 7x7 walls minimal': ['gen', '--size', '7x7', '--clues', 'walls', '--minimal'],
  strokes: ['strokes'],
  'tile-strokes': ['tile-strokes', '--min', '4', '--max', '8'],
};
const run = (a, finds, threads) => {
  const t = performance.now();
  execFileSync('native/target/release/ba', [...a, '--seed', '1', '--count', String(finds), '--threads', String(threads)]);
  return performance.now() - t;
};
const s = (ms) => `${(ms / 1000).toFixed(2)}s`;
const k = cpus().length;
console.log(`job | finds | TS 1 | ba 1 | speedup | TS ${k} | ba ${k} | speedup`);
for (const [name, r] of Object.entries(ts)) {
  const one = run(args[name], r.finds, 1);
  const all = run(args[name], r.finds, k);
  const ta = tsAll[name];
  const par = ta ? `${s(ta.ms)} | ${s(all)} | ${(ta.ms / all).toFixed(1)}×` : `- | ${s(all)} | -`;
  console.log(`${name} | ${r.finds}/${r.seeds} | ${s(r.ms)} | ${s(one)} | ${(r.ms / one).toFixed(1)}× | ${par}`);
}
