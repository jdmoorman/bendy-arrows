import { test } from 'vitest';
import { writeFileSync } from 'node:fs';
import { codeDifficulty, decodePuzzle } from '../../src/codec';
import { ALL_PACKS } from '../../src/levels';
import { HINT_ORDER, STROKE_HINT_ORDER, applyStep, findHint, findStrokeHint, strokeFrom, type Deduction, type LogicState, type RuleId } from '../../src/logic';
import { edgeCount, isOneShot, type Puzzle } from '../../src/model';
import { outPath, record } from '../out';

// Points ratings: each hint of the journey scores by its rule; thresholds that best match the current ratings.
const NAME = 'metrics/points.txt';

/** Easy rules (up to No early finish) 0; No sealed areas, Bottlenecks 1; balance about 4–6 tiles drawing one line 2, else 4; trial 4. */
function points(d: Deduction): number {
  if (d.rule === 'noSeal' || d.rule === 'bottlenecks') return 1;
  if (d.rule === 'trial') return 4;
  if (d.rule === 'balance') return (d.cells?.length ?? 0) <= 7 && d.segments.length <= 1 ? 2 : 4;
  return 0;
}

/** Every move as the Hint button gives it, one at a time from the empty board. */
function journey(p: Puzzle): { hints: Deduction[]; stuck: boolean } {
  const one = isOneShot(p);
  // The cheap rules first: the hint is the same, as hints take the simplest rule there is.
  const cheap = (one ? STROKE_HINT_ORDER : HINT_ORDER).filter((r) => r !== 'balance' && r !== 'trial');
  const hints: Deduction[] = [];
  let st: LogicState = { segments: new Set(), xs: new Set() };
  for (let i = 0; i <= 4 * edgeCount(p); i++) {
    let h;
    if (one) {
      const { tiles, lines } = strokeFrom(p, st.segments);
      const at = (rules: RuleId[]) => findStrokeHint(p, lines, tiles[tiles.length - 1], {}, rules, st.xs);
      h = at(cheap);
      if (h.kind === 'none') h = at(STROKE_HINT_ORDER);
      if (h.kind === 'deduction') st = { segments: new Set([...lines, ...h.deduction.segments]), xs: new Set([...st.xs, ...h.deduction.xs]) };
    } else {
      h = findHint(p, st, cheap, {});
      if (h.kind === 'none') h = findHint(p, st, HINT_ORDER, {});
      if (h.kind === 'deduction') st = applyStep(st, { segments: h.deduction.segments, xs: h.deduction.xs, byRule: {}, solved: false });
    }
    if (h.kind === 'solved') return { hints, stuck: false };
    if (h.kind !== 'deduction') return { hints, stuck: true };
    hints.push(h.deduction);
  }
  return { hints, stuck: true };
}

test('points ratings', () => {
  writeFileSync(outPath(NAME), '');
  const rows: { name: string; code: string; level: number; pts: number; stuck: boolean }[] = [];
  for (const pk of ALL_PACKS)
    pk.levels.forEach((code, i) => {
      const p = decodePuzzle(code);
      const { hints, stuck } = journey(p);
      const pts = hints.reduce((s, d) => s + points(d), 0);
      const level = codeDifficulty(code) ?? 0;
      const tally = hints.filter((d) => points(d)).map((d) => `${d.rule}${d.rule === 'balance' ? `(${d.cells?.length},${d.segments.length}L)` : ''}=${points(d)}`).join(' ');
      rows.push({ name: `${pk.name} ${i + 1}`, code, level, pts, stuck });
      record(NAME, `${pk.name} ${i + 1}\t${code}\tlevel ${level}\t${pts} pts${stuck ? ' STUCK' : ''}\t${tally}`);
    });
  // Thresholds a < b < c: easy below a, medium below b, hard below c, very hard from c (stuck always very hard).
  const rated = (pts: number, stuck: boolean, [a, b, c]: number[]) => (stuck ? 4 : pts < a ? 1 : pts < b ? 2 : pts < c ? 3 : 4);
  const max = Math.max(...rows.map((r) => r.pts)) + 2;
  let best: { t: number[]; miss: number; off: number } | null = null;
  for (let a = 1; a <= max; a++)
    for (let b = a + 1; b <= max; b++)
      for (let c = b + 1; c <= max; c++) {
        let miss = 0, off = 0;
        for (const r of rows) {
          const d = Math.abs(rated(r.pts, r.stuck, [a, b, c]) - r.level);
          if (d) miss++;
          off += d;
        }
        if (!best || miss < best.miss || (miss === best.miss && off < best.off)) best = { t: [a, b, c], miss, off };
      }
  record(NAME, `\nBEST thresholds: medium from ${best!.t[0]}, hard from ${best!.t[1]}, very hard from ${best!.t[2]} pts: ${best!.miss} of ${rows.length} levels change (total levels off ${best!.off})`);
  for (let lv = 1; lv <= 4; lv++) {
    const pts = rows.filter((r) => r.level === lv && !r.stuck).map((r) => r.pts).sort((x, y) => x - y);
    record(NAME, `level ${lv} (${pts.length}${lv === 4 ? ` + ${rows.filter((r) => r.stuck).length} stuck` : ''}): ${pts.join(' ')}`);
  }
  record(NAME, '\nCHANGES:');
  for (const r of rows) {
    const n = rated(r.pts, r.stuck, best!.t);
    if (n !== r.level) record(NAME, `${r.name}\t${r.code}\t${r.level} → ${n}\t${r.pts} pts`);
  }
});
