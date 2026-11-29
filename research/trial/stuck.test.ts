import { test } from 'vitest';
import { decodePuzzle } from '../../src/codec';
import { ALL_RULES, runStroke, strokeFrom, type LogicState } from '../../src/logic';
import { edgeBetween, endpointCells, type Puzzle } from '../../src/model';
import { ALL_PACKS } from '../../src/levels';

/** The board as text: o tiles, # black, - | lines, x X marks, E path ends. */
export function show(p: Puzzle, s: LogicState): string {
  const ends = new Set(endpointCells(p));
  const rows: string[] = [];
  for (let r = 0; r < p.h; r++) {
    let a = '';
    let b = '';
    for (let c = 0; c < p.w; c++) {
      const i = r * p.w + c;
      a += p.blocked.has(i) ? '#' : ends.has(i) ? 'E' : 'o';
      if (c < p.w - 1) {
        const e = edgeBetween(p, i, i + 1);
        a += s.segments.has(e) ? '-' : s.xs.has(e) ? 'x' : p.walls.has(e) ? '|' : ' ';
      }
      if (r < p.h - 1) {
        const e = edgeBetween(p, i, i + p.w);
        b += (s.segments.has(e) ? '|' : s.xs.has(e) ? 'x' : p.walls.has(e) ? '=' : ' ') + ' ';
      }
    }
    rows.push(a, b);
  }
  return rows.join('\n');
}

const WHICH = Number(process.env.LEVEL ?? 2);
test('stuck', () => {
  const g = ALL_PACKS.find((x) => x.name === 'Harder One-Shots')!;
  const p = decodePuzzle(g.levels[WHICH - 1]);
  const run = runStroke(p, [...ALL_RULES, 'trial'], undefined, { checkerboardLinesOnly: true });
  const { tiles } = strokeFrom(p, run.state.segments);
  console.log(`${p.w}x${p.h} solved=${run.solved} head=${tiles[tiles.length - 1]} contradiction=${run.contradiction?.reason}\n` + show(p, run.state));
});

