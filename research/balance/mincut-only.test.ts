import { test } from 'vitest';
import { writeFileSync } from 'node:fs';
import { decodePuzzle } from '../../src/codec';
import { difficultyOf } from '../../src/difficulty';
import { ALL_PACKS } from '../../src/levels';
import { hintJourney, strokeJourney, type LogicOptions } from '../../src/logic';
import { isOneShot } from '../../src/model';
import { SAMPLES } from '../../tests/samples';
import { outPath, record } from '../out';

// Checkerboard balance from the min-cut cascade alone (one, two, then three ways out) against
// every kind of area (run at the commit before the other kinds went): which hint journeys and ratings change, which puzzles get stuck, and the cost.
const NAME = 'balance/mincut-only.txt';
const ONLY: LogicOptions = { areaSources: ['mincut', 'mincut2', 'mincut3'] };
const OLD: LogicOptions = { areaSources: ['mincut', 'mincut2', 'cuts', 'cuts3', 'rects', 'rooms', 'chains'] };

test('min-cut cascade only', () => {
  writeFileSync(outPath(NAME), '');
  const puzzles = [
    ...SAMPLES.map((s) => ({ name: s.name, code: s.code })),
    ...ALL_PACKS.flatMap((pk) => pk.levels.map((code, i) => ({ name: `${pk.name} ${i + 1}`, code }))),
  ];
  const order = ['easy', 'medium', 'hard', 'veryhard'];
  let tOld = 0, tOnly = 0, changed = 0, stuck = 0, unstuck = 0, harder = 0, easier = 0;
  for (const { name, code } of puzzles) {
    const p = decodePuzzle(code);
    const journey = (opts: LogicOptions) => (isOneShot(p) ? strokeJourney(p, opts) : hintJourney(p, opts));
    let t = performance.now();
    const a = journey(OLD);
    tOld += performance.now() - t;
    t = performance.now();
    const b = journey(ONLY);
    tOnly += performance.now() - t;
    const rate = (j: typeof a) => difficultyOf({ hints: j.steps.length, stuck: j.outcome === 'stuck', maxArea: Math.max(0, ...j.steps.map((s) => s.area ?? 0)) });
    const desc = (j: typeof a) => `${j.steps.length} hints${j.outcome === 'stuck' ? ' (STUCK)' : ''} [${j.steps.map((s) => s.rule + (s.area ? s.area : '')).join(' ')}]`;
    const ra = rate(a), rb = rate(b);
    if (desc(a) !== desc(b)) changed++;
    if (b.outcome === 'stuck' && a.outcome !== 'stuck') stuck++;
    if (a.outcome === 'stuck' && b.outcome !== 'stuck') unstuck++;
    if (order.indexOf(rb) > order.indexOf(ra)) harder++;
    if (order.indexOf(rb) < order.indexOf(ra)) easier++;
    if (desc(a) !== desc(b) || ra !== rb) record(NAME, `${name} (${code}): ${ra}${ra !== rb ? ` → ${rb}` : ''}\n    all kinds: ${desc(a)}\n    min-cut:   ${desc(b)}`);
  }
  record(NAME, `\nSUMMARY over ${puzzles.length} puzzles: journeys changed ${changed}; newly stuck ${stuck}, no longer stuck ${unstuck}; rated harder ${harder}, easier ${easier}`);
  record(NAME, `hint journey time: all kinds ${Math.round(tOld)} ms, min-cut only ${Math.round(tOnly)} ms`);
}, 3_600_000);
