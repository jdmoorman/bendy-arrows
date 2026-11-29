import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { test } from 'vitest';
import { encodePuzzle } from '../../src/codec';
import { generate } from '../../src/generator';
import { transformPuzzle } from '../../src/model';
import { singleStroke } from '../single-stroke/search';
import { strokePuzzle } from '../stroke-gen/generate';

/**
 * The TS side of the stroke cross-check: what `ba strokes` and `ba tile-strokes` find for the
 * first seeds (codes by seed). Compare with `node research/native-check/compare-strokes.mjs`.
 */
const OUT = 'research/out/native-check';
const SIZES: [number, number][] = [];
for (let w = 5; w <= 9; w++) for (let h = w; h <= 2 * w; h++) if (w * h >= 40 && w * h <= 81) SIZES.push([w, h]);

test('native-check strokes', () => {
  mkdirSync(OUT, { recursive: true });
  const built = `${OUT}/strokes-ts.jsonl`;
  writeFileSync(built, '');
  for (let seed = 1; seed <= 40; seed++) {
    const [w, h] = SIZES[seed % SIZES.length];
    const p = strokePuzzle(w, h, seed, [0, 0, 0.03, 0.06][(seed >> 5) % 4], (seed >> 7) % 4 !== 0);
    if (p) appendFileSync(built, JSON.stringify({ seed, code: encodePuzzle(p) }) + '\n');
  }
  const tiles = `${OUT}/tile-strokes-ts.jsonl`;
  writeFileSync(tiles, '');
  const sizes: [number, number][] = [];
  for (let w = 4; w <= 6; w++) for (let h = w; h <= 6; h++) sizes.push([w, h]);
  const seen = new Set<string>();
  for (let seed = 1; seed <= 300; seed++) {
    const [w, h] = sizes[seed % sizes.length];
    try {
      const r = generate({ w, h, difficulties: ['easy', 'medium', 'hard'], clues: 'tiles', minimal: true, attempts: 1, seed });
      const q = r.puzzle.w > r.puzzle.h ? transformPuzzle(r.puzzle, 'rotateRight') : r.puzzle;
      if (q.walls.size) continue;
      const code = encodePuzzle(q);
      if (seen.has(code)) continue;
      seen.add(code);
      const s = singleStroke(q, true);
      if (s) appendFileSync(tiles, JSON.stringify({ seed, code, hard: s.hard }) + '\n');
    } catch {
      /* no puzzle this seed */
    }
  }
});
