/// <reference lib="webworker" />
import { band, buildClassic, buildOneShot, fixedOf, templateProblem, type BuildResult, type Place } from './build';
import { decodePuzzle, encodePuzzle } from './codec';
import { fillWalls, goalFailure, removableObstacles, simplifyPuzzle, type Difficulty, type GoalFailure, type SimplifyGoal } from './generator';
import type { LogicOptions, RuleId } from './logic';

export type GeneratorMessage =
  | { type: 'progress'; attempt: number; near?: Near }
  | { type: 'done'; code: string; difficulty: Difficulty; attempts: number; seed?: number }
  | { type: 'removable'; walls: number[]; blocked: number[]; pairs: [number, number][] }
  | { type: 'removable'; failure: GoalFailure }
  | { type: 'simplified'; code: string }
  | { type: 'simplified'; failure: GoalFailure }
  | { type: 'filled'; code: string; status: 'unique' | 'multiple'; unchecked: number }
  | { type: 'filled'; failure: 'none' | 'aborted' }
  | { type: 'checked'; problem: string | null }
  | { type: 'error'; message: string };

/**
 * Build a puzzle; find the obstacles a puzzle (its code) could lose one at a time and still
 * meet a Simplify goal; take away every obstacle the goal doesn't need; or wall off every
 * border the unique solution doesn't cross.
 */
/** The build nearest the target so far (when none has hit it). */
export interface Near {
  code: string;
  difficulty: Difficulty;
  points: number;
  seed: number;
}

export type GeneratorRequest =
  | { removable: string; goal: SimplifyGoal; opts: LogicOptions; rules?: RuleId[] }
  | { simplify: string; goal: SimplifyGoal; seed: number; opts: LogicOptions; rules?: RuleId[] }
  | { fill: string; drawn: number[] }
  /** Why no build can keep this board's walls and black tiles (no ends give a path), or null. */
  | { check: string }
  | BuildRequest;

/**
 * A puzzle built hint by hint (see build.ts), from `seed` on until a seed gives one of the
 * target difficulty (or the worker is stopped): a one-shot or a classic, on an empty board or from `fixed` (a code), whose walls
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
}

function build(d: BuildRequest): GeneratorMessage {
  // The editor checks `fixed` first ({ check }).
  const template = d.fixed ? decodePuzzle(d.fixed) : null;
  const o = { w: template?.w ?? d.w, h: template?.h ?? d.h, target: d.target, place: d.place, fixed: template ? fixedOf(template, d.blackNear) : undefined, ends: template?.endpoints };
  const make = d.build === 'oneshot' ? buildOneShot : buildClassic;
  // Seeds until one rates the target (a build can end outside its band); the nearest so far
  // goes with each progress report, for the editor to take instead.
  const [lo, hi] = band(d.target);
  const off = (points: number) => (points < lo ? lo - points : Math.max(0, points - hi));
  let near: { r: BuildResult; seed: number } | null = null;
  for (let i = 0; ; i++) {
    if (i > 0) {
      const n = near && { code: encodePuzzle(near.r.puzzle), difficulty: near.r.difficulty, points: near.r.points, seed: near.seed };
      ctx.postMessage({ type: 'progress', attempt: i + 1, ...(n ? { near: n } : {}) } satisfies GeneratorMessage);
    }
    const r = make(o, d.seed + i);
    if (!r) continue;
    if (r.difficulty === d.target) return { type: 'done', code: encodePuzzle(r.puzzle), difficulty: r.difficulty, attempts: i + 1, seed: d.seed + i };
    if (!near || off(r.points) < off(near.r.points)) near = { r, seed: d.seed + i };
  }
}

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (ev: MessageEvent<GeneratorRequest>) => {
  try {
    const d = ev.data;
    if ('check' in d) {
      ctx.postMessage({ type: 'checked', problem: templateProblem(decodePuzzle(d.check)) } satisfies GeneratorMessage);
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
    ctx.postMessage(build(d));
  } catch (err) {
    ctx.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) } satisfies GeneratorMessage);
  }
};
