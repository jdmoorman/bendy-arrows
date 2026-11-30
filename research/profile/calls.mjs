// Calls per function in a NODE_V8_COVERAGE folder (src/ only), top N.
// Usage: NODE_V8_COVERAGE=research/out/cov npx vite-node research/profile/build.ts -- ...
//        node research/profile/calls.mjs research/out/cov [N]
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const top = Number(process.argv[3] ?? 40);
const calls = new Map();
for (const f of readdirSync(dir)) {
  for (const s of JSON.parse(readFileSync(join(dir, f), 'utf8')).result) {
    const m = s.url.match(/\/(src\/[^?]*)/);
    if (!m) continue;
    for (const fn of s.functions) {
      if (!fn.functionName) continue;
      const k = `${fn.functionName} ${m[1]}`;
      calls.set(k, (calls.get(k) ?? 0) + fn.ranges[0].count);
    }
  }
}
for (const [k, c] of [...calls].sort((a, b) => b[1] - a[1]).slice(0, top)) console.log(String(c).padStart(12), k);
