import { band } from './build';
import { hits } from './magic';
import { decodePuzzle, encodePuzzle } from './codec';
import { type FillResult, type GoalFailure, type SimplifyGoal } from './generator';
import type { LogicOptions, RuleId } from './logic';
import type { BuildRequest, GeneratorMessage, GeneratorRequest, Near } from './generator.worker';
import type { Puzzle } from './model';

export interface GeneratorRun {
  /** Fails when cancelled or when the generator goes wrong (builds come through onProgress). */
  result: Promise<never>;
  cancel(): void;
}

/** Workers building seeds at once: a core left for the page, at most 8. */
function poolSize(): number {
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
  return Math.max(1, Math.min(8, cores - 1));
}

/** A build that hits the aim, with its score when Magic makes the most of a criterion. */
export interface Best extends Near {
  score?: number;
}

/**
 * Build seeds from `opts.seed` on, several at once on background workers, until cancelled: the
 * editor takes a build when the person picks one. `onProgress`, after each seed: the seeds
 * tried, the build nearest the aim while none hits it, and the best that does (the highest
 * score with `opts.maximize`; then the fewest obstacles; then the lowest seed). `result` only
 * ever fails: cancelled, or the generator went wrong.
 */
export function generateInBackground(opts: BuildRequest, onProgress?: (tried: number, near?: Near, best?: Best) => void): GeneratorRun {
  let fail!: (e: Error) => void;
  const result = new Promise<never>((_, reject) => (fail = reject));
  const workers: Worker[] = [];
  const stop = () => workers.forEach((w) => w.terminate());
  const [lo, hi] = opts.range ?? band(opts.target);
  const off = (points: number) => (points < lo ? lo - points : Math.max(0, points - hi));
  let next = opts.seed;
  let tried = 0;
  // The nearest and the best, with their walls and black tiles.
  let near: { b: Near; obstacles: number } | undefined;
  let best: { b: Best; obstacles: number } | undefined;
  const obstacles = (code: string) => {
    const p = decodePuzzle(code);
    return p.walls.size + p.blocked.size;
  };
  const send = (w: Worker) => w.postMessage({ ...opts, seed: next++ } satisfies GeneratorRequest);
  for (let i = 0; i < poolSize(); i++) {
    const w = new Worker(new URL('./generator.worker.ts', import.meta.url), { type: 'module' });
    workers.push(w);
    w.onmessage = (ev: MessageEvent<GeneratorMessage>) => {
      const m = ev.data;
      if (m.type !== 'built') {
        stop();
        fail(new Error(m.type === 'error' ? m.message : 'Unexpected reply.'));
        return;
      }
      tried++;
      if (!('none' in m)) {
        const b = { code: m.code, difficulty: m.difficulty, points: m.points, seed: m.seed };
        const n = obstacles(m.code);
        if (hits(opts, m)) {
          const by = best && ((best.b.score ?? 0) - (m.score ?? 0) || n - best.obstacles || m.seed - best.b.seed);
          if (!best || by! < 0) best = { b: { ...b, score: m.score }, obstacles: n };
        } else {
          const by = near && (off(m.points) - off(near.b.points) || n - near.obstacles || m.seed - near.b.seed);
          if (!near || by! < 0) near = { b, obstacles: n };
        }
      }
      onProgress?.(tried, near?.b, best?.b);
      send(w);
    };
    w.onerror = (ev) => {
      stop();
      fail(new Error(ev.message || 'The generator failed.'));
    };
    send(w);
  }
  return {
    result,
    cancel() {
      stop();
      fail(new DOMException('Cancelled', 'AbortError'));
    },
  };
}

/** One request to a fresh worker, its single reply turned into a result by `read` (null: unexpected). */
function askWorker<T>(req: GeneratorRequest, read: (m: GeneratorMessage) => T | undefined, failed: string): { result: Promise<T>; cancel(): void } {
  const worker = new Worker(new URL('./generator.worker.ts', import.meta.url), { type: 'module' });
  let settle!: { resolve: (r: T) => void; reject: (e: Error) => void };
  const result = new Promise<T>((resolve, reject) => (settle = { resolve, reject }));
  worker.onmessage = (ev: MessageEvent<GeneratorMessage>) => {
    const m = ev.data;
    worker.terminate();
    const r = read(m);
    if (r !== undefined) settle.resolve(r);
    else settle.reject(new Error(m.type === 'error' ? m.message : 'Unexpected reply.'));
  };
  worker.onerror = (ev) => {
    worker.terminate();
    settle.reject(new Error(ev.message || failed));
  };
  worker.postMessage(req);
  return {
    result,
    cancel() {
      worker.terminate();
      settle.reject(new DOMException('Cancelled', 'AbortError'));
    },
  };
}

/** What could go: walls and black tiles one at a time, and pairs of black tiles together. */
export type Removable = { walls: Set<number>; blocked: Set<number>; pairs: [number, number][] };

/**
 * The walls and black tiles a puzzle could lose one at a time and still meet the Simplify goal,
 * found in a background worker; or why the puzzle doesn't meet it to begin with. `rules`: for
 * 'easy', the rules that must solve it (the easy rules by default).
 */
export function removableInBackground(p: Puzzle, goal: SimplifyGoal, opts: LogicOptions, rules?: RuleId[]): { result: Promise<Removable | GoalFailure>; cancel(): void } {
  return askWorker<Removable | GoalFailure>(
    { removable: encodePuzzle(p), goal, opts, rules },
    (m) => (m.type !== 'removable' ? undefined : 'failure' in m ? m.failure : { walls: new Set(m.walls), blocked: new Set(m.blocked), pairs: m.pairs }),
    'Checking the obstacles failed.',
  );
}

/**
 * The puzzle with a wall on every border no solution through the drawn lines crosses (or why
 * there's no such solution), in a background worker.
 */
export function fillInBackground(p: Puzzle, drawn: Iterable<number>): { result: Promise<FillResult | 'none' | 'aborted'>; cancel(): void } {
  return askWorker<FillResult | 'none' | 'aborted'>(
    { fill: encodePuzzle(p), drawn: [...drawn] },
    (m) => (m.type !== 'filled' ? undefined : 'failure' in m ? m.failure : { puzzle: decodePuzzle(m.code), status: m.status, unchecked: m.unchecked }),
    'Filling failed.',
  );
}

/** The puzzle with every obstacle the Simplify goal doesn't need taken away, in a background worker. */
export function simplifyInBackground(p: Puzzle, goal: SimplifyGoal, opts: LogicOptions): { result: Promise<Puzzle | GoalFailure>; cancel(): void } {
  return askWorker<Puzzle | GoalFailure>(
    { simplify: encodePuzzle(p), goal, seed: Math.floor(Math.random() * 2 ** 31), opts },
    (m) => (m.type !== 'simplified' ? undefined : 'failure' in m ? m.failure : decodePuzzle(m.code)),
    'Simplifying failed.',
  );
}

/**
 * Why no build can keep the walls, black tiles and ends of `p`: no ends on the frame (its own,
 * where it has them) give a path through every open tile (with the black tiles a build adds to
 * even the colours). Null: some do.
 */
export function checkBoardInBackground(p: Puzzle): { result: Promise<string | null>; cancel(): void } {
  return askWorker<string | null>(
    { check: encodePuzzle({ ...p, oneShot: false }) },
    (m) => (m.type === 'checked' ? m.problem : undefined),
    'Checking the board failed.',
  );
}
