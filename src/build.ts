/**
 * Puzzles built up hint by hint (no hidden path), as the native `ba oneshot` and `ba classic`
 * build them (native/src/oneshot.rs, native/src/classic.rs), with the same random draws, so a
 * seed gives the same puzzle in both. The ends go on the frame of an empty board (or one with
 * fixed walls and black tiles), the hints run from the start until they stop, and a black tile
 * or a wall (or two) goes on where it lets them draw further. Done when the hints solve the
 * board, so it has one solution.
 */
import { difficultyOf, difficultyPoints, hintRun, type Difficulty, type HintCount } from './difficulty';
import { portFor, seededRandom } from './generator';
import { choose, preferScore, NEAR, tally } from './prefer';
import { strokeFrom, type LogicState } from './logic';
import type { Criterion } from './magic';
import {
  cellCount,
  cellEdges,
  cellRC,
  edgeBetween,
  edgeCells,
  edgeCount,
  endpointCells,
  isUsableEdge,
  neighbors,
  portCell,
  portEnd,
  portId,
  portSide,
  type End,
  type Puzzle,
  type Side,
  clonePuzzle,
  createPuzzle,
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

/** A random number source as the native Rng: mulberry32, with `below`, `shuffle` and `pick`. */
class Rng {
  private next: () => number;
  constructor(seed: number) {
    this.next = seededRandom(seed);
  }
  float(): number {
    return this.next();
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
  pick<T>(xs: T[]): T {
    return xs[this.below(xs.length)];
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

/** The board before anything is generated. */
function start(fixed: Fixed | undefined, w: number, h: number): Puzzle {
  const p = createPuzzle(w, h);
  if (fixed) {
    p.blocked = new Set(fixed.blocked);
    p.walls = new Set(fixed.walls);
  }
  return p;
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

/**
 * Whether blacking out `c` leaves every other open tile not yet drawn through two ways on (the
 * ends may have one), and the open tiles in one piece.
 */
function blackOk(p: Puzzle, c: number, drawn: boolean[], ends: number[]): boolean {
  for (const m of neighbors(p, c)) {
    if (p.blocked.has(m) || drawn[m] || ends.includes(m)) continue;
    if (neighbors(p, m).filter((x) => x !== c && !p.blocked.has(x)).length < 2) return false;
  }
  const open: number[] = [];
  for (let x = 0; x < cellCount(p); x++) if (x !== c && !p.blocked.has(x)) open.push(x);
  const seen = new Array<boolean>(cellCount(p)).fill(false);
  seen[open[0]] = true;
  const stack = [open[0]];
  let count = 1;
  while (stack.length) {
    const x = stack.pop()!;
    for (const m of neighbors(p, x)) {
      if (m !== c && !p.blocked.has(m) && !seen[m]) {
        seen[m] = true;
        count++;
        stack.push(m);
      }
    }
  }
  return count === open.length;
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

const RANK: Record<Difficulty, number> = { easy: 0, medium: 1, hard: 2, veryhard: 3 };

/**
 * Whether a build aims at the top of its points (else a random total within them): for hard and
 * very hard, or a range starting at hard's points or more.
 */
const aimsTop = (o: { target: Difficulty; range?: [number, number] }) => (o.range ? o.range[0] >= band('hard')[0] : RANK[o.target] >= RANK.hard);

/** A change to the board: a black tile or a wall. */
type Change = { black: number } | { wall: number };

const manhattan = (p: Puzzle, a: number, b: number) => Math.abs(Math.floor(a / p.w) - Math.floor(b / p.w)) + Math.abs((a % p.w) - (b % p.w));

/** The tile a change is on (a wall: its tile nearer `head`). */
function changeCell(p: Puzzle, ch: Change, head: number): number {
  if ('black' in ch) return ch.black;
  const [a, b] = edgeCells(p, ch.wall);
  return manhattan(p, a, head) <= manhattan(p, b, head) ? a : b;
}

const blackTilt = (p: Puzzle, changes: Change[]) => {
  const light = lightOf(p);
  let d = 0;
  for (const c of changes) if ('black' in c) d -= light(c.black) ? 1 : -1;
  return d;
};

export interface BuildResult {
  puzzle: Puzzle;
  points: number;
  /** The difficulty it rates (which may be outside the target's band). */
  difficulty: Difficulty;
}

export interface BuildOptions {
  w: number;
  h: number;
  target: Difficulty;
  /** Points to aim within instead of the target's band. */
  range?: [number, number];
  place: Place;
  /** Obstacles to start from (the board's size is then theirs). */
  fixed?: Fixed;
  /**
   * Ends to keep (none, one or both, in order: a one-shot's tail first); the build picks the
   * rest as it would.
   */
  ends?: End[];
  /** What else each step makes the most of (see prefer.ts's `choose`). */
  prefer?: Criterion;
}

/**
 * A one-shot built up hint by hint (`ba oneshot` with its defaults): the tail goes on the frame,
 * the exit mostly across from it, and each step the placement whose points come nearest the
 * target's share for the stroke drawn by then. Null if this seed doesn't make one.
 */
export function buildOneShot(o: BuildOptions, seed: number): BuildResult | null {
  const rand = new Rng(seed);
  const { w, h, fixed } = o;
  const p = start(fixed, w, h);
  const n = cellCount(p);
  const [lo, hi] = o.range ?? band(o.target);
  const total = aimsTop(o) ? hi : lo + rand.below(hi - lo + 1);
  // The tail: a random open tile on the frame. With fixed obstacles, the ends' colours are
  // picked as a path through the open tiles needs them; without, any (a black tile evens them).
  const light = lightOf(p);
  const want = lightEnds(p);
  const colourOk = (c: number, other?: number) =>
    !fixed || (other === undefined ? want === 1 || light(c) === (want === 2) : want === 1 ? light(c) !== light(other) : light(c) === (want === 2));
  const frame: number[] = [];
  for (let c = 0; c < n; c++) if (!p.blocked.has(c) && portsAt(p, c).length) frame.push(c);
  const given = o.ends ?? [];
  let tail: number;
  if (given.length) {
    tail = portCell(p, given[0].port);
    p.endpoints = [{ ...given[0] }];
  } else {
    const firsts = frame.filter((c) => colourOk(c));
    if (!firsts.length) return null;
    tail = rand.pick(firsts);
    p.endpoints = [portFor(p, tail, () => rand.float())];
  }
  if (p.blocked.has(tail)) return null;
  const [side] = portSide(p, p.endpoints[0].port);
  const across: Side = side === 'top' ? 'bottom' : side === 'bottom' ? 'top' : side === 'left' ? 'right' : 'left';
  const len = across === 'top' || across === 'bottom' ? w : h;
  const acrosses: number[] = [];
  for (let i = 0; i < len; i++) {
    const q = portId(p, across, i);
    if (!p.blocked.has(portCell(p, q)) && colourOk(portCell(p, q), tail)) acrosses.push(q);
  }
  const far = frame.filter((c) => c !== tail && colourOk(c, tail));
  if (given.length > 1) {
    if (p.blocked.has(portCell(p, given[1].port))) return null;
    p.endpoints.push({ ...given[1] });
  } else if (acrosses.length && (!far.length || rand.float() < 0.75)) p.endpoints.push(portEnd(rand.pick(acrosses)));
  else if (far.length) p.endpoints.push(portFor(p, rand.pick(far), () => rand.float()));
  else return null;
  p.oneShot = true;
  if (fixed && !evenColours(p, fixed, rand)) return null;
  return whole(o, rand, p, total);
}

/** The hints from the start until they stop: how far they got and the stroke's tiles. */
function strokeRun(p: Puzzle): { st: LogicState; points: number; tiles: number[]; uses: number[] } {
  const t = tally();
  const r = hintRun(p, undefined, {}, t.seen);
  return { st: r.state, points: r.count.points, tiles: strokeFrom(p, r.state.segments).tiles, uses: t.uses };
}

type Cand = { q: Puzzle; st: LogicState; points: number; tiles: number[]; uses: number[]; off: number; prefer: number };

function whole(o: BuildOptions, rand: Rng, p: Puzzle, total: number): BuildResult | null {
  const n = cellCount(p);
  let at = strokeRun(p);
  for (let step = 0; step < 4 * n; step++) {
    const open = n - p.blocked.size;
    const tiles = at.tiles;
    if (tiles.length === open) break;
    const head = tiles[tiles.length - 1];
    const drawn = new Array<boolean>(n).fill(false);
    for (const t of tiles) drawn[t] = true;
    const ends = endpointCells(p);
    const singles: Change[] = [];
    if (o.place !== 'walls') for (let c = 0; c < n; c++) if (!p.blocked.has(c) && !drawn[c] && !ends.includes(c) && blackAllowed(o.fixed, c)) singles.push({ black: c });
    if (o.place !== 'black') {
      for (let e = 0; e < edgeCount(p); e++) {
        const [a, b] = edgeCells(p, e);
        if (isUsableEdge(p, e) && !at.st.segments.has(e) && !at.st.xs.has(e) && !(drawn[a] && drawn[b])) singles.push({ wall: e });
      }
    }
    rand.shuffle(singles);
    // Colour balance: a stroke through every open tile alternates checkerboard colours, so
    // (light open tiles - dark ones) must come to [one end light] + [other end light] - 1.
    const light = lightOf(p);
    const balance = tiltOf(p);
    const need = ends.filter(light).length - 1;
    const balanced = (changes: Change[]) => ends.length !== 2 || balance + blackTilt(p, changes) === need;
    const tryChanges = (changes: Change[]): Cand | null => {
      const q = clonePuzzle(p);
      for (const c of changes) {
        if ('black' in c) {
          if (q.blocked.has(c.black) || !blackOk(q, c.black, drawn, ends)) return null;
          q.blocked.add(c.black);
        } else {
          if (!isUsableEdge(q, c.wall)) return null;
          q.walls.add(c.wall);
        }
      }
      if (!alive(q, at.st)) return null;
      const r = strokeRun(q);
      if (r.tiles.length <= tiles.length) return null;
      // The target taken in proportion to the stroke drawn.
      const share = (total * r.tiles.length) / (cellCount(q) - q.blocked.size);
      return { q, ...r, off: Math.abs(r.points - share), prefer: o.prefer ? preferScore(o.prefer, q, r.uses, r.st) : 0 };
    };
    let best: Cand | null = null;
    // With a preference, every placement rated, until NEAR of them are near the aim.
    const rated: Cand[] = [];
    let nears = 0;
    const consider = (cand: Cand | null): boolean => {
      if (!cand) return false;
      if (o.prefer) {
        rated.push(cand);
        if (cand.off <= 0.5) nears++;
        return nears >= NEAR;
      }
      if (!best || cand.off < best.off) best = cand;
      return cand.off <= 0.5;
    };
    let hit = false;
    for (const s of singles) {
      if (!balanced([s])) continue;
      if (consider(tryChanges([s]))) {
        hit = true;
        break;
      }
    }
    if (!hit && singles.length >= 2) {
      // The pairs keeping the colours balanced, nearest the head first, until 25 of them let the
      // stroke draw further.
      const pairs: [number, number][] = [];
      for (let i = 0; i < singles.length; i++) for (let j = i + 1; j < singles.length; j++) if (balanced([singles[i], singles[j]])) pairs.push([i, j]);
      rand.shuffle(pairs);
      const d = (c: Change) => manhattan(p, changeCell(p, c, head), head);
      const key = pairs.map(([i, j]) => Math.min(d(singles[i]), d(singles[j])));
      const order = pairs.map((_, k) => k).sort((a, b) => key[a] - key[b]);
      let left = 25;
      for (const k of order) {
        if (left === 0) break;
        const [i, j] = pairs[k];
        const cand = tryChanges([singles[i], singles[j]]);
        if (cand) left--;
        if (consider(cand)) break;
      }
    }
    if (o.prefer) {
      const i = choose(rated.map((r) => [r.off, r.prefer]), false);
      best = i === null ? null : rated[i];
    }
    const b = best as Cand | null;
    if (!b) {
      return null;
    }
    p = b.q;
    at = { st: b.st, points: b.points, tiles: b.tiles, uses: b.uses };
  }
  const hc = difficultyPoints(p);
  if (hc.stuck || at.tiles.length !== n - p.blocked.size) {
    return null;
  }
  return { puzzle: p, points: hc.points, difficulty: difficultyOf(hc) };
}

/**
 * A classic puzzle built up hint by hint (`ba classic` with its defaults): both ends on the
 * frame, of the colours a path needs. Aiming at hard or more with walls, each step takes the clue
 * gaining the most points per line gained (of 30 that draw further); otherwise the clue whose
 * points come nearest the target's share for the lines drawn. With walls, walls are then moved
 * until the points are in the target's band. Null if this seed doesn't make one.
 */
export function buildClassic(o: BuildOptions, seed: number): BuildResult | null {
  const rand = new Rng(seed);
  const { w, h, fixed } = o;
  let p = start(fixed, w, h);
  const keep = new Set(fixed?.walls ?? []);
  const n = cellCount(p);
  const [lo, hi] = o.range ?? band(o.target);
  const total = aimsTop(o) ? hi : lo + rand.below(hi - lo + 1);
  // With walls, hard and up build at full strength; easier, nearest the target's share (both
  // then tune the walls).
  const max = o.place !== 'black' && aimsTop(o);
  // The ends: two open tiles on the frame, (light open tiles - dark ones) + 1 of them light.
  const light = lightOf(p);
  const want = lightEnds(p);
  const frame: number[] = [];
  for (let c = 0; c < n; c++) if (!p.blocked.has(c) && portsAt(p, c).length) frame.push(c);
  // Kept ends stay as they are; the rest are picked.
  const [ga, gb] = o.ends ?? [];
  let a: number;
  if (ga) a = portCell(p, ga.port);
  else {
    const firsts = frame.filter((c) => want === 1 || light(c) === (want === 2));
    if (!firsts.length) return null;
    a = rand.pick(firsts);
  }
  let b: number;
  if (gb) b = portCell(p, gb.port);
  else {
    const others = frame.filter((c) => c !== a && (want === 1 ? light(c) !== light(a) : light(c) === (want === 2)));
    if (!others.length) return null;
    b = rand.pick(others);
  }
  if (p.blocked.has(a) || p.blocked.has(b)) return null;
  const ea = ga ? { ...ga } : portFor(p, a, () => rand.float());
  p.endpoints = [ea, gb ? { ...gb } : portFor(p, b, () => rand.float())];
  if (fixed && !evenColours(p, fixed, rand)) return null;
  if (!alive(p, EMPTY)) return null;
  const ends = endpointCells(p);
  let { count: hc, state: st } = hintRun(p);
  for (let step = 0; step < 2 * edgeCount(p) && hc.stuck; step++) {
    // Tiles with both their lines drawn (the ends: their one).
    const deg = new Array<number>(n).fill(0);
    for (const e of st.segments) for (const c of edgeCells(p, e)) deg[c]++;
    const done = deg.map((d, c) => d >= (ends.includes(c) ? 1 : 2));
    const singles: Change[] = [];
    if (o.place !== 'walls') for (let c = 0; c < n; c++) if (!p.blocked.has(c) && deg[c] === 0 && !ends.includes(c) && blackAllowed(fixed, c)) singles.push({ black: c });
    if (o.place !== 'black') for (let e = 0; e < edgeCount(p); e++) if (isUsableEdge(p, e) && !st.segments.has(e) && !st.xs.has(e)) singles.push({ wall: e });
    rand.shuffle(singles);
    const balance = tiltOf(p);
    const need = ends.filter(lightOf(p)).length - 1;
    const balanced = (changes: Change[]) => balance + blackTilt(p, changes) === need;
    const cur = p;
    const tryChanges = (changes: Change[]): { q: Puzzle; hc: HintCount & { lines: number }; st: LogicState; off: number; prefer: number } | null => {
      const q = clonePuzzle(cur);
      for (const c of changes) {
        if ('black' in c) {
          if (q.blocked.has(c.black) || !blackOk(q, c.black, done, ends)) return null;
          // Walls beside a black tile do nothing: they go with it.
          q.blocked.add(c.black);
          for (const e of cellEdges(q, c.black)) if (!keep.has(e)) q.walls.delete(e);
        } else {
          if (!isUsableEdge(q, c.wall)) return null;
          q.walls.add(c.wall);
        }
      }
      if (!alive(q, st)) return null;
      const t = tally();
      const r = hintRun(q, undefined, {}, t.seen);
      if (r.count.stuck && r.state.segments.size <= st.segments.size) return null;
      const lines = r.state.segments.size;
      let off: number;
      if (!max) {
        const full = cellCount(q) - q.blocked.size - 1;
        const f = r.count.stuck ? lines / full : 1;
        off = Math.abs(r.count.points - total * f);
      } else off = -(r.count.points - hc.points) / (lines - st.segments.size);
      return { q, hc: r.count, st: r.state, off, prefer: o.prefer ? preferScore(o.prefer, q, t.uses, r.state) : 0 };
    };
    type C = NonNullable<ReturnType<typeof tryChanges>>;
    let best: C | null = null;
    // With a preference, every placement rated, until NEAR of them are near the aim.
    const rated: C[] = [];
    let nears = 0;
    const consider = (cand: C | null): boolean => {
      if (!cand) return false;
      if (o.prefer) {
        rated.push(cand);
        if (!max && cand.off <= 0.5) nears++;
        return nears >= NEAR;
      }
      if (!best || cand.off < best.off) best = cand;
      return !max && cand.off <= 0.5;
    };
    let hit = false;
    let found = 0;
    for (const s of singles) {
      if (!balanced([s])) continue;
      const cand = tryChanges([s]);
      if (cand) found++;
      if (consider(cand)) {
        hit = true;
        break;
      }
      if (max && found >= 30) break;
    }
    // Pairs: a black tile only goes on with another (or a wall) to keep the colours balanced,
    // so those compete with the single clues; any pair when no single one draws further.
    if (!hit && singles.length >= 2) {
      const any = best === null && !rated.length;
      const pairs: [number, number][] = [];
      for (let i = 0; i < singles.length; i++)
        for (let j = i + 1; j < singles.length; j++) if ((any || 'black' in singles[i] || 'black' in singles[j]) && balanced([singles[i], singles[j]])) pairs.push([i, j]);
      rand.shuffle(pairs);
      let left = 25;
      for (const [i, j] of pairs) {
        if (left === 0) break;
        const cand = tryChanges([singles[i], singles[j]]);
        if (cand) left--;
        if (consider(cand)) break;
      }
    }
    if (o.prefer) {
      const i = choose(rated.map((r) => [r.off, r.prefer]), max);
      best = i === null ? null : rated[i];
    }
    const got = best as C | null;
    if (!got) {
      return null;
    }
    p = got.q;
    hc = got.hc;
    st = got.st;
  }
  if (hc.stuck) return null;
  if (o.place !== 'black') ({ p, hc } = tune(p, hc, st, [lo, hi], keep, 300, rand));
  return { puzzle: p, points: hc.points, difficulty: difficultyOf(hc) };
}

/**
 * Walls taken off, put on or moved, a round at a time, while it brings a solved board's points
 * nearer the band: each round the best single wall on or off, else the first of up to `budget`
 * moves that gets nearer. Black tiles and the walls in `keep` stay as they are.
 */
function tune(p: Puzzle, hc: HintCount & { lines: number }, st: LogicState, [lo, hi]: [number, number], keep: Set<number>, budget: number, rand: Rng) {
  const dist = (pts: number) => (pts < lo ? lo - pts : Math.max(0, pts - hi));
  for (;;) {
    const d = dist(hc.points);
    if (d === 0) break;
    // Walls off, and walls on edges the solution doesn't use (one there would cut it).
    const off = [...p.walls].filter((e) => !keep.has(e));
    const on: number[] = [];
    for (let e = 0; e < edgeCount(p); e++) if (isUsableEdge(p, e) && !st.segments.has(e)) on.push(e);
    rand.shuffle(on);
    type C = { q: Puzzle; hc: HintCount & { lines: number }; st: LogicState };
    let best: C | null = null;
    const rate = (q: Puzzle) => {
      const r = hintRun(q);
      if (!r.count.stuck && dist(r.count.points) < (best ? dist(best.hc.points) : d)) best = { q, hc: r.count, st: r.state };
    };
    const withWalls = (del: number | null, add: number | null) => {
      const q = clonePuzzle(p);
      if (del !== null) q.walls.delete(del);
      if (add !== null) q.walls.add(add);
      return q;
    };
    for (const x of off) rate(withWalls(x, null));
    for (const e of on) rate(withWalls(null, e));
    if (!best) {
      const moves: [number, number][] = off.flatMap((x) => on.map((e): [number, number] => [x, e]));
      rand.shuffle(moves);
      for (const [x, e] of moves.slice(0, budget)) {
        rate(withWalls(x, e));
        if (best) break;
      }
    }
    const got = best as C | null;
    if (!got) break;
    p = got.q;
    hc = got.hc;
    st = got.st;
  }
  return { p, hc };
}

/** Why a board can't be a fixed template; null if it can (or the solver gave up looking). */
export function templateProblem(p: Puzzle, blackNear = false): string | null {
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
