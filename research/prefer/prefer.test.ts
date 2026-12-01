import { execFileSync } from 'node:child_process';
import { it } from 'vitest';
import { decodePuzzle } from '../../src/codec';
import { criterionScore, type Criterion } from '../../src/magic';
import { record } from '../out';

// What `--maximize` does to the builds: for each builder and criterion, the same seeds built
// with and without it, and the mean criterion score of those hitting the difficulty.
// Env: PREFER_BUILDS (default "oneshot classic"), PREFER_CRITERIA, PREFER_COUNT (seeds, default 24), PREFER_DIFF (default hard;
// `any` builds with --any, keeping every build).
const ba = new URL('../../native/target/release/ba', import.meta.url).pathname;
const builds = (process.env.PREFER_BUILDS ?? 'oneshot classic').split(' ');
const criteria = (process.env.PREFER_CRITERIA ?? 'sparse diverse bendy straight noSeal bottlenecks loopDodge balance1 balance2 trial').split(' ') as Criterion[];
const count = Number(process.env.PREFER_COUNT ?? 24);
const diff = process.env.PREFER_DIFF ?? 'hard';

function run(build: string, prefer?: Criterion) {
  const args = [build, '--size', '7x7', '--place', 'both', '--seed', '1', '--count', String(count), '--threads', '8'];
  args.push(...(diff === 'any' ? ['--any'] : ['--difficulty', diff]));
  if (prefer) args.splice(1, 0, '--maximize', prefer);
  const t = Date.now();
  const out = execFileSync(ba, args, { encoding: 'utf8', maxBuffer: 1 << 26 });
  const rows = out
    .split('\n')
    .filter((l) => l.startsWith('{'))
    .map((l) => JSON.parse(l) as { seed: number; code: string; difficulty: string });
  return { rows: rows.filter((r) => diff === 'any' || r.difficulty === diff), ms: Date.now() - t, last: Math.max(...rows.map((r) => r.seed)) };
}

it('prefer', () => {
  for (const build of builds) {
    const base = run(build);
    for (const c of criteria) {
      if (c === 'trial' && build === 'classic') continue;
      const mean = (rows: { code: string }[]) => rows.reduce((s, r) => s + criterionScore(decodePuzzle(r.code), c), 0) / Math.max(1, rows.length);
      const preferred = run(build, c);
      const line = `${build} ${c}: off ${mean(base.rows).toFixed(2)} (${base.rows.length} ${diff}, seeds to ${base.last}, ${base.ms} ms) on ${mean(preferred.rows).toFixed(2)} (${preferred.rows.length} ${diff}, seeds to ${preferred.last}, ${preferred.ms} ms)`;
      console.log(line);
      record(`prefer/${diff}.txt`, line);
    }
  }
});
