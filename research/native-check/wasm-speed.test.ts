// Time per seed of the wasm builders (src/wasm/builder.wasm), to set beside speed.sh (native)
// and speed.test.ts (TS). Usage: npm run research -- wasm-speed
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { wasmBuilder } from '../../src/builder-wasm';

it('wasm time per seed', async () => {
  const wasm = await wasmBuilder(readFileSync(new URL('../../src/wasm/builder.wasm', import.meta.url)));
  for (const size of [6, 7, 8]) {
    for (const [build, place] of [['oneshot', 'black'], ['classic', 'both']] as const) {
      const times: string[] = [];
      for (const seed of [1, 2, 3]) {
        const t = performance.now();
        wasm({ build, w: size, h: size, target: 'hard', place, seed });
        times.push(((performance.now() - t) / 1000).toFixed(1));
      }
      console.log(`${size}x${size} ${build} ${place}: ${times.join(' ')} s`);
    }
  }
}, 600_000);
