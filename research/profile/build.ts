// A build to profile: node --cpu-prof (see research/profile/hot.mjs).
// Usage: npx vite-node research/profile/build.ts -- oneshot|classic SIZE SEED [place]
import { buildClassic, buildOneShot } from '../../src/build';

const [kind = 'oneshot', size = '7', seed = '1', place] = process.argv.slice(2).filter((a) => a !== '--');
const n = Number(size);
const t = performance.now();
const r = (kind === 'oneshot' ? buildOneShot : buildClassic)(
  { w: n, h: n, target: 'hard', place: (place ?? (kind === 'oneshot' ? 'black' : 'both')) as 'black' | 'walls' | 'both' },
  Number(seed),
);
console.log(kind, n, seed, r ? `${r.difficulty} ${r.points}` : 'none', Math.round(performance.now() - t), 'ms');
