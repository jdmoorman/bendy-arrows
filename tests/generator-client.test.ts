import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodePuzzle } from '../src/codec';
import { generateInBackground } from '../src/generator-client';
import type { BuildRequest, GeneratorMessage } from '../src/generator.worker';
import { createPuzzle } from '../src/model';

/**
 * A stand-in worker: each seed's build is `outcome(seed)` ('none', or a difficulty and its
 * points), replied after `delay(seed)` ms, so seeds can finish out of order.
 */
type Outcome = 'none' | ['easy' | 'medium' | 'hard' | 'veryhard', number];
function fakeWorkers(outcome: (seed: number) => Outcome, delay: (seed: number) => number) {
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
