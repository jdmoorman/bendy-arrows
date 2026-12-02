import { test } from 'vitest';
import { createPuzzle, portEnd, portId } from '../../src/model';
import { solve } from '../../src/solver';
import { record } from '../out';

// Every connected wall shape (free polystick: unit walls joined at their corners, flips and
// turns counted once) of 2 to 6 walls, put in the middle of an empty board with free ends:
// does any solution survive? Writes research/out/wall-palette-<size>.txt.

type Seg = [number, number, 0 | 1]; // 0: (x,y)-(x+1,y), 1: (x,y)-(x,y+1)
const key = (s: Seg[]) => s.map((g) => g.join(',')).sort().join(' ');

function normalize(s: Seg[]): Seg[] {
  const mx = Math.min(...s.map((g) => g[0]));
  const my = Math.min(...s.map((g) => g[1]));
  return s.map(([x, y, d]) => [x - mx, y - my, d] as Seg);
}

function transforms(s: Seg[]): Seg[][] {
  const pts = s.map(([x, y, d]) => [[x, y], d ? [x, y + 1] : [x + 1, y]]);
  const fs: ((p: number[]) => number[])[] = [
    ([x, y]) => [x, y], ([x, y]) => [-x, y], ([x, y]) => [x, -y], ([x, y]) => [-x, -y],
    ([x, y]) => [y, x], ([x, y]) => [-y, x], ([x, y]) => [y, -x], ([x, y]) => [-y, -x],
  ];
  return fs.map((f) =>
    normalize(
      pts.map(([a, b]) => {
        const [p, q] = [f(a), f(b)];
        const [lo, hi] = p[0] < q[0] || p[1] < q[1] ? [p, q] : [q, p];
        return [lo[0], lo[1], hi[0] === lo[0] ? 1 : 0] as Seg;
      }),
    ),
  );
}
const canon = (s: Seg[]) => transforms(s).map(key).sort()[0];

function neighbours([x, y, d]: Seg): Seg[] {
  const ends = d ? [[x, y], [x, y + 1]] : [[x, y], [x + 1, y]];
  return ends.flatMap(([px, py]) => [[px, py, 0], [px - 1, py, 0], [px, py, 1], [px, py - 1, 1]] as Seg[]);
}

function polysticks(maxN: number): Seg[][][] {
  const levels: Seg[][][] = [[], [[[0, 0, 0]]]];
  for (let n = 2; n <= maxN; n++) {
    const seen = new Map<string, Seg[]>();
    for (const s of levels[n - 1]) {
      const have = new Set(s.map((g) => g.join(',')));
      for (const g of s)
        for (const nb of neighbours(g)) {
          if (have.has(nb.join(','))) continue;
          const t = normalize([...s, nb]);
          const k = canon(t);
          if (!seen.has(k)) seen.set(k, t);
        }
    }
    levels.push([...seen.values()]);
  }
  return levels;
}

function place(w: number, s: Seg[]) {
  const W = Math.max(...s.map(([x, , d]) => x + (d ? 0 : 1)));
  const H = Math.max(...s.map(([, y, d]) => y + (d ? 1 : 0)));
  const ox = Math.floor((w - W) / 2);
  const oy = Math.floor((w - H) / 2);
  const p = createPuzzle(w, w);
  const hc = w * (w - 1);
  for (const [x0, y0, d] of s) {
    const [x, y] = [x0 + ox, y0 + oy];
    if (d === 1) p.walls.add(y * (w - 1) + (x - 1)); // between (y,x-1) and (y,x)
    else p.walls.add(hc + (y - 1) * w + x); // between (y-1,x) and (y,x)
  }
  return p;
}

function draw(s: Seg[]): string[] {
  const W = Math.max(...s.map(([x, , d]) => x + (d ? 0 : 1)));
  const H = Math.max(...s.map(([, y, d]) => y + (d ? 1 : 0)));
  const has = new Set(s.map((g) => g.join(',')));
  const lines: string[] = [];
  for (let y = 0; y <= H; y++) {
    let a = '';
    let b = '';
    for (let x = 0; x <= W; x++) {
      a += '+' + (x < W ? (has.has(`${x},${y},0`) ? '--' : '  ') : '');
      if (y < H) b += (has.has(`${x},${y},1`) ? '|' : ' ') + (x < W ? '  ' : '');
    }
    lines.push(a);
    if (y < H) lines.push(b);
  }
  return lines;
}

/** Dead-end tiles (one way out) must be path ends; on an even board the two ends differ in colour. */
function obstruction(p: ReturnType<typeof createPuzzle>): string | null {
  const w = p.w;
  const deg = (r: number, c: number) => {
    let d = 0;
    if (c > 0 && !p.walls.has(r * (w - 1) + c - 1)) d++;
    if (c < w - 1 && !p.walls.has(r * (w - 1) + c)) d++;
    if (r > 0 && !p.walls.has(w * (w - 1) + (r - 1) * w + c)) d++;
    if (r < w - 1 && !p.walls.has(w * (w - 1) + r * w + c)) d++;
    return d;
  };
  const ends: number[] = [];
  for (let r = 0; r < w; r++) for (let c = 0; c < w; c++) {
    const d = deg(r, c);
    if (d === 0) return 'sealed tile';
    if (d === 1) return 'dead end';
  }
  return null;
}

function resolve(p: ReturnType<typeof createPuzzle>): string {
  // Ends only on the frame: try a few frame end pairs of opposite colours.
  const why = obstruction(p);
  const w = p.w;
  const pairs: [number, number][] = [
    [portId(p, 'top', 0), portId(p, 'top', w - 1)],
    [portId(p, 'top', 0), portId(p, 'top', 1)],
    [portId(p, 'top', 0), portId(p, 'bottom', 0)],
    [portId(p, 'left', 2), portId(p, 'right', 2)],
  ];
  for (const [a, b] of pairs) {
    const q = { ...p, endpoints: [portEnd(a), portEnd(b)] };
    if (solve(q, { maxSolutions: 1, nodeLimit: 1_000_000 }).status === 'unique') return why ? `ok?!(${why})` : 'ok';
  }
  return why ? `NO(${why})` : 'unknown';
}

const levels = polysticks(6);
for (const n of [2, 3, 4, 5, 6]) {
  test(`palette ${n}`, () => {
    const name = `wall-palette-${n}.txt`;
    record(name, `${n} walls: ${levels[n].length} shapes`);
    levels[n].forEach((s, i) => {
      const r = [8, 10].map((w) => resolve(place(w, s)));
      record(name, `#${i} 8x8=${r[0]} 10x10=${r[1]}`);
      record(name, draw(s).join('\n'));
    });
  });
}
