import { beforeAll, describe, expect, it } from 'vitest';
import { buildClassic, buildOneShot, fixedOf } from '../src/build';
import { wasmBuilder, type WasmBuild, type WasmBuilder } from '../src/builder-wasm';
import { decodePuzzle, encodePuzzle } from '../src/codec';
import { createPuzzle, edgeBetween, portEnd, portId } from '../src/model';

// The committed src/wasm/builder.wasm against build.ts: the same puzzle for the same options
// and seed (else run `npm run build:wasm`, or bring build.ts and native/ back in step).
let wasm: WasmBuilder;
// (Node's fs without Node's types, which the project doesn't load.)
type Fs = { readFileSync(u: URL): Uint8Array<ArrayBuffer> };
const { readFileSync } = (globalThis as unknown as { process: { getBuiltinModule(m: 'node:fs'): Fs } }).process.getBuiltinModule('node:fs');
beforeAll(async () => {
  wasm = await wasmBuilder(readFileSync(new URL('../src/wasm/builder.wasm', import.meta.url)));
});

function ts(b: WasmBuild) {
  const t = b.fixed ? decodePuzzle(b.fixed) : null;
  const o = { w: t?.w ?? b.w, h: t?.h ?? b.h, target: b.target, range: b.range, place: b.place, fixed: t ? fixedOf(t) : undefined, ends: t?.endpoints, prefer: b.prefer };
  const r = (b.build === 'oneshot' ? buildOneShot : buildClassic)(o, b.seed);
  return r && { code: encodePuzzle(r.puzzle), difficulty: r.difficulty, points: r.points };
}

// A 5×5 board with a black tile, a wall and one end (the other picked), then both ends.
const board = createPuzzle(5, 5);
board.blocked.add(12);
board.walls.add(edgeBetween(board, 7, 8)!);
board.endpoints = [portEnd(portId(board, 'top', 1))];
const oneEnd = encodePuzzle(board);
board.endpoints.push(portEnd(portId(board, 'bottom', 2)));
const bothEnds = encodePuzzle(board);

const cases: WasmBuild[] = [];
for (const build of ['oneshot', 'classic'] as const) {
  for (const seed of [1, 2, 3]) {
    cases.push({ build, w: 5, h: 5, target: 'medium', place: build === 'oneshot' ? 'black' : 'both', seed });
    cases.push({ build, w: 5, h: 5, target: 'easy', place: 'walls', seed });
    cases.push({ build, w: 5, h: 5, target: 'medium', place: 'both', seed, fixed: oneEnd });
    cases.push({ build, w: 5, h: 5, target: 'medium', place: 'black', seed, fixed: bothEnds });
    // A points range (aiming at its top, starting at hard's points).
    cases.push({ build, w: 5, h: 5, target: 'medium', range: [5, 8], place: 'both', seed });
    cases.push({ build, w: 5, h: 5, target: 'hard', range: [14, 20], place: 'black', seed });
    // Making the most of a criterion each step.
    cases.push({ build, w: 5, h: 5, target: 'medium', place: 'both', seed, prefer: seed === 1 ? 'bendy' : seed === 2 ? 'sparse' : 'balance1' });
  }
}

describe('wasm builders', () => {
  // (Some TS builds take seconds, more with the other test files running.)
  it.each(cases)(
    '$build $target $range $place seed $seed $fixed $prefer',
    (b) => {
      expect(wasm(b)).toEqual(ts(b));
    },
    30_000,
  );

  it('builds puzzles, not only none (so the matches above mean something)', () => {
    const built = cases.map((b) => wasm(b)).filter(Boolean);
    expect(built.length).toBeGreaterThan(cases.length / 2);
  }, 30_000);
});
