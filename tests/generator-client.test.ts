import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodePuzzle } from '../src/codec';
import { generateInBackground, hits } from '../src/generator-client';
import type { BuildRequest, GeneratorMessage } from '../src/generator.worker';
import { createPuzzle } from '../src/model';

/**
 * A stand-in worker: each seed's build is `outcome(seed)` ('none', or a difficulty and its
 * points), replied after `delay(seed)` ms, so seeds can finish out of order.
 */
type Outcome = 'none' | ['easy' | 'medium' | 'hard' | 'veryhard', number];
function fakeWorkers(outcome: (seed: number) => Outcome, delay: (seed: number) => number, obstacles: (seed: number) => number = () => 0) {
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
          data: o === 'none' ? { type: 'built', seed: d.seed, none: true } : { type: 'built', seed: d.seed, code: encodePuzzle(p), difficulty: o[0], points: o[1] },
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

describe('generateInBackground', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('gives the lowest seed that hits the target, even when a higher one finishes first', async () => {
    // Seeds 12 and 14 are hard; 12 is slow, so 14 finishes first.
    fakeWorkers(
      (s) => (s === 12 || s === 14 ? ['hard', 20] : ['medium', 5]),
      (s) => (s === 12 ? 30 : 1),
    );
    const r = await generateInBackground(request).result;
    expect(r.seed).toBe(12);
    expect(r.difficulty).toBe('hard');
  });

  it('keeps going past failed seeds and reports the nearest so far', async () => {
    fakeWorkers(
      (s) => (s < 20 ? (s % 2 ? 'none' : ['medium', s - 10]) : ['hard', 15]),
      () => 1,
    );
    const nears: (number | undefined)[] = [];
    const r = await generateInBackground(request, (_, n) => nears.push(n?.seed)).result;
    expect(r.seed).toBe(20);
    // Medium at seed 18 rates 8 points, the nearest to hard (12 to 39) below seed 20.
    expect(nears.at(-1)).toBe(18);
  });

  it('of builds as near the target, takes the one with the fewest obstacles', async () => {
    // Seeds 10 to 19 are all medium with 8 points; 13 has the fewest walls. Seed 20 hits.
    fakeWorkers(
      (s) => (s < 20 ? ['medium', 8] : ['hard', 15]),
      () => 1,
      (s) => (s === 13 ? 0 : 3),
    );
    const nears: (number | undefined)[] = [];
    await generateInBackground(request, (_, n) => nears.push(n?.seed)).result;
    expect(nears.at(-1)).toBe(13);
  });

  it('with a range, takes the lowest seed with points within it', async () => {
    fakeWorkers((s) => (s === 11 ? ['hard', 25] : s === 13 ? ['hard', 17] : ['hard', 30]), () => 1);
    const r = await generateInBackground({ ...request, range: [15, 20] }).result;
    expect(r.seed).toBe(13);
    expect(r.points).toBe(17);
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
  it('takes a difficulty, or points within a range that the hints did not get stuck on', () => {
    expect(hits({ target: 'hard' }, { difficulty: 'hard', points: 12 })).toBe(true);
    expect(hits({ target: 'hard' }, { difficulty: 'medium', points: 11 })).toBe(false);
    expect(hits({ target: 'hard', range: [10, 20] }, { difficulty: 'medium', points: 10 })).toBe(true);
    expect(hits({ target: 'hard', range: [10, 20] }, { difficulty: 'hard', points: 21 })).toBe(false);
    // Stuck: very hard whatever its points.
    expect(hits({ target: 'hard', range: [10, 20] }, { difficulty: 'veryhard', points: 15 })).toBe(false);
  });
});
