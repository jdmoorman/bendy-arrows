import { beforeAll, describe, expect, it } from 'vitest';
import { wasmBuilder, type WasmBuild, type WasmBuilder } from '../src/builder-wasm';
import { decodePuzzle, encodePuzzle } from '../src/codec';
import { hits } from '../src/magic';
import { createPuzzle, edgeBetween, portEnd, portId } from '../src/model';
import { solve } from '../src/solver';

// The committed src/wasm/builder.wasm (else run `npm run build:wasm`).
let wasm: WasmBuilder;
// (Node's fs without Node's types, which the project doesn't load.)
type Fs = { readFileSync(u: URL): Uint8Array<ArrayBuffer> };
const { readFileSync } = (globalThis as unknown as { process: { getBuiltinModule(m: 'node:fs'): Fs } }).process.getBuiltinModule('node:fs');
beforeAll(async () => {
  wasm = await wasmBuilder(readFileSync(new URL('../src/wasm/builder.wasm', import.meta.url)));
});

// A 5×5 board with a black tile, a wall and one end (the other picked), then both ends.
const board = createPuzzle(5, 5);
board.blocked.add(12);
const wall = edgeBetween(board, 7, 8)!;
board.walls.add(wall);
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
    cases.push({ build, w: 5, h: 5, target: 'medium', range: [5, 8], place: 'both', seed });
    // Making the most of a criterion each step.
    cases.push({ build, w: 5, h: 5, target: 'medium', place: 'both', seed, prefer: seed === 1 ? 'bendy' : seed === 2 ? 'sparse' : 'balance1' });
    // No aim: all for the criterion.
    cases.push({ build, w: 5, h: 5, target: 'easy', any: true, place: 'both', seed, prefer: 'bendy' });
  }
}

describe('wasm builders', () => {
  it.each(cases)('$build $target $range $any $place seed $seed $fixed $prefer: one solution, the same each time, keeping the board', (b) => {
    const r = wasm(b);
    expect(wasm(b)).toEqual(r);
    if (!r) return;
    const p = decodePuzzle(r.code);
    expect(solve(p, { maxSolutions: 2 }).status).toBe('unique');
    if (b.fixed) {
      expect(p.blocked.has(12)).toBe(true);
      expect(p.walls.has(wall)).toBe(true);
      expect(p.endpoints[0]).toEqual(decodePuzzle(b.fixed).endpoints[0]);
    }
  });

  it('builds puzzles, mostly hitting the aim (so the checks above mean something)', () => {
    const built = cases.map((b) => [b, wasm(b)] as const).filter(([, r]) => r);
    expect(built.length).toBeGreaterThan(cases.length / 2);
    expect(built.filter(([b, r]) => hits(b, r!)).length).toBeGreaterThan(built.length / 2);
  });
});
