import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodePuzzle } from '../src/codec';
import { generateInBackground, type Best } from '../src/generator-client';
import { hits } from '../src/magic';
import type { BuildRequest, GeneratorMessage, Near } from '../src/generator.worker';
import { createPuzzle } from '../src/model';

/**
 * A stand-in worker: each seed's build is `outcome(seed)` ('none', or a difficulty and its
 * points), replied after `delay(seed)` ms, so seeds can finish out of order.
 */
type Outcome = 'none' | ['easy' | 'medium' | 'hard' | 'veryhard', number];
function fakeWorkers(outcome: (seed: number) => Outcome, delay: (seed: number) => number, obstacles: (seed: number) => number = () => 0, score?: (seed: number) => number) {
  const started: number[] = [];
  class FakeWorker {
    onmessage: ((ev: { data: GeneratorMessage }) => void) | null = null;
    onerror: ((ev: { message: string }) => void) | null = null;
    private dead = false;
    postMessage(d: BuildRequest) {
      started.push(d.seed);
      setTimeout(() => {
        if (this.dead) return;
        const o = outcome(d.seed);
        const p = createPuzzle(2, 2);
        p.blocked.add(d.seed % 4);
        for (let i = 0; i < obstacles(d.seed); i++) p.walls.add(i);
        this.onmessage?.({
          data: o === 'none' ? { type: 'built', seed: d.seed, none: true } : { type: 'built', seed: d.seed, code: encodePuzzle(p), difficulty: o[0], points: o[1], score: score?.(d.seed) },
        });
      }, delay(d.seed));
    }
    terminate() {
      this.dead = true;
    }
  }
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('navigator', { hardwareConcurrency: 5 });
  return started;
}

const request: BuildRequest = { build: 'classic', w: 2, h: 2, target: 'hard', place: 'both', seed: 10 };

/** Run until `done` holds of the progress (or 2 s pass), then cancel; the last progress. */
async function runUntil(opts: BuildRequest, done: (tried: number, near?: Near, best?: Best) => boolean) {
  let last: { tried: number; near?: Near; best?: Best } = { tried: 0 };
  const run = generateInBackground(opts, (tried, near, best) => (last = { tried, near, best }));
  const failed = run.result.catch((e: Error) => e);
  for (let t = 0; t < 200 && !done(last.tried, last.near, last.best); t++) await new Promise((r) => setTimeout(r, 10));
  run.cancel();
  expect(((await failed) as Error).name).toBe('AbortError');
  return last;
}

describe('generateInBackground', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps going past a hit; the best is the lowest seed that hits, even when a higher one finishes first', async () => {
    // Seeds 12 and 14 are hard; 12 is slow, so 14 finishes first.
    fakeWorkers(
      (s) => (s === 12 || s === 14 ? ['hard', 20] : ['medium', 5]),
      (s) => (s === 12 ? 30 : 1),
    );
    const last = await runUntil(request, (_t, _n, best) => best?.seed === 12);
    expect(last.best?.seed).toBe(12);
    // Still going well past both hits.
    expect(last.tried).toBeGreaterThan(10);
  });

  it('reports the nearest while nothing hits, of builds as near the one with the fewest obstacles', async () => {
    // Seeds 10 to 19 are all medium with 8 points; 13 has the fewest walls.
    fakeWorkers(
      () => ['medium', 8],
      () => 1,
      (s) => (s === 13 ? 0 : 3),
    );
    const last = await runUntil(request, (tried) => tried >= 10);
    expect(last.best).toBeUndefined();
    expect(last.near?.seed).toBe(13);
  });

  it('with a range, the best has points within it', async () => {
    fakeWorkers((s) => (s === 11 ? ['hard', 25] : s === 13 ? ['hard', 17] : ['hard', 30]), () => 1);
    const last = await runUntil({ ...request, range: [15, 20] }, (tried) => tried >= 10);
    expect(last.best?.seed).toBe(13);
    expect(last.best?.points).toBe(17);
  });

  it('with any, every build hits: the best has the highest score, whatever its difficulty', async () => {
    fakeWorkers(
      (s) => (s === 13 ? ['easy', 0] : ['hard', 20]),
      () => 1,
      () => 0,
      (s) => (s === 13 ? 5 : 2),
    );
    const last = await runUntil({ ...request, any: true, maximize: 'bendy' }, (tried) => tried >= 10);
    expect(last.near).toBeUndefined();
    expect(last.best?.seed).toBe(13);
  });

  it('with maximize, the best has the highest score', async () => {
    fakeWorkers(
      () => ['hard', 20],
      () => 1,
      () => 0,
      (s) => (s === 15 ? 5 : s === 17 ? 5 : 2),
    );
    const last = await runUntil({ ...request, maximize: 'bottlenecks' }, (tried) => tried >= 10);
    expect(last.best?.seed).toBe(15);
    expect(last.best?.score).toBe(5);
  });

  it('stops when cancelled', async () => {
    const started = fakeWorkers(() => ['easy', 0], () => 1);
    const run = generateInBackground(request);
    await new Promise((r) => setTimeout(r, 20));
    run.cancel();
    const n = started.length;
    await expect(run.result).rejects.toThrow('Cancelled');
    await new Promise((r) => setTimeout(r, 20));
    expect(started.length).toBe(n);
  });
});

describe('hits', () => {
  it('takes the difficulty, points within a range that the hints did not get stuck on, or with any, every build', () => {
    expect(hits({ target: 'hard' }, { difficulty: 'hard', points: 12 })).toBe(true);
    expect(hits({ target: 'hard' }, { difficulty: 'medium', points: 11 })).toBe(false);
    expect(hits({ target: 'hard', range: [10, 20] }, { difficulty: 'medium', points: 10 })).toBe(true);
    expect(hits({ target: 'hard', range: [10, 20] }, { difficulty: 'hard', points: 21 })).toBe(false);
    // Stuck: very hard whatever its points.
    expect(hits({ target: 'hard', range: [10, 20] }, { difficulty: 'veryhard', points: 15 })).toBe(false);
    expect(hits({ target: 'easy', any: true }, { difficulty: 'veryhard', points: 50 })).toBe(true);
  });
});
