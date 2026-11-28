import { test } from 'vitest';
import { writeFileSync } from 'node:fs';
import { decodePuzzle } from '../../src/codec';
import { difficultyOf } from '../../src/difficulty';
import { ALL_PACKS } from '../../src/levels';
import { ALL_RULES, AREA_SOURCES, applyStep, deductions, hintJourney, logicStep, strokeJourney, type Deduction, type LogicOptions, type LogicState } from '../../src/logic';
import { isOneShot } from '../../src/model';
import { SAMPLES } from '../../tests/samples';
import { outPath, record } from '../out';

// The two-exit min-cut search for Checkerboard balance (area source 'mincut2'):
// which balance moves does it find that no other source does, and what does it cost?
const NAME = 'balance/mincut2.txt';
const WITHOUT: LogicOptions = { areaSources: AREA_SOURCES.filter((x) => x !== 'mincut2') };
const ONLY: LogicOptions = { areaSources: ['mincut2'] };
const marks = (d: Deduction) => JSON.stringify([[...d.segments].sort(), [...d.xs].sort()]);

test('two-exit min-cut areas', () => {
  writeFileSync(outPath(NAME), '');
  const puzzles = [
    ...SAMPLES.map((s) => ({ name: s.name, code: s.code })),
    ...ALL_PACKS.flatMap((pk) => pk.levels.map((code, i) => ({ name: `${pk.name} ${i + 1}`, code }))),
  ];
  let states = 0, only = 0, both = 0;
  let tOnly = 0, tWith = 0, tWithout = 0;
  const ratingChanges: string[] = [];
  const order = ['easy', 'medium', 'hard', 'veryhard'];
  for (const { name, code } of puzzles) {
    const p = decodePuzzle(code);
    let st: LogicState = { segments: new Set(), xs: new Set() };
    for (let i = 0; i < 300; i++) {
      states++;
      let t = performance.now();
      const mine = deductions(p, st, ['balance'], ONLY);
      tOnly += performance.now() - t;
      const others = new Set(deductions(p, st, ['balance'], WITHOUT).map(marks));
      for (const d of mine) {
        if (others.has(marks(d))) both++;
        else {
          only++;
          record(NAME, `only ${name} step ${i}: area ${d.cells!.length}, ${d.segments.length} lines, ${d.xs.length} Xs`);
        }
      }
      const step = logicStep(p, st, ALL_RULES);
      if (step.contradiction || step.solved || (!step.segments.length && !step.xs.length)) break;
      st = applyStep(st, step);
    }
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
    if (desc(a) !== desc(b)) record(NAME, `journey ${name}: without ${rb}: ${desc(b)}\n    with ${ra}: ${desc(a)}`);
    if (ra !== rb) ratingChanges.push(`${name} ${rb}→${ra}`);
  }
  record(NAME, `\nSUMMARY over ${puzzles.length} puzzles, ${states} states`);
  record(NAME, `balance moves found by mincut2: only it ${only}, also others ${both}; its search alone ${Math.round(tOnly)} ms`);
  record(NAME, `ratings changed: ${ratingChanges.length}${ratingChanges.length ? ' — ' + ratingChanges.join('; ') : ''}`);
  record(NAME, `hint journey time: with mincut2 ${Math.round(tWith)} ms, without ${Math.round(tWithout)} ms`);
}, 3_600_000);
