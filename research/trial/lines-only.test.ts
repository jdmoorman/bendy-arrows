import { test } from 'vitest';
import { writeFileSync } from 'node:fs';
import { decodePuzzle } from '../../src/codec';
import { difficultyOf, difficultyPoints } from '../../src/difficulty';
import { ALL_PACKS } from '../../src/levels';
import { isOneShot } from '../../src/model';
import { outPath, record } from '../out';

// How one-shot levels' points and difficulty change if Checkerboard balance only drew lines.
const NAME = 'trial/lines-only.txt';
test('lines-only', () => {
  writeFileSync(outPath(NAME), '');
  for (const pack of ALL_PACKS)
    pack.levels.forEach((code, i) => {
      const p = decodePuzzle(code);
      if (!isOneShot(p)) return;
      const a = difficultyPoints(p);
      const b = difficultyPoints(p, undefined, { checkerboardLinesOnly: true });
      const tag = (h: typeof a) => `${h.points}${h.stuck ? ' STUCK' : ''} ${difficultyOf(h)}`;
      record(NAME, `${a.points === b.points && a.stuck === b.stuck ? ' ' : '*'} ${pack.name} ${i + 1}: ${tag(a)} -> ${tag(b)}`);
    });
});
