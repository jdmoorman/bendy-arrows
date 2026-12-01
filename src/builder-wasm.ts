import type { Place } from './build';
import type { Difficulty } from './difficulty';
import type { Criterion } from './magic';

/** What a build asks for: as `ba oneshot` and `ba classic` with their defaults. */
export interface WasmBuild {
  build: 'oneshot' | 'classic';
  w: number;
  h: number;
  target: Difficulty;
  /** Points to aim within instead of the target's band. */
  range?: [number, number];
  /** No aim: each step makes the most of `prefer`, whatever the points (`target` only names it). */
  any?: boolean;
  place: Place;
  seed: number;
  /** The board to build on (a code): its walls, black tiles and ends stay. */
  fixed?: string;
  /** What else each step makes the most of (Magic's "Then maximize"). */
  prefer?: Criterion;
}

/**
 * A build's puzzle (its code), or null if the seed makes none; `check`: why Magic can't build on
 * a board (its code), or null if it can (native/src/board.rs).
 */
export type WasmBuilder = ((b: WasmBuild) => { code: string; difficulty: Difficulty; points: number } | null) & { check(code: string): string | null };

interface Exports {
  memory: WebAssembly.Memory;
  alloc(len: number): number;
  free(ptr: number, len: number): void;
  build(ptr: number, len: number): number;
  reply(): number;
}

/**
 * The native builders (native/src/wasm.rs, built into src/wasm/builder.wasm by
 * `npm run build:wasm`): the same puzzles as the `ba` command line for the same options and
 * seed.
 */
export async function wasmBuilder(source: BufferSource | Promise<Response>): Promise<WasmBuilder> {
  const { instance } = source instanceof Promise ? await fromResponse(await source) : await WebAssembly.instantiate(source);
  const x = instance.exports as unknown as Exports;
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  // One request and its reply (an error reply thrown).
  const call = (words: (string | number)[]) => {
    const req = enc.encode(words.filter((x) => x !== '').join(' '));
    const ptr = x.alloc(req.length);
    new Uint8Array(x.memory.buffer, ptr, req.length).set(req);
    const len = x.build(ptr, req.length);
    x.free(ptr, req.length);
    const out = dec.decode(new Uint8Array(x.memory.buffer, x.reply(), len));
    if (out.startsWith('error ')) throw new Error(out.slice(6));
    return out;
  };
  const build = (b: WasmBuild) => {
    const out = call([b.build, b.any ? 'any' : b.range ? b.range.join('-') : b.target, b.place, b.seed, b.w, b.h, b.fixed ?? '', b.prefer ? `max=${b.prefer}` : '']);
    if (out === 'none') return null;
    const [code, difficulty, points] = out.split(' ');
    return { code, difficulty: difficulty as Difficulty, points: Number(points) };
  };
  const check = (code: string) => {
    const out = call(['check', code]);
    return out === 'ok' ? null : out.slice('problem '.length);
  };
  return Object.assign(build, { check });
}

/** Compiled as it downloads, or (served without the wasm content type) once it has. */
async function fromResponse(res: Response): Promise<WebAssembly.WebAssemblyInstantiatedSource> {
  if (!res.ok) throw new Error(`builder.wasm: ${res.status} ${res.statusText}`);
  try {
    return await WebAssembly.instantiateStreaming(res.clone());
  } catch {
    return WebAssembly.instantiate(await res.arrayBuffer());
  }
}
