import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { test } from 'vitest';
import { encodePuzzle } from '../../src/codec';
import { DIFFICULTIES, generate, obstacleCount, type ClueKind } from '../../src/generator';
import { transformPuzzle } from '../../src/model';

/**
 * The TS side of the generator cross-check: the lines `ba gen` prints for the same options
 * and seeds. Compare with `node research/native-check/compare-gen.mjs`.
 */
const OUT = 'research/out/native-check';
export const GEN_CONFIGS: { name: string; w: number; h: number; clues: ClueKind; minimal: boolean; maxObstacles?: number }[] = [
  { name: 'mixed6', w: 6, h: 6, clues: 'mixed', minimal: false },
  { name: 'walls7', w: 7, h: 7, clues: 'walls', minimal: true },
  { name: 'tiles6', w: 6, h: 6, clues: 'tiles', minimal: false },
  { name: 'sparse8x6', w: 8, h: 6, clues: 'mixed', minimal: true, maxObstacles: 12 },
];
const SEEDS = 12;

test('native-check gen', () => {
  mkdirSync(OUT, { recursive: true });
  for (const c of GEN_CONFIGS) {
    const file = `${OUT}/gen-${c.name}-ts.jsonl`;
    writeFileSync(file, '');
    for (let seed = 1; seed <= SEEDS; seed++) {
      let r;
      try {
        r = generate({ w: c.w, h: c.h, difficulties: [], clues: c.clues, minimal: c.minimal, maxObstacles: c.maxObstacles, attempts: 200, seed });
      } catch {
        continue;
      }
      const p = r.puzzle.w > r.puzzle.h ? transformPuzzle(r.puzzle, 'rotateRight') : r.puzzle;
      const level = (DIFFICULTIES.indexOf(r.difficulty) + 1) as 1 | 2 | 3 | 4;
      appendFileSync(file, `{"seed":${seed},"code":"${encodePuzzle(p, level)}","difficulty":"${r.difficulty}","attempts":${r.attempts},"obstacles":${obstacleCount(p)}}\n`);
    }
  }
});
