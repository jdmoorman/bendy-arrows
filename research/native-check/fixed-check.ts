// The fixed-template check and a fixed build in TS, for a code on the command line:
// npx vite-node research/native-check/fixed-check.ts CODE [oneshot|classic] [difficulty] [place] [seed]
import { buildClassic, buildOneShot, fixedOf, templateProblem, type Place } from '../../src/build';
import { decodePuzzle, encodePuzzle } from '../../src/codec';
import type { Difficulty } from '../../src/difficulty';

const [code, kind = 'oneshot', target = 'easy', place = 'black', seed0 = '1'] = process.argv.slice(2);
const p = decodePuzzle(code);
let t = Date.now();
console.log('problem:', templateProblem(p), `${Date.now() - t}ms`);
t = Date.now();
for (let s = Number(seed0); s < Number(seed0) + 200; s++) {
  const r = (kind === 'oneshot' ? buildOneShot : buildClassic)({ w: p.w, h: p.h, target: target as Difficulty, place: place as Place, fixed: fixedOf(p) }, s);
  if (r) {
    console.log(JSON.stringify({ seed: s, code: encodePuzzle(r.puzzle), points: r.points, black: r.puzzle.blocked.size, walls: r.puzzle.walls.size }), `${Date.now() - t}ms`);
    break;
  }
}
