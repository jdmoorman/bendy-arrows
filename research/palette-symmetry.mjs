// Symmetries of a palette shape, read back from its drawing. Tags:
// | mirror left-right, - mirror top-bottom, \ and / mirror on a diagonal, 2 half turn, 4 quarter turn.
const MAPS = [
  ['|', ([x, y]) => [-x, y]],
  ['-', ([x, y]) => [x, -y]],
  ['\\', ([x, y]) => [y, x]],
  ['/', ([x, y]) => [-y, -x]],
  ['2', ([x, y]) => [-x, -y]],
  ['4', ([x, y]) => [-y, x]],
];

/** Each item is a list of points; a shape matches when its normalized point lists match as a set. */
function tags(items) {
  const key = (its) => {
    const pts = its.flat();
    const mx = Math.min(...pts.map((p) => p[0]));
    const my = Math.min(...pts.map((p) => p[1]));
    return its.map((it) => it.map(([x, y]) => `${x - mx},${y - my}`).sort().join(';')).sort().join(' ');
  };
  const base = key(items);
  return MAPS.filter(([, f]) => key(items.map((it) => it.map(f))) === base).map(([t]) => t).join('');
}

/** Wall drawing (+--+ lattice): each wall is its two corner points. */
export function wallTags(rows) {
  const walls = [];
  rows.forEach((line, y) =>
    [...line].forEach((ch, i) => {
      if (y % 2 === 0 && ch === '-' && i % 3 === 1) walls.push([[(i - 1) / 3, y / 2], [(i - 1) / 3 + 1, y / 2]]);
      if (y % 2 === 1 && ch === '|') walls.push([[i / 3, (y - 1) / 2], [i / 3, (y + 1) / 2]]);
    }),
  );
  return tags(walls);
}

/** Tile drawing (X/. grid): each black tile is its centre. */
export function tileTags(rows) {
  const cells = [];
  rows.forEach((line, y) => line.split(' ').forEach((ch, x) => ch === 'X' && cells.push([[x, y]])));
  return tags(cells);
}
