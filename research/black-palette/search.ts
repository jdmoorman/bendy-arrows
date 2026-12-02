import { createPuzzle, portEnd, portId, type Puzzle } from '../../src/model';
import { solve } from '../../src/solver';
import { record } from '../out';

// Every shape of 2 to 6 black tiles joined by edges or corners (free polyplets: flips and
// turns counted once), put in the middle of an empty 8×8 and 10×10 board whose path must
// start and end on the frame: does any solution survive?
// Writes research/out/black-palette-<size>-<shard>.txt; watch with
// `node research/wall-palette/progress.mjs black-palette`.

type Cell = [number, number]; // [x, y]
const key = (s: Cell[]) => s.map((c) => c.join(',')).sort().join(' ');

function normalize(s: Cell[]): Cell[] {
  const mx = Math.min(...s.map((c) => c[0]));
  const my = Math.min(...s.map((c) => c[1]));
  return s.map(([x, y]) => [x - mx, y - my] as Cell);
}
const FS: ((c: Cell) => Cell)[] = [
  ([x, y]) => [x, y], ([x, y]) => [-x, y], ([x, y]) => [x, -y], ([x, y]) => [-x, -y],
  ([x, y]) => [y, x], ([x, y]) => [-y, x], ([x, y]) => [y, -x], ([x, y]) => [-y, -x],
];
const canon = (s: Cell[]) => FS.map((f) => key(normalize(s.map(f)))).sort()[0];

export function polyplets(maxN: number): Cell[][][] {
  const levels: Cell[][][] = [[], [[[0, 0]]]];
  for (let n = 2; n <= maxN; n++) {
    const seen = new Map<string, Cell[]>();
    for (const s of levels[n - 1]) {
      const have = new Set(s.map((c) => c.join(',')));
      for (const [x, y] of s)
        for (let dx = -1; dx <= 1; dx++)
          for (let dy = -1; dy <= 1; dy++) {
            const nb: Cell = [x + dx, y + dy];
            if (have.has(nb.join(','))) continue;
            const t = normalize([...s, nb]);
            const k = canon(t);
            if (!seen.has(k)) seen.set(k, t);
          }
    }
    // Sort for stable ids across runs.
    levels.push([...seen.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, t]) => t));
  }
  return levels;
}

function place(w: number, s: Cell[]): Puzzle {
  const W = Math.max(...s.map((c) => c[0])) + 1;
  const H = Math.max(...s.map((c) => c[1])) + 1;
  const ox = Math.floor((w - W) / 2);
  const oy = Math.floor((w - H) / 2);
  const p = createPuzzle(w, w);
  for (const [x, y] of s) p.blocked.add((y + oy) * w + x + ox);
  return p;
}

/** A reason no solution can exist, from local counting alone. */
function obstruction(p: Puzzle): string | null {
  const w = p.w;
  const open = (r: number, c: number) => r >= 0 && c >= 0 && r < w && c < w && !p.blocked.has(r * w + c);
  const count = [0, 0];
  for (let r = 0; r < w; r++)
    for (let c = 0; c < w; c++) {
      if (!open(r, c)) continue;
      count[(r + c) % 2]++;
      const d = +open(r - 1, c) + +open(r + 1, c) + +open(r, c - 1) + +open(r, c + 1);
      if (d === 0) return 'sealed tile';
      if (d === 1 && r > 0 && c > 0 && r < w - 1 && c < w - 1) return 'dead end';
    }
  if (Math.abs(count[0] - count[1]) > 1) return 'colour imbalance';
  return null;
}

/** Frame end pairs with the colours a path needs: opposite when the colours balance, else both on the larger. */
function endPairs(p: Puzzle): [number, number][] {
  const w = p.w;
  const frame: [number, number][] = []; // [cell, port]
  for (let c = 0; c < w; c++) frame.push([c, portId(p, 'top', c)]);
  for (let r = 1; r < w; r++) frame.push([r * w + w - 1, portId(p, 'right', r)]);
  for (let c = w - 2; c >= 0; c--) frame.push([(w - 1) * w + c, portId(p, 'bottom', c)]);
  for (let r = w - 2; r >= 1; r--) frame.push([r * w, portId(p, 'left', r)]);
  const col = (cell: number) => (Math.floor(cell / w) + (cell % w)) % 2;
  const count = [0, 0];
  for (let i = 0; i < w * w; i++) if (!p.blocked.has(i)) count[col(i)]++;
  const [ca, cb] = count[0] === count[1] ? [0, 1] : count[0] > count[1] ? [0, 0] : [1, 1];
  const A = frame.filter(([c]) => col(c) === ca).map(([, port]) => port);
  const B = frame.filter(([c]) => col(c) === cb).map(([, port]) => port);
  const L = A.length;
  const picks: [number, number][] = [
    [A[0], B[ca === cb ? 1 : 0]],
    [A[0], B[Math.floor(L / 2)]],
    [A[Math.floor(L / 4)], B[Math.floor((3 * L) / 4)]],
    [A[Math.floor(L / 8)], B[Math.floor(L / 8) + (ca === cb ? 1 : 0)]],
  ];
  return picks.filter(([a, b]) => a !== b);
}

/** Harder look for shapes the first pass left unknown: many end pairs, each with a small budget. */
function retry(p: Puzzle): string {
  const why = obstruction(p);
  if (why) return `NO(${why})`;
  const w = p.w;
  const col = (cell: number) => (Math.floor(cell / w) + (cell % w)) % 2;
  const count = [0, 0];
  for (let i = 0; i < w * w; i++) if (!p.blocked.has(i)) count[col(i)]++;
  const frame: [number, number][] = [];
  for (let i = 0; i < w; i++) {
    frame.push([i, portId(p, 'top', i)], [(w - 1) * w + i, portId(p, 'bottom', i)]);
    if (i > 0 && i < w - 1) frame.push([i * w, portId(p, 'left', i)], [i * w + w - 1, portId(p, 'right', i)]);
  }
  const need = (a: number, b: number) =>
    count[0] === count[1] ? col(a) !== col(b) : col(a) === col(b) && col(a) === (count[0] > count[1] ? 0 : 1);
  let tries = 0;
  for (let i = 0; i < frame.length; i++)
    for (let j = i + 1; j < frame.length; j++) {
      if (!need(frame[i][0], frame[j][0]) || frame[i][0] === frame[j][0]) continue;
      if (++tries > 120) return 'unknown';
      const q = { ...p, endpoints: [portEnd(frame[i][1]), portEnd(frame[j][1])] };
      const st = solve(q, { maxSolutions: 1, nodeLimit: 200_000 }).status;
      if (st === 'unique') return 'ok';
    }
  return 'unknown';
}

export function rerunUnknown(n: number, ids: number[]): void {
  for (const i of ids) {
    const r = [8, 10].map((w) => retry(place(w, levels[n][i])));
    record(`black-palette-retry-${n}-${ids[0]}.txt`, `${n}-${i} 8x8=${r[0]} 10x10=${r[1]}`);
  }
}

function resolve(p: Puzzle): string {
  const why = obstruction(p);
  if (!why)
    for (const [a, b] of endPairs(p)) {
      const q = { ...p, endpoints: [portEnd(a), portEnd(b)] };
      if (solve(q, { maxSolutions: 1, nodeLimit: 1_000_000 }).status === 'unique') return 'ok';
    }
  return why ? `NO(${why})` : 'unknown';
}

export function draw(s: Cell[]): string[] {
  const W = Math.max(...s.map((c) => c[0])) + 1;
  const H = Math.max(...s.map((c) => c[1])) + 1;
  const has = new Set(s.map((c) => c.join(',')));
  return Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => (has.has(`${x},${y}`) ? 'X' : '.')).join(' '));
}

const levels = polyplets(6);

export function run(n: number, shard: number, of: number): void {
  const name = `black-palette-${n}-${shard}.txt`;
  levels[n].forEach((s, i) => {
    if (i % of !== shard) return;
    const r = [8, 10].map((w) => resolve(place(w, s)));
    record(name, `#${i} 8x8=${r[0]} 10x10=${r[1]}`);
    record(name, draw(s).join('\n'));
  });
}
