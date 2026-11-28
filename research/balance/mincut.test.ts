import { test } from 'vitest';
import { writeFileSync } from 'node:fs';
import { decodePuzzle } from '../../src/codec';
import { difficultyOf } from '../../src/difficulty';
import { ALL_PACKS } from '../../src/levels';
import { ALL_RULES, AREA_SOURCES, applyStep, deductions, hintJourney, logicStep, strokeJourney, type Deduction, type LogicOptions, type LogicState } from '../../src/logic';
import { cellCount, edgeCells, edgeCount, endpointCells, isOneShot, isUsableEdge, openCells, type Puzzle } from '../../src/model';
import { SAMPLES } from '../../tests/samples';
import { outPath, record } from '../out';

// The min-cut search for Checkerboard balance (area source 'mincut'):
// A. Does it find the same areas as a straight port of the gist (pairing redone per border)?
// B. Which balance moves does it find that the other sources don't, and the other way round?
// C. How do hint journeys (and so ratings) change with it, and what does it cost?
const NAME = 'balance/mincut.txt';
const WITHOUT: LogicOptions = { areaSources: AREA_SOURCES.filter((x) => x !== 'mincut') };
const ONLY: LogicOptions = { areaSources: ['mincut'] };
const marks = (d: Deduction) => JSON.stringify([[...d.segments].sort(), [...d.xs].sort()]);
const areaKey = (cells: number[]) => [...cells].sort((a, b) => a - b).join(',');

/**
 * The gist, as written (pairing redone from scratch for each border and end), on the board with
 * the path closed into a loop through made-up tiles n and n + 1 (see oneExitAreas). Made-up
 * borders get ids from edgeCount(p) on and count as drawn.
 */
function referenceAreas(p: Puzzle, real: number[]): { areas: Map<string, { border: number; x: number; virtual: boolean }>; edges: [number, number, number][]; n: number } {
  const n = cellCount(p);
  const total = n + 2;
  const sh = new Uint8Array(total);
  for (let c = 0; c < n; c++) sh[c] = (Math.floor(c / p.w) + (c % p.w)) % 2;
  const edges: [number, number, number][] = real.map((e) => [e, ...edgeCells(p, e)] as [number, number, number]);
  let made = edgeCount(p);
  const ends = endpointCells(p).filter((c) => !p.blocked.has(c)).slice(0, 2);
  if (ends.length === 1 || (ends.length === 2 && sh[ends[0]] === sh[ends[1]])) {
    sh[n] = 1 - sh[ends[0]];
    for (const c of ends) edges.push([made++, c, n]);
  } else if (ends.length === 2) {
    sh[n] = 1 - sh[ends[0]];
    sh[n + 1] = 1 - sh[ends[1]];
    edges.push([made++, ends[0], n], [made++, ends[1], n + 1], [made++, n, n + 1]);
  }
  const areas = new Map<string, { border: number; x: number; virtual: boolean }>();
  for (const [e, a, b] of edges) {
    for (const [x, y] of [[a, b], [b, a]]) {
      const nb: number[][] = Array.from({ length: total }, () => []);
      for (const [f, u, v] of edges) {
        if (f === e) continue;
        nb[u].push(v);
        nb[v].push(u);
      }
      const partner = new Map<number, number>();
      const tryToPair = (s: number, tried: Set<number>): boolean => {
        for (const o of nb[s]) {
          if (tried.has(o)) continue;
          tried.add(o);
          if (!partner.has(o) || tryToPair(partner.get(o)!, tried)) {
            partner.set(s, o);
            partner.set(o, s);
            return true;
          }
        }
        return false;
      };
      for (let s = 0; s < total; s++) if (nb[s].length && sh[s] === sh[x]) tryToPair(s, new Set());
      if (!partner.has(x)) continue;
      const region = new Set([x]);
      const todo = [x];
      let ok = true;
      while (todo.length && ok) {
        const s = todo.pop()!;
        const next = sh[s] === sh[x] ? nb[s] : [partner.get(s)];
        for (const o of next) {
          if (o === undefined) { ok = false; break; }
          if (!region.has(o)) { region.add(o); todo.push(o); }
        }
      }
      if (!ok || region.has(y)) continue;
      const tiles = [...region].filter((t) => t < n);
      const k = areaKey(tiles);
      if (!areas.has(k)) areas.set(k, { border: e, x, virtual: tiles.length < region.size });
    }
  }
  return { areas, edges, n };
}

/** The borders the area rules see, or null when the state may have an obviously closed loop border. */
function graphEdges(p: Puzzle, s: LogicState): number[] | null {
  const ends = new Set(endpointCells(p));
  const deg = new Int32Array(cellCount(p));
  for (const e of s.segments) for (const c of edgeCells(p, e)) deg[c]++;
  const full = (c: number) => deg[c] === (ends.has(c) ? 1 : 2);
  const out: number[] = [];
  for (let e = 0; e < edgeCount(p); e++) {
    if (!isUsableEdge(p, e) || s.xs.has(e)) continue;
    const [a, b] = edgeCells(p, e);
    if (!s.segments.has(e)) {
      if (full(a) || full(b)) continue;
      if (deg[a] === 1 && deg[b] === 1 && !ends.has(a) && !ends.has(b)) return null;
    }
    out.push(e);
  }
  return out;
}

test('min-cut checkerboard areas', () => {
  writeFileSync(outPath(NAME), '');
  const puzzles = [
    ...SAMPLES.map((s) => ({ name: s.name, code: s.code })),
    ...ALL_PACKS.flatMap((pk) => pk.levels.map((code, i) => ({ name: `${pk.name} ${i + 1}`, code }))),
  ];
  let states = 0, compared = 0, refOnly = 0, fastOnly = 0;
  let onlyMincut = 0, onlyOthers = 0, both = 0;
  let tWith = 0, tWithout = 0;
  const ratingChanges: string[] = [];
  const order = ['easy', 'medium', 'hard', 'veryhard'];
  for (const { name, code } of puzzles) {
    const p = decodePuzzle(code);
    const cells = openCells(p);
    const limit = Math.min(cells.length - 1, Math.floor((p.w * p.h - 1) / 2));
    let st: LogicState = { segments: new Set(), xs: new Set() };
    for (let i = 0; i < 300; i++) {
      states++;
      const fast = deductions(p, st, ['balance'], ONLY);
      const others = deductions(p, st, ['balance'], WITHOUT);
      // B. Moves (by their marks) only one side finds.
      const fm = new Set(fast.map(marks));
      const om = new Set(others.map(marks));
      for (const k of fm) (om.has(k) ? both++ : onlyMincut++);
      for (const k of om) if (!fm.has(k)) onlyOthers++;
      // A. Against the gist: every area the fast search used is one the gist finds, and every
      // gist area with no path end that gives the gist a move is one the fast search used.
      const edges = cells.length <= 100 ? graphEdges(p, st) : null;
      if (edges) {
        compared++;
        const { areas: ref, edges: all, n } = referenceAreas(p, edges);
        const used = new Set(fast.map((d) => areaKey(d.cells!)));
        for (const k of used) if (!ref.has(k)) { fastOnly++; record(NAME, `A fast-only ${name} step ${i} tiles ${cells.length}: ${k}`); }
        const drawn = (f: number) => f >= edgeCount(p) || st.segments.has(f);
        const sh = (c: number) => (c >= n ? -1 : (Math.floor(c / p.w) + (c % p.w)) % 2);
        for (const [k, { border, x, virtual }] of ref) {
          const area = k.split(',').map(Number);
          if (virtual || area.length < 2 || area.length > limit) continue;
          const inA = new Set(area);
          // Ways out from tiles of the other colour than x (made-up borders count as drawn).
          const outs = all.filter(([, u, v]) => inA.has(u) !== inA.has(v) && sh(inA.has(u) ? u : v) !== sh(x)).map(([f]) => f);
          const filled = outs.filter(drawn);
          const open = outs.filter((f) => !drawn(f));
          const move = !drawn(border) || (filled.length === 1 && open.length > 0) || (!filled.length && open.length === 1);
          if (move && !used.has(k)) { refOnly++; record(NAME, `A ref-only ${name} step ${i} tiles ${cells.length}: ${k}`); }
        }
      }
      const step = logicStep(p, st, ALL_RULES);
      if (step.contradiction || step.solved || (!step.segments.length && !step.xs.length)) break;
      st = applyStep(st, step);
    }
    // C. Hint journeys with and without the min-cut areas.
    const journey = (opts: LogicOptions) => (isOneShot(p) ? strokeJourney(p, opts) : hintJourney(p, opts));
    let t = performance.now();
    const a = journey({});
    tWith += performance.now() - t;
    t = performance.now();
    const b = journey(WITHOUT);
    tWithout += performance.now() - t;
    const rate = (j: typeof a) => difficultyOf({ hints: j.steps.length, stuck: j.outcome === 'stuck', maxArea: Math.max(0, ...j.steps.map((s) => s.area ?? 0)) });
    const desc = (j: typeof a) => `${j.steps.length} hints${j.outcome === 'stuck' ? ' (stuck)' : ''} [${j.steps.map((s) => s.rule + (s.area ? s.area : '')).join(' ')}]`;
    const ra = rate(a), rb = rate(b);
    if (desc(a) !== desc(b)) record(NAME, `C ${name}: without ${rb}: ${desc(b)}\n    with ${ra}: ${desc(a)}`);
    if (ra !== rb) ratingChanges.push(`${name} ${rb}→${ra}${order.indexOf(ra) > order.indexOf(rb) ? ' (HARDER)' : ''}`);
  }
  record(NAME, `\nSUMMARY over ${puzzles.length} puzzles, ${states} states`);
  record(NAME, `A. vs gist (${compared} states on boards ≤100 tiles): fast-only areas ${fastOnly}, gist-only areas ${refOnly}`);
  record(NAME, `B. balance moves: mincut only ${onlyMincut}, both ${both}, other sources only ${onlyOthers}`);
  record(NAME, `C. ratings changed: ${ratingChanges.length}${ratingChanges.length ? ' — ' + ratingChanges.join('; ') : ''}`);
  record(NAME, `   hint journey time: with mincut ${Math.round(tWith)} ms, without ${Math.round(tWithout)} ms`);
}, 3_600_000);
