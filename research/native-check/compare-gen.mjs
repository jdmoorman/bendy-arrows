// Runs `ba gen` for each config of gen.test.ts and compares its lines with the TS ones, by seed.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const configs = [
  ['mixed6', ['--size', '6x6', '--clues', 'mixed']],
  ['walls7', ['--size', '7x7', '--clues', 'walls', '--minimal']],
  ['tiles6', ['--size', '6x6', '--clues', 'tiles']],
  ['sparse8x6', ['--size', '8x6', '--clues', 'mixed', '--minimal', '--max-obstacles', '12']],
];
const lines = (s) => s.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
let same = 0;
let all = 0;
for (const [name, args] of configs) {
  const ts = lines(readFileSync(`research/out/native-check/gen-${name}-ts.jsonl`, 'utf8'));
  const native = new Map(lines(execFileSync('native/target/release/ba', ['gen', ...args, '--seed', '1', '--count', String(ts.length)], { encoding: 'utf8' })).map((r) => [r.seed, r]));
  for (const t of ts) {
    const n = native.get(t.seed);
    if (!n) continue;
    all++;
    if (JSON.stringify(n) === JSON.stringify(t)) same++;
    else console.log(name, 'seed', t.seed, '\n  ts     ', JSON.stringify(t), '\n  native ', JSON.stringify(n));
  }
}
console.log(`${same}/${all} match`);
