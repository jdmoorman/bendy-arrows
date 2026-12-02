import { test } from 'vitest';
import { createPuzzle, edgeCells, portEnd, portId } from '../../src/model';
import { solve } from '../../src/solver';
import { record } from '../out';

// Draw one solution for shape 6-#210 on 8×8 with frame ends.
test('show 210', () => {
  const w = 8;
  const p = createPuzzle(w, w);
  const hc = w * (w - 1);
  const segs: [number, number, number][] = [[0, 0, 0], [1, 0, 0], [2, 0, 1], [2, 1, 0], [3, 1, 1], [3, 2, 0]];
  const [ox, oy] = [Math.floor((w - 4) / 2), Math.floor((w - 2) / 2)];
  for (const [x0, y0, d] of segs) {
    const [x, y] = [x0 + ox, y0 + oy];
    if (d) p.walls.add(y * (w - 1) + x - 1);
    else p.walls.add(hc + (y - 1) * w + x);
  }
  for (const [a, b] of [[portId(p, 'top', 0), portId(p, 'top', w - 1)], [portId(p, 'top', 0), portId(p, 'top', 1)], [portId(p, 'top', 0), portId(p, 'bottom', 0)], [portId(p, 'left', 2), portId(p, 'right', 2)]]) {
    const r = solve({ ...p, endpoints: [portEnd(a), portEnd(b)] }, { maxSolutions: 1 });
    record('wall-palette-show.txt', `status ${r.status}`);
    if (r.status !== 'unique') continue;
    const used = new Set(r.solutions[0]);
    const H = (r: number, c: number) => r * (w - 1) + c; // (r,c)-(r,c+1)
    const V = (r: number, c: number) => hc + r * w + c; // (r,c)-(r+1,c)
    const out: string[] = [];
    for (let r = 0; r <= w; r++) {
      let top = '+';
      for (let c = 0; c < w; c++) top += (r === 0 || r === w || p.walls.has(V(r - 1, c)) ? '---' : '   ') + '+';
      out.push(top);
      if (r === w) break;
      let mid = '|';
      for (let c = 0; c < w; c++) {
        const L = c > 0 && used.has(H(r, c - 1));
        const R = c < w - 1 && used.has(H(r, c));
        const U = r > 0 && used.has(V(r - 1, c));
        const D = r < w - 1 && used.has(V(r, c));
        const ch = ({ LR: '─', UD: '│', RD: '┌', LD: '┐', UR: '└', LU: '┘' } as Record<string, string>)[
          [L && 'L', U && 'U', R && 'R', D && 'D'].filter(Boolean).join('').replace(/^(.)(.)$/, (m) => ({ LR: 'LR', UD: 'UD', RD: 'RD', LD: 'LD', UR: 'UR', LU: 'LU' } as Record<string, string>)[m] ?? m)
        ] ?? '•';
        mid += (L ? '─' : ' ') + ch + (R ? '─' : ' ');
        mid += c === w - 1 || p.walls.has(H(r, c)) ? '|' : ' ';
      }
      out.push(mid);
    }
    record('wall-palette-show.txt', out.join('\n'));
    return;
  }
});
