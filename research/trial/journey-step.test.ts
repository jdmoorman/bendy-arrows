import { test } from 'vitest';
import { decodePuzzle } from '../../src/codec';
import { strokeJourney, strokeFrom, type JourneyFrame } from '../../src/logic';
import { ALL_PACKS } from '../../src/levels';
import { show } from './stuck.test';

// Every hint of a one-shot level's journey, with the board and the head (columns A.., rows 1..).
const PACK = process.env.PACK ?? 'Tricky One-Shots';
const LEVEL = Number(process.env.LEVEL ?? 12);
test('journey-step', () => {
  const p = decodePuzzle(ALL_PACKS.find((x) => x.name === PACK)!.levels[LEVEL - 1]);
  const name = (c: number) => `${String.fromCharCode(65 + (c % p.w))}${Math.floor(c / p.w) + 1}`;
  strokeJourney(p, {}, (f: JourneyFrame) => {
    if (f.kind !== 'hint') return;
    const { tiles } = strokeFrom(p, new Set(f.segments));
    console.log(`hint ${f.rule}, head ${name(tiles[tiles.length - 1])}, focus ${f.focus?.map(name)}, broken ${f.broken?.map(name)}`);
    console.log(show(p, { segments: new Set([...f.segments, ...(f.phantom ?? [])]), xs: new Set(f.xs) }));
  });
});
