import { band } from './build';
import { difficultyOf } from './difficulty';
import { decodePuzzle, encodePuzzle } from './codec';
import { type Difficulty, type FillResult, type GoalFailure, type SimplifyGoal } from './generator';
import type { LogicOptions, RuleId } from './logic';
import type { BuildRequest, GeneratorMessage, GeneratorRequest, Near } from './generator.worker';
import type { Puzzle } from './model';

export interface GeneratorRun {
  /** The puzzle, its difficulty and points, and the seed that made it (a build may move on from the one asked for). */
  result: Promise<{ puzzle: Puzzle; difficulty: Difficulty; points: number; seed: number }>;
  cancel(): void;
}

/** Workers building seeds at once: a core left for the page, at most 8. */
function poolSize(): number {
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
  return Math.max(1, Math.min(8, cores - 1));
}

/**
 * Whether a build hits the target: rates its difficulty, or with a range, has points within it
 * (and isn't a board the hints got stuck on, whose points don't count).
 */
export function hits(opts: Pick<BuildRequest, 'target' | 'range'>, b: { difficulty: Difficulty; points: number }): boolean {
  if (!opts.range) return b.difficulty === opts.target;
  const [lo, hi] = opts.range;
  return b.points >= lo && b.points <= hi && b.difficulty === difficultyOf({ points: b.points, stuck: false });
}

/**
 * Build seeds from `opts.seed` on, several at once on background workers, until one hits the
 * target (see `hits`). The result is the lowest such seed, as if they were tried one by one, so
 * the same options and seed always give the same puzzle. `onProgress`: seeds tried so far, and
 * the build nearest the target among them (the lowest seed of the nearest).
 */
export function generateInBackground(opts: BuildRequest, onProgress?: (tried: number, near?: Near) => void): GeneratorRun {
  type Done = Awaited<GeneratorRun['result']>;
  let settle!: { resolve: (r: Done) => void; reject: (e: Error) => void };
  const result = new Promise<Done>((resolve, reject) => (settle = { resolve, reject }));
  const workers: Worker[] = [];
  const stop = () => workers.forEach((w) => w.terminate());
  const [lo, hi] = opts.range ?? band(opts.target);
  const off = (points: number) => (points < lo ? lo - points : Math.max(0, points - hi));
  let next = opts.seed;
  let tried = 0;
  let near: Near | undefined;
  // The nearest's walls and black tiles: of builds as near, the one with the fewest is taken.
  let nearObstacles = 0;
  const obstacles = (code: string) => {
    const p = decodePuzzle(code);
    return p.walls.size + p.blocked.size;
  };
  let hit: Near | null = null;
  const pending = new Set<number>();
  const send = (w: Worker) => {
    // Past a hit, no seed can beat it.
    if (hit) return;
    pending.add(next);
    w.postMessage({ ...opts, seed: next++ } satisfies GeneratorRequest);
  };
  for (let i = 0; i < poolSize(); i++) {
    const w = new Worker(new URL('./generator.worker.ts', import.meta.url), { type: 'module' });
    workers.push(w);
    w.onmessage = (ev: MessageEvent<GeneratorMessage>) => {
      const m = ev.data;
      if (m.type !== 'built') {
        stop();
        settle.reject(new Error(m.type === 'error' ? m.message : 'Unexpected reply.'));
        return;
      }
      pending.delete(m.seed);
      tried++;
      if (!('none' in m)) {
        if (hits(opts, m)) {
          if (!hit || m.seed < hit.seed) hit = { code: m.code, difficulty: m.difficulty, points: m.points, seed: m.seed };
        } else {
          const n = obstacles(m.code);
          const by = near && (off(m.points) - off(near.points) || n - nearObstacles || m.seed - near.seed);
          if (!near || by! < 0) {
            near = { code: m.code, difficulty: m.difficulty, points: m.points, seed: m.seed };
            nearObstacles = n;
          }
        }
      }
      if (hit) {
        // Done once no lower seed is still being built.
        const h = hit;
        if ([...pending].every((s) => s > h.seed)) {
          stop();
          settle.resolve({ puzzle: decodePuzzle(h.code), difficulty: h.difficulty, points: h.points, seed: h.seed });
        }
        return;
      }
      onProgress?.(tried, near);
      send(w);
    };
    w.onerror = (ev) => {
      stop();
      settle.reject(new Error(ev.message || 'The generator failed.'));
    };
    send(w);
  }
  return {
    result,
    cancel() {
      stop();
      settle.reject(new DOMException('Cancelled', 'AbortError'));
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
