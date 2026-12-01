/**
 * What Magic's builds share with the page: the options' types, a difficulty's points, and
 * whether a board can be built on. The builders themselves are native (native/src/oneshot.rs,
 * native/src/classic.rs), run in the page as src/wasm/builder.wasm (see builder-wasm.ts).
 */
import type { Difficulty } from './difficulty';
import { seededRandom } from './generator';
import type { LogicState } from './logic';
import {
  cellCount,
  cellRC,
  edgeBetween,
  edgeCells,
  endpointCells,
  neighbors,
  portCell,
  portEnd,
  portId,
  type End,
  type Puzzle,
  clonePuzzle,
} from './model';
import { solve } from './solver';

/** What a build may put on: black tiles, walls, or both. */
export type Place = 'black' | 'walls' | 'both';

/** Walls and black tiles a build starts from and never changes. */
export interface Fixed {
  blocked: Set<number>;
  walls: Set<number>;
  /**
   * Tiles a generated black tile may not go on: those beside a fixed obstacle (sharing a side or
   * a corner with a fixed black tile, or with an end of a fixed wall at a corner).
   */
  near: boolean[];
}

/** A random number source as the native Rng: mulberry32, with `below` and `shuffle`. */
class Rng {
  private next: () => number;
  constructor(seed: number) {
    this.next = seededRandom(seed);
  }
  below(n: number): number {
    return Math.floor(this.next() * n);
  }
  shuffle<T>(xs: T[]): void {
    for (let i = xs.length - 1; i > 0; i--) {
      const j = this.below(i + 1);
      [xs[i], xs[j]] = [xs[j], xs[i]];
    }
  }
}

/** The obstacles of `p`; with `blackNear`, generated black tiles may go beside them. */
export function fixedOf(p: Puzzle, blackNear = false): Fixed {
  const { w, h } = p;
  const near = new Array<boolean>(w * h).fill(false);
  if (!blackNear) {
    // The tiles with a corner at the grid point (r, c) (0..h, 0..w).
    const mark = (r: number, c: number) => {
      for (let rr = Math.max(0, r - 1); rr < Math.min(r + 1, h); rr++) for (let cc = Math.max(0, c - 1); cc < Math.min(c + 1, w); cc++) near[rr * w + cc] = true;
    };
    for (const b of p.blocked) {
      const [r, c] = [Math.floor(b / w), b % w];
      mark(r, c);
      mark(r, c + 1);
      mark(r + 1, c);
      mark(r + 1, c + 1);
    }
    for (const e of p.walls) {
      const [a, b] = edgeCells(p, e);
      const [r, c] = [Math.floor(a / w), a % w];
      // Side by side: the wall runs down the right of a; one above the other: along its bottom.
      if (b === a + 1) {
        mark(r, c + 1);
        mark(r + 1, c + 1);
      } else {
        mark(r + 1, c);
        mark(r + 1, c + 1);
      }
    }
  }
  return { blocked: new Set(p.blocked), walls: new Set(p.walls), near };
}

const blackAllowed = (fixed: Fixed | undefined, c: number) => !fixed || !fixed.near[c];

const lightOf = (p: Puzzle) => (c: number) => (Math.floor(c / p.w) + (c % p.w)) % 2 === 0;

/** (Light open tiles - dark ones). */
function tiltOf(p: Puzzle): number {
  const light = lightOf(p);
  let t = 0;
  for (let c = 0; c < cellCount(p); c++) if (!p.blocked.has(c)) t += light(c) ? 1 : -1;
  return t;
}

/**
 * Black tiles put on at random (where allowed, off the ends) to even the colours fixed black
 * tiles leave further off than the ends make up, on a board that still has a path; false if none
 * was found. Changes `p`.
 */
function evenColours(p: Puzzle, fixed: Fixed | undefined, rand: Rng): boolean {
  const light = lightOf(p);
  const ends = endpointCells(p);
  const balance = tiltOf(p);
  const need = ends.filter(light).length - 1;
  if (balance === need) return true;
  // Tiles of the colour there are too many of.
  const spots: number[] = [];
  for (let c = 0; c < cellCount(p); c++) if (!p.blocked.has(c) && !ends.includes(c) && light(c) === balance > need && blackAllowed(fixed, c)) spots.push(c);
  const k = Math.abs(balance - need);
  if (spots.length < k) return false;
  for (let i = 0; i < 50; i++) {
    rand.shuffle(spots);
    const q = clonePuzzle(p);
    for (const c of spots.slice(0, k)) q.blocked.add(c);
    if (alive(q, EMPTY)) {
      p.blocked = q.blocked;
      return true;
    }
  }
  return false;
}

/**
 * How many of the two ends must be light for a path through every open tile: (light open tiles
 * - dark ones) + 1, kept to 0..2 when the open tiles are further off than the ends can make up
 * (generated black tiles must then even them).
 */
function lightEnds(p: Puzzle): number {
  return Math.min(2, Math.max(0, tiltOf(p) + 1));
}

const EMPTY: LogicState = { segments: new Set(), xs: new Set() };

/** Whether the board still has a full path through the lines drawn (and not across an X). A search that gives up counts as yes. */
function alive(p: Puzzle, st: LogicState): boolean {
  const q = clonePuzzle(p);
  for (const e of st.xs) q.walls.add(e);
  const r = solve(q, { maxSolutions: 1, nodeLimit: 200_000, mustUse: [...st.segments].sort((a, b) => a - b), logicFirst: false });
  return r.status !== 'none';
}

/** Ports on the frame beside tile `c`. */
function portsAt(p: Puzzle, c: number): number[] {
  const [r, col] = cellRC(p, c);
  const out: number[] = [];
  if (r === 0) out.push(portId(p, 'top', col));
  if (r === p.h - 1) out.push(portId(p, 'bottom', col));
  if (col === 0) out.push(portId(p, 'left', r));
  if (col === p.w - 1) out.push(portId(p, 'right', r));
  return out;
}

/** A difficulty's points: the fewest and the most (very hard has no top; 80 stands in for one). */
export function band(d: Difficulty): [number, number] {
  return d === 'easy' ? [0, 1] : d === 'medium' ? [2, 11] : d === 'hard' ? [12, 39] : [40, 80];
}

/**
 * Why a board can't be a fixed template; null if it can (or the solver gave up looking, or the
 * pairs of ends took longer than `budgetMs` to try: an open board may have hundreds the solver
 * can't settle).
 */
export function templateProblem(p: Puzzle, blackNear = false, budgetMs = Infinity): string | null {
  const start = performance.now();
  // The open tiles must be all one piece, or no path goes through them.
  const n = cellCount(p);
  const open: number[] = [];
  for (let c = 0; c < n; c++) if (!p.blocked.has(c)) open.push(c);
  if (!open.length) return 'Every tile is black.';
  const seen = new Array<boolean>(n).fill(false);
  const stack = [open[0]];
  let count = 0;
  while (stack.length) {
    const c = stack.pop()!;
    if (seen[c]) continue;
    seen[c] = true;
    count++;
    for (const m of neighbors(p, c)) if (!p.blocked.has(m) && !seen[m] && !p.walls.has(edgeBetween(p, c, m))) stack.push(m);
  }
  if (count < open.length) return 'The walls and black tiles cut the open tiles in two.';
  // The solver, for pairs of ends on the frame until one has a path (only pairs of the colours
  // a path needs). Where the ends can't make up the colours, black tiles even them first, as
  // the generator puts them on.
  const fixed = fixedOf(p, blackNear);
  const light = lightOf(p);
  const want = lightEnds(p);
  // The board's own ends (as a build keeps them) are tried as they are, whatever their colours.
  const frame = open.filter((c) => portsAt(p, c).length);
  const at = (c: number) => portEnd(portsAt(p, c)[0]);
  const [ga, gb] = p.endpoints;
  const pairs: [End, End][] = [];
  if (ga && gb) pairs.push([ga, gb]);
  else if (ga) for (const y of frame) y !== portCell(p, ga.port) && pairs.push([ga, at(y)]);
  else for (let i = 0; i < frame.length; i++) for (const y of frame.slice(i + 1)) if (+light(frame[i]) + +light(y) === want) pairs.push([at(frame[i]), at(y)]);
  const rand = new Rng(0);
  let unsure = false;
  for (const [x, y] of pairs) {
    if (performance.now() - start > budgetMs) return null;
    if (p.blocked.has(portCell(p, x.port)) || p.blocked.has(portCell(p, y.port))) continue;
    const q = clonePuzzle(p);
    q.endpoints = [x, y];
    if (!evenColours(q, fixed, rand)) continue;
    const s = solve(q, { maxSolutions: 1, nodeLimit: 200_000 }).status;
    if (s === 'aborted') unsure = true;
    else if (s !== 'none') return null;
  }
  if (unsure) return null;
  return ga && gb
    ? 'No path goes through every open tile between the board’s ends.'
    : ga
      ? 'No path goes through every open tile from the board’s end to any other end on the frame.'
      : 'No path goes through every open tile, between any two ends on the frame.';
}
