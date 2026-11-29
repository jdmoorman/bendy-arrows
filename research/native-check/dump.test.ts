import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { test } from 'vitest';
import { decodePuzzle } from '../../src/codec';
import { difficultyOf, difficultyPoints } from '../../src/difficulty';
import { ALL_PACKS } from '../../src/levels';
import { hintJourney, searchMetrics, strokeJourney } from '../../src/logic';
import { isOneShot } from '../../src/model';
import { solve } from '../../src/solver';
import { SAMPLES } from '../../tests/samples';

/**
 * The TS side of the native cross-check: for every sample and pack level, the line `ba rate`
 * prints for it. Compare with `node research/native-check/compare.mjs`.
 */
const OUT = 'research/out/native-check';
const num = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(6).replace(/0+$/, ''));

export function codes(): string[] {
  return [...new Set([...SAMPLES.map((s) => s.code), ...ALL_PACKS.flatMap((p) => p.levels)])];
}

test('native-check dump', () => {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}/codes.txt`, codes().join('\n') + '\n');
  const file = `${OUT}/ts.jsonl`;
  writeFileSync(file, '');
  for (const code of codes()) {
    const p = decodePuzzle(code);
    const r = solve(p);
    const dp = difficultyPoints(p);
    const j = isOneShot(p) ? strokeJourney(p) : hintJourney(p);
    const steps = j.steps.map((s) => JSON.stringify(s.area === undefined ? s.rule : `${s.rule}:${s.area}`)).join(',');
    const m = searchMetrics(p);
    appendFileSync(
      file,
      `{"code":${JSON.stringify(code)},"status":"${r.status}","points":${dp.points},"stuck":${dp.stuck},"lines":${dp.lines},"difficulty":"${difficultyOf(dp)}","journey":{"solved":${j.outcome === 'solved'},"steps":[${steps}]},"metrics":{"tightest":${num(m.tightest)},"effort":${num(m.effort)},"hardRounds":${m.hardRounds},"stuck":${m.stuck}}}\n`,
    );
  }
});
