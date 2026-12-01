/**
 * What Magic's builds share with the page: the options' types and a difficulty's points. The
 * builders themselves are native (native/src/oneshot.rs, native/src/classic.rs), as is the check
 * of whether a board can be built on (native/src/board.rs), run in the page as
 * src/wasm/builder.wasm (see builder-wasm.ts).
 */
import type { Difficulty } from './difficulty';

/** What a build may put on: black tiles, walls, or both. */
export type Place = 'black' | 'walls' | 'both';

/** A difficulty's points: the fewest and the most (very hard has no top; 80 stands in for one). */
export function band(d: Difficulty): [number, number] {
  return d === 'easy' ? [0, 1] : d === 'medium' ? [2, 11] : d === 'hard' ? [12, 39] : [40, 80];
}
