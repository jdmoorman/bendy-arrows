import type { CodeDifficulty } from './codec';
import type { Rating } from './library-table';
import { HINT_ORDER, STROKE_HINT_ORDER, applyStep, findHint, findStrokeHint, strokeFrom, type Deduction, type Hint, type LogicOptions, type LogicState, type RuleId } from './logic';
import { edgeCount, isOneShot, type Puzzle } from './model';

/**
 * A level's difficulty, as players see it (four dots) and the generator aims for: points for
 * each move of a player taking one hint after another from the empty board (for a one-shot,
 * along its stroke), by the rule each hint uses (see hintPoints).
 *   easy      (1)  up to 1 point;
 *   medium    (2)  up to 11;
 *   hard      (3)  up to 39;
 *   veryhard  (4)  more, or the hints get stuck.
 */
export type Difficulty = 'easy' | 'medium' | 'hard' | 'veryhard';
export const DIFFICULTIES: Difficulty[] = ['easy', 'medium', 'hard', 'veryhard'];
export const DIFFICULTY_NAMES: Record<Difficulty, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard', veryhard: 'Very hard' };

/** What the hints took: their points, and whether they got stuck. */
export interface HintCount {
  points: number;
  stuck: boolean;
}

export function difficultyOf(h: HintCount): Difficulty {
  if (h.stuck || h.points > 39) return 'veryhard';
  if (h.points > 11) return 'hard';
  return h.points > 1 ? 'medium' : 'easy';
}

/** The difficulty as a number, 1 (easy) to 4 (very hard), as share codes carry it. */
export function difficultyLevel(h: HintCount): CodeDifficulty {
  return (DIFFICULTIES.indexOf(difficultyOf(h)) + 1) as CodeDifficulty;
}

/** What a rating says the hints took (none if the puzzle isn't unique). */
export function ratingHints(r: Rating): HintCount | null {
  return r.unique && typeof r.points === 'number' ? { points: r.points, stuck: !!r.stuck } : null;
}

/**
 * A hint's points: the rules up to No early finish 0; No sealed areas and Bottlenecks 1; Dodge the loop 2;
 * Checkerboard about an area of up to 7 tiles 2, a bigger area 4, and 2 more when it draws a
 * second line; the One-step trial 4.
 */
export function hintPoints(d: Deduction): number {
  if (d.rule === 'noSeal' || d.rule === 'bottlenecks') return 1;
  if (d.rule === 'loopDodge') return 2;
  if (d.rule === 'trial') return 4;
  if (d.rule === 'balance') return ((d.cells?.length ?? 0) <= 7 ? 2 : 4) + (d.segments.length >= 2 ? 2 : 0);
  return 0;
}

/**
 * The points of a puzzle: every move as the Hint button gives it, one at a time (with `rules`,
 * only those), and the lines drawn when the hints run out (all of them, unless stuck).
 */
export function difficultyPoints(p: Puzzle, rules?: RuleId[], opts: LogicOptions = {}): HintCount & { lines: number } {
  return hintRun(p, rules, opts).count;
}

/** `difficultyPoints`, with the lines and X marks the hints got to; `seen` is given each hint's step. */
export function hintRun(p: Puzzle, rules?: RuleId[], opts: LogicOptions = {}, seen?: (d: Deduction) => void): { count: HintCount & { lines: number }; state: LogicState } {
  const one = isOneShot(p);
  // The cheap rules first: the hint is the same, as a hint takes the simplest rule there is.
  const order = rules ?? (one ? STROKE_HINT_ORDER : HINT_ORDER);
  const cheap = order.filter((r) => r !== 'balance' && r !== 'trial');
  let st: LogicState = { segments: new Set(), xs: new Set() };
  let points = 0;
  const done = (stuck: boolean) => ({ count: { points, stuck, lines: st.segments.size }, state: st });
  for (let i = 0; i <= 4 * edgeCount(p); i++) {
    let h: Hint;
    if (one) {
      const { tiles, lines } = strokeFrom(p, st.segments);
      const at = (use: RuleId[]) => findStrokeHint(p, lines, tiles[tiles.length - 1], opts, use, st.xs);
      h = at(cheap);
      if (h.kind === 'none') h = at(order);
      if (h.kind === 'deduction') st = { segments: new Set([...lines, ...h.deduction.segments]), xs: new Set([...st.xs, ...h.deduction.xs]) };
    } else {
      h = findHint(p, st, cheap, opts);
      if (h.kind === 'none') h = findHint(p, st, order, opts);
      if (h.kind === 'deduction') st = applyStep(st, { segments: h.deduction.segments, xs: h.deduction.xs, byRule: {}, solved: false });
    }
    if (h.kind === 'solved') return done(false);
    if (h.kind !== 'deduction') return done(true);
    points += hintPoints(h.deduction);
    seen?.(h.deduction);
  }
  return done(true);
}
