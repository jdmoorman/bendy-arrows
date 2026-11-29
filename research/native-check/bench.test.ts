import { mkdirSync, writeFileSync } from 'node:fs';
import { test } from 'vitest';
import { encodePuzzle } from '../../src/codec';
import { generate, type ClueKind } from '../../src/generator';
import { transformPuzzle } from '../../src/model';
import { singleStroke } from '../single-stroke/search';
import { strokePuzzle } from '../stroke-gen/generate';

/**
 * TS timings for the speed comparison with ba: each job over seeds 1..N, with how many puzzles it
 * found. Output: native-check/bench-ts.json. Run `node research/native-check/bench.mjs` after.
 * For the TS on several cores, research/native-check/bench-ts.mjs runs this as one process per
 * core: BENCH_SHARD=i/k takes seeds with seed % k == i (into bench-ts-shard-i.json), and
 * BENCH_JOB picks one job.
 */
const OUT = 'research/out/native-check';
const tall = <T extends { w: number; h: number }>(p: T) => (p.w > p.h ? transformPuzzle(p as never, 'rotateRight') : p);

test('native-check bench', () => {
  mkdirSync(OUT, { recursive: true });
  const results: Record<string, { seeds: number; finds: number; ms: number }> = {};
  const [shard, shards] = (process.env.BENCH_SHARD ?? '0/1').split('/').map(Number);
  const job = process.env.BENCH_JOB;
  const time = (name: string, seeds: number, f: (seed: number) => boolean) => {
    if (job && job !== name) return;
    const t = performance.now();
    let finds = 0;
    for (let seed = 1; seed <= seeds; seed++) if (seed % shards === shard && f(seed)) finds++;
    results[name] = { seeds, finds, ms: performance.now() - t };
  };
  const gen = (w: number, h: number, clues: ClueKind, minimal: boolean) => (seed: number) => {
    try {
      generate({ w, h, difficulties: [], clues, minimal, attempts: 200, seed });
      return true;
    } catch {
      return false;
    }
  };
  time('gen 6x6 mixed', 30, gen(6, 6, 'mixed', false));
  time('gen 7x7 walls minimal', 15, gen(7, 7, 'walls', true));
  const SIZES: [number, number][] = [];
  for (let w = 5; w <= 9; w++) for (let h = w; h <= 2 * w; h++) if (w * h >= 40 && w * h <= 81) SIZES.push([w, h]);
  time('strokes', 200, (seed) => {
    const [w, h] = SIZES[seed % SIZES.length];
    return !!strokePuzzle(w, h, seed, [0, 0, 0.03, 0.06][(seed >> 5) % 4], (seed >> 7) % 4 !== 0);
  });
  const sizes: [number, number][] = [];
  for (let w = 4; w <= 8; w++) for (let h = w; h <= 8; h++) sizes.push([w, h]);
  const seen = new Set<string>();
  time('tile-strokes', 300, (seed) => {
    const [w, h] = sizes[seed % sizes.length];
    try {
      const r = generate({ w, h, difficulties: ['easy', 'medium', 'hard'], clues: 'tiles', minimal: true, attempts: 1, seed });
      const q = tall(r.puzzle);
      if (q.walls.size) return false;
      const code = encodePuzzle(q);
      if (seen.has(code)) return false;
      seen.add(code);
      return !!singleStroke(q, true);
    } catch {
      return false;
    }
  });
  writeFileSync(process.env.BENCH_SHARD ? `${OUT}/bench-ts-shard-${shard}.json` : `${OUT}/bench-ts.json`, JSON.stringify(results, null, 1));
}, 3_600_000);
