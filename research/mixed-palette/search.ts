import { cellAt, createPuzzle, edgeBetween, portEnd, portId, type Puzzle } from '../../src/model';
import { solve } from '../../src/solver';
import { record } from '../out';

// Mixed shapes: 1 to 3 walls together with 1 to 3 black tiles, all joined into one piece
// (tiles touch tiles by an edge or a corner, walls touch walls end to end, and a wall touches a
// tile when one of its ends is a corner of the tile). A wall along a black tile's side changes
// nothing, so none is allowed. Flips and turns count once. Each shape goes in the middle of an
// empty 8×8 and 10×10 board whose path must start and end on the frame: does a solution survive?
// Writes research/out/mixed-palette-<walls>w<tiles>t-<shard>.txt.

/**
 * Elements in doubled coordinates: a tile at (2x+1, 2y+1), a wall along the top of tile (x, y)
 * at (2x+1, 2y), a wall along its left side at (2x, 2y+1). The parity says which it is.
 */
type El = [number, number];
const isTile = ([x, y]: El) => x % 2 !== 0 && y % 2 !== 0;
const isWall = ([x, y]: El) => (x + y) % 2 !== 0;
const ends = ([x, y]: El): El[] => (y % 2 === 0 ? [[x - 1, y], [x + 1, y]] : [[x, y - 1], [x, y + 1]]);
const corners = ([x, y]: El): El[] => [[x - 1, y - 1], [x + 1, y - 1], [x - 1, y + 1], [x + 1, y + 1]];
const same = (a: El, b: El) => a[0] === b[0] && a[1] === b[1];

function touches(a: El, b: El): boolean {
  if (same(a, b)) return false;
  if (isTile(a) && isTile(b)) return Math.abs(a[0] - b[0]) <= 2 && Math.abs(a[1] - b[1]) <= 2;
  if (isWall(a) && isWall(b)) return ends(a).some((p) => ends(b).some((q) => same(p, q)));
  const [t, w] = isTile(a) ? [a, b] : [b, a];
  return ends(w).some((p) => corners(t).some((q) => same(p, q)));
}
/** A wall on a black tile's side. */
const wasted = (s: El[]) => s.some((w) => isWall(w) && s.some((t) => isTile(t) && Math.abs(t[0] - w[0]) + Math.abs(t[1] - w[1]) === 1));

const key = (s: El[]) => s.map((c) => c.join(',')).sort().join(' ');
function normalize(s: El[]): El[] {
  // Shift by even amounts so parities (and so element kinds) survive.
  const mx = Math.min(...s.map((c) => c[0])) & ~1;
  const my = Math.min(...s.map((c) => c[1])) & ~1;
  return s.map(([x, y]) => [x - mx, y - my] as El);
}
const FS: ((c: El) => El)[] = [
  ([x, y]) => [x, y], ([x, y]) => [-x, y], ([x, y]) => [x, -y], ([x, y]) => [-x, -y],
  ([x, y]) => [y, x], ([x, y]) => [-y, x], ([x, y]) => [y, -x], ([x, y]) => [-y, -x],
];
const canon = (s: El[]) => FS.map((f) => key(normalize(s.map(f)))).sort()[0];
const counts = (s: El[]) => [s.filter(isWall).length, s.filter(isTile).length];

/** Every connected shape of at most 3 walls and 3 tiles, keyed `${walls}w${tiles}t`, in a stable order. */
export function mixedShapes(): Map<string, El[][]> {
  const all = new Map<string, El[]>();
  let frontier: El[][] = [[[1, 1]], [[1, 0]]];
  for (const s of frontier) all.set(canon(s), s);
  while (frontier.length) {
    const next: El[][] = [];
    for (const s of frontier) {
      const [nw, nt] = counts(s);
      for (const e of s)
        for (let dx = -3; dx <= 3; dx++)
          for (let dy = -3; dy <= 3; dy++) {
            const c: El = [e[0] + dx, e[1] + dy];
            if (c[0] % 2 === 0 && c[1] % 2 === 0) continue; // a lattice point, not an element
            if ((isWall(c) && nw >= 3) || (isTile(c) && nt >= 3)) continue;
            if (s.some((o) => same(o, c)) || !touches(e, c)) continue;
            const t = normalize([...s, c]);
            if (wasted(t)) continue;
            const k = canon(t);
            if (!all.has(k)) (all.set(k, t), next.push(t));
          }
    }
    frontier = next;
  }
  const out = new Map<string, El[][]>();
  for (const [k, s] of [...all.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const [nw, nt] = counts(s);
    if (!nw || !nt) continue;
    const g = `${nw}w${nt}t`;
    if (!out.has(g)) out.set(g, []);
    out.get(g)!.push(s);
  }
  return out;
}

/** The shape centred on an empty w×w board, or null if it doesn't fit inside the frame. */
export function place(w: number, s: El[]): Puzzle {
  const xs = s.map((c) => c[0]);
  const ys = s.map((c) => c[1]);
  const ox = 2 * Math.round((w - (Math.min(...xs) + Math.max(...xs)) / 2) / 2);
  const oy = 2 * Math.round((w - (Math.min(...ys) + Math.max(...ys)) / 2) / 2);
  const p = createPuzzle(w, w);
  for (const [x0, y0] of s) {
    const x = x0 + ox;
    const y = y0 + oy;
    if (isTile([x, y])) p.blocked.add(cellAt(p, (y - 1) / 2, (x - 1) / 2));
    else if (y % 2 === 0) p.walls.add(edgeBetween(p, cellAt(p, y / 2 - 1, (x - 1) / 2), cellAt(p, y / 2, (x - 1) / 2)));
    else p.walls.add(edgeBetween(p, cellAt(p, (y - 1) / 2, x / 2 - 1), cellAt(p, (y - 1) / 2, x / 2)));
  }
  return p;
}

const col = (p: Puzzle, cell: number) => (Math.floor(cell / p.w) + (cell % p.w)) % 2;
function colourCounts(p: Puzzle): number[] {
  const count = [0, 0];
  for (let i = 0; i < p.w * p.h; i++) if (!p.blocked.has(i)) count[col(p, i)]++;
  return count;
}

/** A reason no solution can exist, from local counting alone. */
function obstruction(p: Puzzle): string | null {
  const w = p.w;
  const open = (r: number, c: number) => r >= 0 && c >= 0 && r < w && c < w && !p.blocked.has(r * w + c);
  const link = (r: number, c: number, r2: number, c2: number) => open(r2, c2) && !p.walls.has(edgeBetween(p, r * w + c, r2 * w + c2));
  for (let r = 0; r < w; r++)
    for (let c = 0; c < w; c++) {
      if (!open(r, c)) continue;
      const d = +link(r, c, r - 1, c) + +link(r, c, r + 1, c) + +link(r, c, r, c - 1) + +link(r, c, r, c + 1);
      if (d === 0) return 'sealed tile';
      if (d === 1 && r > 0 && c > 0 && r < w - 1 && c < w - 1) return 'dead end';
    }
  const [a, b] = colourCounts(p);
  if (Math.abs(a - b) > 1) return 'colour imbalance';
  return null;
}

/** Frame tiles with their ports, and whether a pair of them has the end colours a path needs. */
function frame(p: Puzzle) {
  const w = p.w;
  const f: [number, number][] = [];
  for (let c = 0; c < w; c++) f.push([c, portId(p, 'top', c)]);
  for (let r = 1; r < w; r++) f.push([r * w + w - 1, portId(p, 'right', r)]);
  for (let c = w - 2; c >= 0; c--) f.push([(w - 1) * w + c, portId(p, 'bottom', c)]);
  for (let r = w - 2; r >= 1; r--) f.push([r * w, portId(p, 'left', r)]);
  const [n0, n1] = colourCounts(p);
  const need = (a: number, b: number) =>
    a !== b && !p.blocked.has(a) && !p.blocked.has(b) &&
    (n0 === n1 ? col(p, a) !== col(p, b) : col(p, a) === col(p, b) && col(p, a) === (n0 > n1 ? 0 : 1));
  return { f, need };
}

/** Spread-out end pairs first, then up to `tries` pairs in all, each with `budget` solver steps. */
function resolve(p: Puzzle, tries: number, budget: number): string {
  const why = obstruction(p);
  if (why) return `NO(${why})`;
  const { f, need } = frame(p);
  const L = f.length;
  const order: [number, number][] = [];
  for (const step of [L / 2, L / 4, (3 * L) / 4, 1]) for (let i = 0; i < L; i += Math.max(1, Math.floor(L / 8))) order.push([i, (i + Math.floor(step)) % L]);
  for (let i = 0; i < L; i++) for (let j = i + 1; j < L; j++) order.push([i, j]);
  const seen = new Set<string>();
  let n = 0;
  for (const [i, j] of order) {
    const [a, b] = [f[i], f[j]];
    const k = i < j ? `${i},${j}` : `${j},${i}`;
    if (seen.has(k) || !need(a[0], b[0])) continue;
    seen.add(k);
    if (++n > tries) break;
    const q = { ...p, endpoints: [portEnd(a[1]), portEnd(b[1])] };
    if (solve(q, { maxSolutions: 1, nodeLimit: budget }).status === 'unique') return 'ok';
  }
  return 'unknown';
}

/** The shape as text: X black tile, . open tile, walls as | and -- between tiles, + at corners. */
export function draw(s: El[]): string[] {
  const xs = s.map((c) => c[0]);
  const ys = s.map((c) => c[1]);
  const x0 = Math.min(...xs) & ~1, y0 = Math.min(...ys) & ~1;
  const x1 = Math.max(...xs) | 1, y1 = Math.max(...ys) | 1;
  const has = new Set(s.map((c) => c.join(',')));
  const rows: string[] = [];
  for (let y = y0; y <= y1 + 1; y++) {
    let line = '';
    for (let x = x0; x <= x1 + 1; x++) {
      const h = has.has(`${x},${y}`);
      if (x % 2 === 0 && y % 2 === 0) line += '+';
      else if (y % 2 === 0) line += h ? '--' : '  ';
      else if (x % 2 === 0) line += h ? '|' : ' ';
      else line += h ? 'XX' : ' .';
    }
    rows.push(line.trimEnd());
  }
  while (rows.length && !rows[rows.length - 1].replace(/[+ ]/g, '')) rows.pop();
  while (rows.length && !rows[0].replace(/[+ ]/g, '')) rows.shift();
  return rows;
}

export function run(group: string, shard: number, of: number): void {
  const shapes = mixedShapes().get(group) ?? [];
  const name = `mixed-palette-${group}-${shard}.txt`;
  shapes.forEach((s, i) => {
    if (i % of !== shard) return;
    const r = [8, 10].map((w) => {
      const p = place(w, s);
      const first = resolve(p, 4, 1_000_000);
      return first === 'unknown' ? resolve(p, 120, 200_000) : first;
    });
    record(name, `#${i} 8x8=${r[0]} 10x10=${r[1]} els=${JSON.stringify(s)}`);
    record(name, draw(s).join('\n'));
  });
}
