/// <reference lib="webworker" />
import { buildClassic, buildOneShot, fixedOf, templateProblem, type Place } from './build';
import { decodePuzzle, encodePuzzle } from './codec';
import { fillWalls, generate, goalFailure, removableObstacles, simplifyPuzzle, type Difficulty, type GenOptions, type GoalFailure, type SimplifyGoal } from './generator';
import type { LogicOptions, RuleId } from './logic';

export type GeneratorMessage =
  | { type: 'progress'; attempt: number }
  | { type: 'done'; code: string; difficulty: Difficulty; attempts: number; seed?: number }
  | { type: 'removable'; walls: number[]; blocked: number[]; pairs: [number, number][] }
  | { type: 'removable'; failure: GoalFailure }
  | { type: 'simplified'; code: string }
  | { type: 'simplified'; failure: GoalFailure }
  | { type: 'filled'; code: string; status: 'unique' | 'multiple'; unchecked: number }
  | { type: 'filled'; failure: 'none' | 'aborted' }
  | { type: 'error'; message: string };

/**
 * Generate a puzzle; find the obstacles a puzzle (its code) could lose one at a time and still
 * meet a Simplify goal; take away every obstacle the goal doesn't need; or wall off every
 * border the unique solution doesn't cross.
 */
export type GeneratorRequest =
  | GenOptions
  | { removable: string; goal: SimplifyGoal; opts: LogicOptions; rules?: RuleId[] }
  | { simplify: string; goal: SimplifyGoal; seed: number; opts: LogicOptions; rules?: RuleId[] }
  | { fill: string; drawn: number[] }
  | BuildRequest;

/**
 * A puzzle built hint by hint (see build.ts), from `seed` on until a seed gives one (at most
 * `tries`): a one-shot or a classic, on an empty board or from `fixed` (a code), whose walls
 * and black tiles stay.
 */
export interface BuildRequest {
  build: 'oneshot' | 'classic';
  w: number;
  h: number;
  target: Difficulty;
  place: Place;
  fixed?: string;
  /** Generated black tiles may go beside fixed obstacles. */
  blackNear?: boolean;
  seed: number;
  tries: number;
}

function build(d: BuildRequest): GeneratorMessage {
  const template = d.fixed ? decodePuzzle(d.fixed) : null;
  if (template) {
    const problem = templateProblem(template, d.blackNear);
    if (problem) return { type: 'error', message: problem };
  }
  const o = { w: template?.w ?? d.w, h: template?.h ?? d.h, target: d.target, place: d.place, fixed: template ? fixedOf(template, d.blackNear) : undefined };
  const make = d.build === 'oneshot' ? buildOneShot : buildClassic;
  for (let i = 0; i < d.tries; i++) {
    if (i > 0) ctx.postMessage({ type: 'progress', attempt: i + 1 } satisfies GeneratorMessage);
    const r = make(o, d.seed + i);
    if (r) return { type: 'done', code: encodePuzzle(r.puzzle), difficulty: r.difficulty, attempts: i + 1, seed: d.seed + i };
  }
  return { type: 'error', message: `No puzzle in ${d.tries} tries. Try other options or a smaller board.` };
}

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (ev: MessageEvent<GeneratorRequest>) => {
  try {
    const d = ev.data;
    if ('build' in d) {
      ctx.postMessage(build(d));
      return;
    }
    if ('fill' in d) {
      const q = fillWalls(decodePuzzle(d.fill), d.drawn);
      ctx.postMessage((typeof q === 'string' ? { type: 'filled', failure: q } : { type: 'filled', code: encodePuzzle(q.puzzle), status: q.status, unchecked: q.unchecked }) satisfies GeneratorMessage);
      return;
    }
    if ('removable' in d || 'simplify' in d) {
      const p = decodePuzzle('removable' in d ? d.removable : d.simplify);
      const failure = goalFailure(p, d.goal, d.opts, d.rules);
      if ('removable' in d) {
        const r = failure ? null : removableObstacles(p, d.goal, d.opts, d.rules);
        ctx.postMessage((r ? { type: 'removable', ...r } : { type: 'removable', failure: failure ?? 'not unique' }) satisfies GeneratorMessage);
      } else {
        const q = failure ? null : simplifyPuzzle(p, d.seed, d.goal, d.opts, d.rules);
        ctx.postMessage((q ? { type: 'simplified', code: encodePuzzle(q) } : { type: 'simplified', failure: failure ?? 'not unique' }) satisfies GeneratorMessage);
      }
      return;
    }
    const r = generate(d, (attempt) => ctx.postMessage({ type: 'progress', attempt } satisfies GeneratorMessage));
    ctx.postMessage({ type: 'done', code: encodePuzzle(r.puzzle), difficulty: r.difficulty, attempts: r.attempts } satisfies GeneratorMessage);
  } catch (err) {
    ctx.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) } satisfies GeneratorMessage);
  }
};
