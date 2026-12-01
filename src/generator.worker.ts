/// <reference lib="webworker" />
import { buildClassic, buildOneShot, fixedOf, type Place } from './build';
import { wasmBuilder, type WasmBuilder } from './builder-wasm';
import { boardProblem, criterionScore, hits, type Criterion } from './magic';
import { decodePuzzle, encodePuzzle } from './codec';
import { fillWalls, goalFailure, removableObstacles, simplifyPuzzle, type Difficulty, type GoalFailure, type SimplifyGoal } from './generator';
import type { LogicOptions, RuleId } from './logic';

export type GeneratorMessage =
  /** `score`: with `maximize`, for a build that hits the aim. */
  | { type: 'built'; seed: number; code: string; difficulty: Difficulty; points: number; score?: number }
  | { type: 'built'; seed: number; none: true }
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
/** The build nearest the target so far (when none has hit it), as generator-client.ts reports it. */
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
 * A puzzle built hint by hint (see build.ts) from one seed, or none if the seed makes none: a
 * one-shot or a classic, on an empty board or from `fixed` (a code), whose walls, black tiles and
 * ends stay. (generator-client.ts tries seeds on several workers at once.)
 */
export interface BuildRequest {
  build: 'oneshot' | 'classic';
  w: number;
  h: number;
  target: Difficulty;
  /** Points to aim within instead of the target's band (`target` then only names it). */
  range?: [number, number];
  place: Place;
  fixed?: string;
  /** Generated black tiles may go beside fixed obstacles. */
  blackNear?: boolean;
  /**
   * Make the most of this as the builds go (each step's placement), and score builds that hit
   * the aim by it, to keep the best (generator-client.ts).
   */
  maximize?: Criterion;
  seed: number;
}

/** The native builders, loaded on the first build; null if they can't be (build.ts's then). */
let native: Promise<WasmBuilder | null> | null = null;
const loadNative = () =>
  (native ??= wasmBuilder(fetch(new URL('./wasm/builder.wasm', import.meta.url))).catch((err: unknown) => {
    console.warn('Magic: the native builders failed to load; using the slower TS ones.', err);
    return null;
  }));

async function build(d: BuildRequest): Promise<GeneratorMessage> {
  const r = await buildOne(d);
  if (!r) return { type: 'built', seed: d.seed, none: true };
  const score = d.maximize && hits(d, r) ? criterionScore(decodePuzzle(r.code), d.maximize) : undefined;
  return { type: 'built', seed: d.seed, ...r, ...(score === undefined ? {} : { score }) };
}

async function buildOne(d: BuildRequest): Promise<{ code: string; difficulty: Difficulty; points: number } | null> {
  const wasm = d.blackNear ? null : await loadNative();
  if (wasm) return wasm({ ...d, prefer: d.maximize });
  // The editor checks `fixed` first ({ check }).
  const template = d.fixed ? decodePuzzle(d.fixed) : null;
  const o = { w: template?.w ?? d.w, h: template?.h ?? d.h, target: d.target, range: d.range, place: d.place, fixed: template ? fixedOf(template, d.blackNear) : undefined, ends: template?.endpoints, prefer: d.maximize };
  const r = (d.build === 'oneshot' ? buildOneShot : buildClassic)(o, d.seed);
  return r && { code: encodePuzzle(r.puzzle), difficulty: r.difficulty, points: r.points };
}

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = async (ev: MessageEvent<GeneratorRequest>) => {
  try {
    const d = ev.data;
    if ('check' in d) {
      ctx.postMessage({ type: 'checked', problem: boardProblem(decodePuzzle(d.check)) } satisfies GeneratorMessage);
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
    ctx.postMessage(await build(d));
  } catch (err) {
    ctx.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) } satisfies GeneratorMessage);
  }
};
