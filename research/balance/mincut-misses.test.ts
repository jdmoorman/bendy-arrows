import { test } from 'vitest';
import { writeFileSync } from 'node:fs';
import { decodePuzzle } from '../../src/codec';
import { ALL_PACKS } from '../../src/levels';
import { ADVANCED_RULES, ALL_RULES, AREA_SOURCES, HINT_ORDER, STROKE_HINT_ORDER, applyStep, deductions, findHint, findStrokeHint, runLogic, runStroke, strokeFrom, type Deduction, type LogicOptions, type LogicState } from '../../src/logic';
import { cellCount, edgeCells, edgeCount, endpointCells, isOneShot, isUsableEdge, type Puzzle } from '../../src/model';
import { SAMPLES } from '../../tests/samples';
import { outPath, record } from '../out';

// Checkerboard balance hints (in hint journeys) whose move neither min-cut search finds.
const NAME = 'balance/mincut-misses.txt';
const MINCUT: LogicOptions = { areaSources: ['mincut', 'mincut2'] };
// (Hints in the same order as the hint journeys: each against the hint with only the min-cut areas.)
const OTHERS = AREA_SOURCES.filter((x) => x !== 'mincut' && x !== 'mincut2');
const key = (d: Deduction) => JSON.stringify([[...d.segments].sort(), [...d.xs].sort()]);

/** The area (S/W, E for a path end inside it, e outside, # blocked) and its borders out. */
function show(p: Puzzle, s: LogicState, d: Deduction): string {
  const rc = (c: number) => `(${Math.floor(c / p.w) + 1},${(c % p.w) + 1})`;
  const inA = new Set(d.cells);
  const ends = endpointCells(p);
  const lines: string[] = [];
  for (let r = 0; r < p.h; r++) {
    let g = '    ';
    for (let c = 0; c < p.w; c++) {
      const t = r * p.w + c;
      g += p.blocked.has(t) ? '#' : ends.includes(t) ? (inA.has(t) ? 'E' : 'e') : inA.has(t) ? ((r + c) % 2 ? 'S' : 'W') : '.';
    }
    lines.push(g);
  }
  const deg = new Int32Array(cellCount(p));
  for (const e of s.segments) for (const c of edgeCells(p, e)) deg[c]++;
  const full = (c: number) => deg[c] === (ends.includes(c) ? 1 : 2);
  const out: Record<string, string[]> = { S: [], W: [] };
  for (let e = 0; e < edgeCount(p); e++) {
    const [a, b] = edgeCells(p, e);
    if (inA.has(a) === inA.has(b) || !isUsableEdge(p, e) || s.xs.has(e)) continue;
    const t = inA.has(a) ? a : b;
    const st = s.segments.has(e) ? 'line' : full(a) || full(b) ? null : d.segments.includes(e) ? 'open→LINE' : d.xs.includes(e) ? 'open→X' : 'open';
    if (st) out[(Math.floor(t / p.w) + (t % p.w)) % 2 ? 'S' : 'W'].push(`${edgeCells(p, e).map(rc).join('-')} ${st}`);
  }
  lines.push(`    shaded ways out: ${out.S.join(', ') || 'none'}`);
  lines.push(`    white ways out:  ${out.W.join(', ') || 'none'}`);
  return lines.join('\n');
}

test('balance hints the min-cut searches miss', () => {
  writeFileSync(outPath(NAME), '');
  const puzzles = [
    ...SAMPLES.map((s) => ({ name: s.name, code: s.code })),
    ...ALL_PACKS.flatMap((pk) => pk.levels.map((code, i) => ({ name: `${pk.name} ${i + 1}`, code }))),
  ];
  let hints = 0, balanceHints = 0, sameMove = 0, otherMove = 0, neither = 0, pieces = 0;
  const bySource = new Map<string, number>();
  for (const { name, code } of puzzles) {
    const p = decodePuzzle(code);
    // Each hint as the journey gives it, against the same hint with only the min-cut areas.
    const one = isOneShot(p);
    const easy = ALL_RULES.filter((r) => !ADVANCED_RULES.includes(r));
    const hintAt = (st: LogicState, opts: LogicOptions): Deduction | null => {
      if (!one) {
        const h = findHint(p, st, HINT_ORDER, opts);
        return h.kind === 'deduction' ? h.deduction : null;
      }
      const { tiles, lines } = strokeFrom(p, st.segments);
      const h = findStrokeHint(p, lines, tiles[tiles.length - 1], opts, STROKE_HINT_ORDER, st.xs);
      return h.kind === 'deduction' ? h.deduction : null;
    };
    let st: LogicState = { segments: new Set(), xs: new Set() };
    for (let n = 1; n <= 2 * edgeCount(p); n++) {
      const run = one ? runStroke(p, easy, st, {}) : runLogic(p, easy, st, {});
      st = run.state;
      if (run.solved || run.contradiction) break;
      const d = hintAt(st, {});
      if (!d) break;
      hints++;
      if (d.rule === 'balance') {
        balanceHints++;
        // A one-shot's hint may come after rounds of X marks (see findStrokeHint): replay those,
        // and look for the move on each state along the way.
        const OTHER_OPTS: LogicOptions = { areaSources: OTHERS };
        let at = st;
        let mcAt: LogicState | null = null;
        let otherAt: LogicState | null = null;
        for (let r = 0; r < (one ? 20 : 1); r++) {
          const mcs = deductions(p, at, ['balance'], MINCUT);
          if (!mcAt && mcs.some((x) => key(x) === key(d))) mcAt = at;
          // Or every mark of the move, among the min-cut moves together.
          const mcLines = new Set(mcs.flatMap((x) => x.segments));
          const mcXs = new Set(mcs.flatMap((x) => x.xs));
          if (!mcAt && d.segments.every((e) => mcLines.has(e)) && d.xs.every((e) => mcXs.has(e))) {
            mcAt = at;
            pieces++;
          }
          if (!otherAt && deductions(p, at, ['balance'], OTHER_OPTS).some((x) => key(x) === key(d))) otherAt = at;
          if (mcAt && otherAt) break;
          const xs = deductions(p, at, STROKE_HINT_ORDER).flatMap((x) => x.xs).filter((e) => !at.xs.has(e));
          if (!xs.length) break;
          at = { segments: at.segments, xs: new Set([...at.xs, ...xs]) };
        }
        if (mcAt) sameMove++;
        else if (!otherAt) neither++;
        else {
          const m = hintAt(st, MINCUT);
          otherMove++;
          const srcs = OTHERS.filter((s) => deductions(p, otherAt!, ['balance'], { areaSources: [s] }).some((x) => key(x) === key(d)));
          for (const s of srcs) bySource.set(s, (bySource.get(s) ?? 0) + 1);
          record(NAME, `${name} (${code}) hint ${n}${one ? ' (one-shot)' : ''}: area ${d.cells?.length}, found by ${srcs.join(', ')}; min-cut alone hints ${m ? `${m.rule}${m.cells ? ' area ' + m.cells.length : ''}` : 'nothing'}`);
          record(NAME, show(p, otherAt, d));
        }
      }
      if (one) {
        const { lines } = strokeFrom(p, st.segments);
        st = { segments: new Set([...lines, ...d.segments]), xs: new Set([...st.xs, ...d.xs]) };
      } else st = applyStep(st, { segments: d.segments, xs: d.xs, byRule: {}, solved: false });
    }
  }
  record(NAME, `\nSUMMARY over ${puzzles.length} puzzles: ${hints} hints, ${balanceHints} Checkerboard balance`);
  record(NAME, `min-cut finds the hint's move: ${sameMove} (${pieces} of them only as several smaller moves); only the other kinds do: ${otherMove}; neither on the states tried (one-shot rounds): ${neither}`);
  record(NAME, `misses by source: ${[...bySource].map(([s, k]) => `${s} ${k}`).join(', ')}`);
}, 3_600_000);
