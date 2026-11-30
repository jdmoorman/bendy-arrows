import { difficultyOf, hintRun, type Difficulty } from './difficulty';
import type { Deduction, RuleId } from './logic';
import type { Puzzle } from './model';

/**
 * What Magic's builds aim for: a difficulty, or a range of points (`target` then only names
 * it, as the difficulty of the range's fewest).
 */
export interface Aim {
  target: Difficulty;
  range?: [number, number];
}

/**
 * Whether a build hits the aim: rates its difficulty, or with a range, has points within it
 * (and isn't a board the hints got stuck on, whose points don't count).
 */
export function hits(aim: Aim, b: { difficulty: Difficulty; points: number }): boolean {
  if (!aim.range) return b.difficulty === aim.target;
  const [lo, hi] = aim.range;
  return b.points >= lo && b.points <= hi && b.difficulty === difficultyOf({ points: b.points, stuck: false });
}

/**
 * What else Magic can make the most of among builds that hit the aim: the fewest obstacles, or
 * the most hints by one of the rules worth points (Checkerboard balance split by the lines a
 * step draws: one, or two or more).
 */
export type Criterion = 'sparse' | 'noSeal' | 'bottlenecks' | 'loopDodge' | 'balance1' | 'balance2' | 'trial';

export const CRITERIA: { id: Criterion; label: string; oneShotOnly?: boolean }[] = [
  { id: 'sparse', label: 'Fewest obstacles' },
  { id: 'noSeal', label: 'No sealed areas' },
  { id: 'bottlenecks', label: 'Bottlenecks' },
  { id: 'loopDodge', label: 'Dodge the loop' },
  { id: 'balance1', label: 'Checkerboard, 1 line' },
  { id: 'balance2', label: 'Checkerboard, 2 lines' },
  { id: 'trial', label: 'One-step trial', oneShotOnly: true },
];

/** Whether a hint's step counts for a rule criterion. */
function counts(c: Criterion, d: Deduction): boolean {
  if (c === 'balance1' || c === 'balance2') return d.rule === 'balance' && (d.segments.length >= 2) === (c === 'balance2');
  return d.rule === (c as RuleId);
}

/**
 * A puzzle's score for a criterion, higher better: minus its obstacles, or its hints by the
 * rule (taking them one after another from the empty board, as its points do).
 */
export function criterionScore(p: Puzzle, c: Criterion): number {
  if (c === 'sparse') return -(p.walls.size + p.blocked.size);
  let n = 0;
  hintRun(p, undefined, {}, (d) => {
    if (counts(c, d)) n++;
  });
  return n;
}

/** A score as the status shows it: the obstacles, or the hints by the rule. */
export function scoreText(c: Criterion, score: number): string {
  if (c === 'sparse') return `${-score} obstacle${score === -1 ? '' : 's'}`;
  const label = CRITERIA.find((x) => x.id === c)!.label;
  return `${label} ×${score}`;
}
