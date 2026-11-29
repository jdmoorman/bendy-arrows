// Runs `ba strokes` and `ba tile-strokes` on one thread over the seeds strokes.test.ts tried and compares codes by seed.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const lines = (s) => s.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
for (const [name, args] of [['strokes', []], ['tile-strokes', ['--min', '4', '--max', '6']]]) {
  const ts = lines(readFileSync(`research/out/native-check/${name}-ts.jsonl`, 'utf8'));
  const native = lines(execFileSync('native/target/release/ba', [name, ...args, '--seed', '1', '--count', String(ts.length), '--threads', '1'], { encoding: 'utf8' }));
  let same = 0;
  ts.forEach((t, i) => {
    const n = native[i];
    if (n && n.seed === t.seed && n.code === t.code && (t.hard === undefined || t.hard === n.hard)) same++;
    else console.log(name, '\n  ts     ', JSON.stringify(t), '\n  native ', JSON.stringify(n));
  });
  console.log(`${name}: ${same}/${ts.length} match`);
}
