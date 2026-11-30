import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { test } from 'vitest';
import { buildClassic, buildOneShot } from '../../src/build';

/**
 * Per-seed build times in TS, for research/native-check/speed.sh to set beside native's:
 * one-shots (black tiles) and classics (both), hard, 6x6 to 9x9, seeds 1 to SEEDS.
 */
const OUT = 'research/out/native-check/speed-ts.jsonl';
const SEEDS = Number(process.env.SEEDS ?? 3);

test('native-check speed', { timeout: 0 }, () => {
  mkdirSync('research/out/native-check', { recursive: true });
  writeFileSync(OUT, '');
  for (let n = 6; n <= 9; n++) {
    for (const kind of ['oneshot', 'classic'] as const) {
      for (let seed = 1; seed <= SEEDS; seed++) {
        const t = performance.now();
        const r = (kind === 'oneshot' ? buildOneShot : buildClassic)({ w: n, h: n, target: 'hard', place: kind === 'oneshot' ? 'black' : 'both' }, seed);
        appendFileSync(OUT, JSON.stringify({ size: n, kind, seed, ok: !!r, ms: Math.round(performance.now() - t) }) + '\n');
      }
    }
  }
});
