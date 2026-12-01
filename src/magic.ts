import { templateProblem } from './build';
import { difficultyOf, hintRun, type Difficulty } from './difficulty';
import type { Deduction } from './logic';
import { cellRC, edgeCells, portCell, portSide, type Puzzle, type Side } from './model';
import { solve } from './solver';

/**
 * What Magic's builds aim for: a difficulty, a range of points, or with `any`, none (`target`
 * then only names it; with `any`, the builds make all they can of "Then maximize").
 */
export interface Aim {
  target: Difficulty;
  range?: [number, number];
  any?: boolean;
}

/**
 * Whether a build hits the aim: rates its difficulty, or with a range, has points within it
 * (and isn't a board the hints got stuck on, whose points don't count); any, with `any`.
 */
export function hits(aim: Aim, b: { difficulty: Difficulty; points: number }): boolean {
  if (aim.any) return true;
  if (!aim.range) return b.difficulty === aim.target;
  const [lo, hi] = aim.range;
  return b.points >= lo && b.points <= hi && b.difficulty === difficultyOf({ points: b.points, stuck: false });
}

/**
 * What else Magic can make the most of among builds that hit the aim: the fewest obstacles; the
 * most hints by one of the rules worth points (Checkerboard
 * split by the lines a step draws: one, or two or more), or the most such rules used; the
 * solution turning at the most or the fewest of its tiles.
 */
export type Criterion = 'sparse' | RuleCriterion | 'diverse' | 'bendy' | 'straight';
/** The rules worth points, Checkerboard split in two. */
type RuleCriterion = 'noSeal' | 'bottlenecks' | 'loopDodge' | 'balance1' | 'balance2' | 'trial';
const RULE_CRITERIA: RuleCriterion[] = ['noSeal', 'bottlenecks', 'loopDodge', 'balance1', 'balance2', 'trial'];

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const ruleShow = (label: string) => (n: number) => `${label} ×${n}`;

/** Each criterion: its choice in the picker, and a score (higher better) as the status shows it. */
export const CRITERIA: { id: Criterion; pick: string; show(score: number): string; oneShotOnly?: boolean }[] = [
  { id: 'sparse', pick: 'Sparsity (fewest obstacles)', show: (n) => plural(-n, 'obstacle') },
  { id: 'diverse', pick: 'Most different rules', show: (n) => plural(n, 'rule') },
  { id: 'bendy', pick: 'Bendiest solution', show: (n) => `turns at ${n}% of tiles` },
  { id: 'straight', pick: 'Straightest solution', show: (n) => `turns at ${-n}% of tiles` },
  { id: 'noSeal', pick: 'Uses of No sealed areas', show: ruleShow('No sealed areas') },
  { id: 'bottlenecks', pick: 'Uses of Bottlenecks', show: ruleShow('Bottlenecks') },
  { id: 'loopDodge', pick: 'Uses of Dodge the loop', show: ruleShow('Dodge the loop') },
  { id: 'balance1', pick: 'Uses of Checkerboard, 1 line', show: ruleShow('Checkerboard, 1 line') },
  { id: 'balance2', pick: 'Uses of Checkerboard, 2 lines', show: ruleShow('Checkerboard, 2 lines') },
  { id: 'trial', pick: 'Uses of One-step trial', show: ruleShow('One-step trial'), oneShotOnly: true },
];

/** The rule criterion a hint's step counts for, if any. */
function ruleOf(d: Deduction): RuleCriterion | null {
  if (d.rule === 'balance') return d.segments.length >= 2 ? 'balance2' : 'balance1';
  return RULE_CRITERIA.includes(d.rule as RuleCriterion) ? (d.rule as RuleCriterion) : null;
}

/** A puzzle's score for a criterion, higher better. */
export function criterionScore(p: Puzzle, c: Criterion): number {
  if (c === 'sparse') return -(p.walls.size + p.blocked.size);
  if (c === 'bendy' || c === 'straight') {
    const turns = turnShare(p);
    return c === 'bendy' ? turns : -turns;
  }
  // The hints one after another from the empty board, as its points take them.
  const used = new Map<RuleCriterion, number>();
  hintRun(p, undefined, {}, (d) => {
    const r = ruleOf(d);
    if (r) used.set(r, (used.get(r) ?? 0) + 1);
  });
  return c === 'diverse' ? used.size : (used.get(c) ?? 0);
}

/** A score as the status shows it. */
export function scoreText(c: Criterion, score: number): string {
  return CRITERIA.find((x) => x.id === c)!.show(score);
}

const STEP: Record<Side, [number, number]> = { top: [-1, 0], bottom: [1, 0], left: [0, -1], right: [0, 1] };

/**
 * The share of the solution's tiles where it turns, in percent (rounded): a tile turns when
 * its two ways out (an end's: its line and its port) aren't opposite. 0 if it has no solution.
 */
export function turnShare(p: Puzzle): number {
  const sol = solve(p, { maxSolutions: 1 }).solutions[0];
  if (!sol) return 0;
  const ways = new Map<number, [number, number][]>();
  const add = (cell: number, d: [number, number]) => ways.set(cell, [...(ways.get(cell) ?? []), d]);
  for (const e of sol) {
    const [a, b] = edgeCells(p, e);
    const [ra, ca] = cellRC(p, a);
    const [rb, cb] = cellRC(p, b);
    add(a, [rb - ra, cb - ca]);
    add(b, [ra - rb, ca - cb]);
  }
  for (const end of p.endpoints) add(portCell(p, end.port), STEP[portSide(p, end.port)[0]]);
  let turns = 0;
  for (const w of ways.values()) if (w.length === 2 && (w[0][0] !== -w[1][0] || w[0][1] !== -w[1][1])) turns++;
  return ways.size ? Math.round((100 * turns) / ways.size) : 0;
}

/**
 * Why Magic can't build on a board, or null: as templateProblem, or both its ends placed and
 * it already has a unique solution (nothing for a build to add).
 */
export function boardProblem(p: Puzzle): string | null {
  // A few seconds at most: past that, let the build try (it looks for itself).
  const problem = templateProblem(p, false, 3000);
  if (problem) return problem;
  if (p.endpoints.length === 2 && solve(p, { maxSolutions: 2 }).status === 'unique') return 'It already has a unique solution.';
  return null;
}
