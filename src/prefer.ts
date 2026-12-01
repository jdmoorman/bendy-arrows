/**
 * What Magic's "Then maximize" asks of a build's placements, as native/src/prefer.rs: each step,
 * of the placements whose points come near enough the aim, the one making the most of the
 * criterion (rated on the board as the hints have drawn it by then).
 */
import type { Deduction, LogicState } from './logic';
import type { Criterion } from './magic';
import { edgeCells, cellCount, type Puzzle } from './model';

/** Hints by the rules worth points, by `ruleSlot`. */
export type Uses = number[];

/**
 * The slot a hint's rule counts in, if it's worth points: no sealed areas, bottlenecks, dodge the
 * loop, checkerboard drawing one line, two or more, one-step trial.
 */
export function ruleSlot(d: Deduction): number | null {
  switch (d.rule) {
    case 'noSeal':
      return 0;
    case 'bottlenecks':
      return 1;
    case 'loopDodge':
      return 2;
    case 'balance':
      return d.segments.length >= 2 ? 4 : 3;
    case 'trial':
      return 5;
    default:
      return null;
  }
}

const SLOT: Partial<Record<Criterion, number>> = { noSeal: 0, bottlenecks: 1, loopDodge: 2, balance1: 3, balance2: 4, trial: 5 };

/** A tally of `ruleSlot`s, for hintRun's `seen`. */
export function tally(): { uses: Uses; seen: (d: Deduction) => void } {
  const uses = [0, 0, 0, 0, 0, 0];
  return {
    uses,
    seen: (d) => {
      const i = ruleSlot(d);
      if (i !== null) uses[i]++;
    },
  };
}

/**
 * A board's score for the criterion, higher better, with the hints' uses of each rule and the
 * lines they drew (the turns are those of the tiles with both lines drawn).
 */
export function preferScore(c: Criterion, p: Puzzle, uses: Uses, st: LogicState): number {
  if (c === 'sparse') return -(p.walls.size + p.blocked.size);
  if (c === 'diverse') return uses.filter((u) => u > 0).length;
  if (c === 'bendy' || c === 'straight') {
    const t = turns(p, st);
    return c === 'bendy' ? t : -t;
  }
  return uses[SLOT[c]!];
}

/** The share of the tiles with both lines drawn where they turn. */
function turns(p: Puzzle, st: LogicState): number {
  const n = cellCount(p);
  const across = new Array<number>(n).fill(0);
  const down = new Array<number>(n).fill(0);
  for (const e of st.segments) {
    const [a, b] = edgeCells(p, e);
    const v = Math.floor(a / p.w) === Math.floor(b / p.w) ? across : down;
    v[a]++;
    v[b]++;
  }
  let two = 0;
  let turn = 0;
  for (let c = 0; c < n; c++) {
    if (across[c] + down[c] === 2) {
      two++;
      if (across[c] === 1) turn++;
    }
  }
  return turn / Math.max(two, 1);
}

/** Placements rated near the aim that a step looks for before it picks. */
export const NEAR = 8;

/** Points a placement may be further off the aim than the nearest and still be picked for its score. */
export const TOL = 2;

/**
 * In a max build, how far below the best's points per line (as a share of them) a placement may
 * be and still be picked for its score.
 */
export const WINDOW = 0.2;

/**
 * The placement to take of those rated, each `[off, score]` (off: how far from the aim, lower
 * better): with `max`, of those within `WINDOW` of the best's (negative) off, else of those within
 * `TOL` of the nearest (or of half a point), the one with the highest score, then the lowest off,
 * then the first.
 */
export function choose(rated: [number, number][], max: boolean): number | null {
  const m = Math.min(...rated.map((r) => r[0]));
  const limit = max ? (m < 0 ? m * (1 - WINDOW) : m) : Math.max(m, 0.5) + TOL;
  let best: number | null = null;
  rated.forEach((r, i) => {
    if (r[0] > limit) return;
    if (best === null || r[1] > rated[best][1] || (r[1] === rated[best][1] && r[0] < rated[best][0])) best = i;
  });
  return best;
}
