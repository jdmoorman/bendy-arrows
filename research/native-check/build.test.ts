import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { test } from 'vitest';
import { buildClassic, buildOneShot, type Place } from '../../src/build';
import { encodePuzzle } from '../../src/codec';
import type { Difficulty } from '../../src/difficulty';
import { transformPuzzle } from '../../src/model';

/**
 * The TS side of the builder cross-check: per seed, what `ba oneshot` / `ba classic` give
 * (or nothing). Compare with `sh research/native-check/build.sh`.
 */
const OUT = 'research/out/native-check';
export const BUILD_CONFIGS: { name: string; kind: 'oneshot' | 'classic'; w: number; h: number; target: Difficulty; place: Place }[] = [
  { name: 'os-easy6', kind: 'oneshot', w: 6, h: 6, target: 'easy', place: 'black' },
  { name: 'os-med6x7', kind: 'oneshot', w: 6, h: 7, target: 'medium', place: 'black' },
  { name: 'cl-easy6', kind: 'classic', w: 6, h: 6, target: 'easy', place: 'black' },
  { name: 'cl-med6', kind: 'classic', w: 6, h: 6, target: 'medium', place: 'both' },
  { name: 'cl-hard6', kind: 'classic', w: 6, h: 6, target: 'hard', place: 'walls' },
];
const SEEDS = Number(process.env.SEEDS ?? 6);

test('native-check build', { timeout: 0 }, () => {
  mkdirSync(OUT, { recursive: true });
  for (const c of BUILD_CONFIGS) {
    const file = `${OUT}/build-${c.name}-ts.jsonl`;
    writeFileSync(file, '');
    for (let seed = 1; seed <= SEEDS; seed++) {
      const t = Date.now();
      const r = (c.kind === 'oneshot' ? buildOneShot : buildClassic)({ w: c.w, h: c.h, target: c.target, place: c.place }, seed);
      const q = r && r.puzzle.w > r.puzzle.h ? transformPuzzle(r.puzzle, 'rotateRight') : r?.puzzle;
      const line = r && q ? { seed, code: encodePuzzle(q), points: r.points, black: q.blocked.size, walls: q.walls.size } : { seed, none: true };
      appendFileSync(file, JSON.stringify({ ...line, ms: Date.now() - t }) + '\n');
    }
  }
});
