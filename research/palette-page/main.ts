// The palette page: every 2–6 wall and black-tile shape, drawn by the app's own renderer on a
// pack-editor card, with its verdict and symmetries. Data from research/palette-data.mjs.
import '../../src/style.css';
import './page.css';
import data from '../out/palettes.json';
import { cellAt, createPuzzle, edgeBetween, neighbors, type Puzzle } from '../../src/model';
import { CELL, padFor, renderBoard } from '../../src/render';
import { applyTheme } from '../../src/themes';

type Verdict = string;
interface Shape {
  n: number;
  id: number;
  a: Verdict;
  b: Verdict;
  sym: string;
  segs?: number[][];
  cells?: number[][];
  /** Mixed shapes: the group (`2w3t`) and elements in doubled coordinates (tile (2x+1,2y+1)). */
  g?: string;
  els?: number[][];
}
type Kind = 'walls' | 'tiles' | 'mixed';
const NAME: Record<Kind, string> = { walls: 'Walls', tiles: 'Black tiles', mixed: 'Walls + tiles' };
const D = data as Record<Kind, Shape[]>;
/** A shape's group (its size, or for mixed shapes its counts) and the groups' headings. */
const group = (s: Shape) => s.g ?? String(s.n);
const label = (s: Shape) => `${group(s)}-${s.id}`;
function groups(kind: Kind): [string, string][] {
  const keys = [...new Set(D[kind].map(group))];
  return keys.map((k) => [k, kind === 'mixed' ? `${k[0]} wall${k[0] === '1' ? '' : 's'} + ${k[2]} tile${k[2] === '1' ? '' : 's'}` : `${k} ${kind}`]);
}

const TAGS = ['|', '-', '\\', '/', '2', '4'];
const TAGNAME: Record<string, string> = {
  '|': 'mirror left–right',
  '-': 'mirror top–bottom',
  '\\': 'mirror on the \\ diagonal',
  '/': 'mirror on the / diagonal',
  '2': 'half turn',
  '4': 'quarter turn',
};
const REASON: Record<string, string> = {
  'dead end': 'dead end',
  'sealed tile': 'sealed tile',
  'colour imbalance': 'colours',
  gateway: 'one-tile gateway',
};
const fine = (s: Shape) => s.a === 'ok' || s.b === 'ok';
const dagger = (s: Shape) => (s.a !== 'ok' && s.b === 'ok' ? '†' : '');
const reason = (s: Shape) => REASON[s.a] ?? REASON[s.b] ?? s.a;

// ---------- Theme: the viewer's choice, else the device's ----------
const deviceDark = matchMedia('(prefers-color-scheme: dark)');
let applied = '';
function theme() {
  const host = document.documentElement.dataset.theme;
  const want = host === 'dark' || host === 'light' ? host : deviceDark.matches ? 'dark' : 'light';
  if (want !== applied) applyTheme((applied = want) as 'dark' | 'light');
}
theme();
deviceDark.addEventListener('change', theme);
new MutationObserver(theme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

// ---------- Shapes as puzzles ----------
/** The shape's box: lattice points for walls, cell edges for tiles. */
function box(s: Shape) {
  const xs: number[] = [];
  const ys: number[] = [];
  if (s.els) for (const [x, y] of s.els) xs.push(Math.floor(x / 2), Math.ceil(x / 2)), ys.push(Math.floor(y / 2), Math.ceil(y / 2));
  else if (s.segs) for (const [a, b, c, d] of s.segs) xs.push(a, c), ys.push(b, d);
  else for (const [x, y] of s.cells!) xs.push(x, x + 1), ys.push(y, y + 1);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/**
 * The shape on a square grid of side `size` (default: the shape plus a ring of empty tiles),
 * centred. Returns the puzzle and the offset from shape to grid coordinates.
 */
function toPuzzle(s: Shape, size?: number): { p: Puzzle; ox: number; oy: number } {
  const b = box(s);
  const bw = b.x1 - b.x0;
  const bh = b.y1 - b.y0;
  const S = size ?? Math.max(bw, bh) + 2;
  const ox = Math.floor((S - bw) / 2) - b.x0;
  const oy = Math.floor((S - bh) / 2) - b.y0;
  const p = createPuzzle(S, S);
  if (s.els)
    for (const [a, b] of s.els) {
      if (a % 2 && b % 2) p.blocked.add(cellAt(p, (b - 1) / 2 + oy, (a - 1) / 2 + ox));
      else if (b % 2 === 0) {
        const X = (a - 1) / 2 + ox;
        const Y = b / 2 + oy;
        p.walls.add(edgeBetween(p, cellAt(p, Y - 1, X), cellAt(p, Y, X)));
      } else {
        const X = a / 2 + ox;
        const Y = (b - 1) / 2 + oy;
        p.walls.add(edgeBetween(p, cellAt(p, Y, X - 1), cellAt(p, Y, X)));
      }
    }
  else if (s.segs)
    for (const [x, y, x2] of s.segs) {
      const X = x + ox;
      const Y = y + oy;
      const [a, c] = x2 !== x ? [cellAt(p, Y - 1, X), cellAt(p, Y, X)] : [cellAt(p, Y, X - 1), cellAt(p, Y, X)];
      p.walls.add(edgeBetween(p, a, c));
    }
  else for (const [x, y] of s.cells!) p.blocked.add(cellAt(p, y + oy, x + ox));
  return { p, ox, oy };
}

/** Open tiles with at most one way out; a side on the grid's edge counts as open (the board goes on). */
function traps(p: Puzzle): Set<number> {
  const out = new Set<number>();
  for (let c = 0; c < p.w * p.h; c++) {
    if (p.blocked.has(c)) continue;
    const nb = neighbors(p, c);
    const open = 4 - nb.length + nb.filter((d) => !p.blocked.has(d) && !p.walls.has(edgeBetween(p, c, d))).length;
    if (open <= 1) out.add(c);
  }
  return out;
}

/** Dashed mirror lines and a turn mark, over the rendered board. */
function axes(svg: SVGSVGElement, s: Shape, ox: number, oy: number, pad: number) {
  if (!s.sym) return;
  const b = box(s);
  const cx = (b.x0 + b.x1) / 2 + ox;
  const cy = (b.y0 + b.y1) / 2 + oy;
  const r = Math.max(b.x1 - b.x0, b.y1 - b.y0) / 2 + 0.6;
  const X = (x: number) => pad + x * CELL;
  const Y = (y: number) => pad + y * CELL;
  const line = (x1: number, y1: number, x2: number, y2: number) =>
    `<line x1="${X(x1)}" y1="${Y(y1)}" x2="${X(x2)}" y2="${Y(y2)}" stroke="var(--accent)" stroke-width="10" stroke-dasharray="26 18" stroke-linecap="round"/>`;
  let g = '';
  if (s.sym.includes('|')) g += line(cx, cy - r, cx, cy + r);
  if (s.sym.includes('-')) g += line(cx - r, cy, cx + r, cy);
  const d = r * 0.8;
  if (s.sym.includes('\\')) g += line(cx - d, cy - d, cx + d, cy + d);
  if (s.sym.includes('/')) g += line(cx - d, cy + d, cx + d, cy - d);
  if (/[24]/.test(s.sym)) {
    g += `<circle cx="${X(cx)}" cy="${Y(cy)}" r="16" fill="var(--accent)"/>`;
    if (s.sym.includes('4')) g += `<circle cx="${X(cx)}" cy="${Y(cy)}" r="34" fill="none" stroke="var(--accent)" stroke-width="8"/>`;
  }
  const grp = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  grp.setAttribute('class', 'sym-axes');
  grp.innerHTML = g;
  svg.append(grp);
}

function board(s: Shape, size?: number): SVGSVGElement {
  const { p, ox, oy } = toPuzzle(s, size);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.classList.add('board');
  const pad = padFor(p, false, false);
  renderBoard(svg, p, { coordinates: false, pad, errorCells: fine(s) ? undefined : traps(p) });
  if (st.axes) axes(svg, s, ox, oy, pad);
  return svg;
}

// ---------- State ----------
let st = { pal: 'walls' as Kind, ver: 'fine', sym: 'any', tags: [] as string[], axes: true };
try {
  Object.assign(st, JSON.parse(localStorage.getItem('palette-view') || '{}'));
} catch {}
const save = () => {
  try {
    localStorage.setItem('palette-view', JSON.stringify(st));
  } catch {}
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

// ---------- Page ----------
const page = document.getElementById('page')!;
const all = [...D.walls, ...D.tiles, ...D.mixed];
const F = all.filter(fine);
page.innerHTML = `
<header class="pp-head">
  <h1>Shape palettes</h1>
  <p class="pp-lede">${F.length} of ${all.length} shapes can sit in the middle of an open board without killing every solution;
  <b>${F.filter((s) => s.sym).length} of those are symmetric</b>. Every connected group of 2 to 6 walls or black tiles
  (black tiles may touch only diagonally), and every mix of 1 to 3 walls with 1 to 3 tiles (a wall joins a tile at
  the tile's corner; none lies along a black tile's side), centred on an empty 8×8 and 10×10 board with the path's ends on the frame,
  so any trapped tile rules a shape out.</p>
  <div class="pp-tally" id="tally"></div>
  <div class="pp-key"><span style="--c:var(--accent)">Fine and symmetric</span><span style="--c:var(--success)">Fine, no symmetry</span><span style="--c:var(--border)">Impossible</span></div>
</header>
<nav class="pp-ctl">
  <div class="pp-grp" id="pal"><span>Palette</span><button data-v="walls">Walls</button><button data-v="tiles">Black tiles</button><button data-v="mixed">Walls + tiles</button></div>
  <div class="pp-grp" id="ver"><span>Verdict</span><button data-v="fine">Fine</button><button data-v="bad">Impossible</button><button data-v="all">All</button></div>
  <div class="pp-grp" id="sym"><span>Symmetry</span><button data-v="any">Any</button><button data-v="sym">Some</button><button data-v="none">None</button></div>
  <div class="pp-grp pp-tags" id="tag"><span>Has</span>${TAGS.map((t) => `<button data-v="${t}" title="${TAGNAME[t]}">${t}</button>`).join('')}</div>
  <div class="pp-grp" id="axes"><button data-v="1">Draw mirrors</button></div>
  <span class="pp-count" id="count"></span>
</nav>
<p class="pp-legend"><span><code>|</code> mirror left–right</span><span><code>-</code> mirror top–bottom</span><span><code>\\ /</code> mirror on a diagonal</span><span><code>2</code> half turn</span><span><code>4</code> quarter turn</span><span>† solved on 10×10, unconfirmed on 8×8</span><span>Red tiles: trapped</span></p>
<main id="out"></main>
<footer class="pp-foot">Shapes count once under rotation and reflection. Each is drawn with a ring of empty tiles around it. Source: research/palette-data.mjs.</footer>`;

function tally() {
  const blk = (kind: Kind, name: string) => {
    const xs = D[kind];
    const f = xs.filter(fine);
    const rows = groups(kind)
      .map(([g, name]) => {
        const a = xs.filter((s) => group(s) === g);
        const ff = a.filter(fine);
        const sy = ff.filter((s) => s.sym).length;
        return `<div class="pp-row"><span class="k">${kind === 'mixed' ? g.replace('w', 'w + ') : name}</span><div class="pp-bar"><i style="width:${(sy / a.length) * 100}%;background:var(--accent)"></i><i style="width:${((ff.length - sy) / a.length) * 100}%;background:var(--success)"></i></div><span class="v"><b>${ff.length}</b> of ${a.length} · ${sy} sym</span></div>`;
      })
      .join('');
    return `<section class="pp-tp"><h2>${name}</h2><p>${f.length} of ${xs.length} fine, ${f.filter((s) => s.sym).length} of them symmetric</p>${rows}</section>`;
  };
  document.getElementById('tally')!.innerHTML = blk('walls', 'Walls') + blk('tiles', 'Black tiles') + blk('mixed', 'Walls + tiles (up to 3 each)');
}

let shown: Shape[] = [];
function card(s: Shape): HTMLElement {
  const t = el('div', 'pack-tile lib-card');
  t.tabIndex = 0;
  t.setAttribute('role', 'button');
  if (!fine(s)) t.classList.add('bad');
  else if (s.sym) t.classList.add('current');
  t.append(board(s), el('span', 'lib-card-size', `${label(s)}${dagger(s)}`));
  const tag = fine(s) ? s.sym : reason(s);
  if (tag) t.append(el('span', `pack-tile-label${fine(s) ? ' pp-sym' : ''}`, tag));
  t.setAttribute('aria-label', `Shape ${label(s)}, ${fine(s) ? 'fine' : reason(s)}${s.sym ? ', symmetric' : ''}`);
  const go = () => open(s);
  t.addEventListener('click', go);
  t.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' || ev.key === ' ') (ev.preventDefault(), go());
  });
  return t;
}

function render() {
  const press = (id: string, f: (v: string) => boolean) =>
    document.querySelectorAll<HTMLButtonElement>(`#${id} button`).forEach((b) => b.setAttribute('aria-pressed', String(f(b.dataset.v!))));
  press('pal', (v) => v === st.pal);
  press('ver', (v) => v === st.ver);
  press('sym', (v) => v === st.sym);
  press('tag', (v) => st.tags.includes(v));
  press('axes', () => st.axes);
  shown = D[st.pal].filter(
    (s) => (st.ver === 'all' || (st.ver === 'fine') === fine(s)) && (st.sym === 'any' || (st.sym === 'sym') === !!s.sym) && st.tags.every((t) => s.sym.includes(t)),
  );
  document.getElementById('count')!.textContent = `${shown.length} shape${shown.length === 1 ? '' : 's'}`;
  const out = document.getElementById('out')!;
  const secs: HTMLElement[] = [];
  for (const [k, name] of groups(st.pal)) {
    const g = shown.filter((s) => group(s) === k);
    if (!g.length) continue;
    const sec = el('section', 'pp-sec');
    const h = el('h2', '', name);
    h.append(el('small', '', `${g.length} shown, ${g.filter((s) => s.sym).length} symmetric`));
    const grid = el('div', 'pack-tiles lib-cards');
    grid.append(...g.map(card));
    sec.append(h, grid);
    secs.push(sec);
  }
  out.replaceChildren(...(secs.length ? secs : [el('p', 'pp-empty', 'No shapes match these filters.')]));
  save();
}

const vtext = (v: string) => (v === 'ok' ? 'solved' : v === 'unknown' ? 'not settled within the step budget' : `impossible (${REASON[v] ?? v})`);
function open(s: Shape) {
  const i = shown.indexOf(s);
  const ov = el('div', 'pp-ov');
  const dlg = el('div', 'pp-dlg');
  dlg.setAttribute('role', 'dialog');
  dlg.setAttribute('aria-modal', 'true');
  const head = el('div', 'pp-dhead');
  const title = el('h2', '', `${NAME[st.pal]} ${label(s)}${dagger(s)}`);
  const x = el('button', 'pp-x', '×');
  x.setAttribute('aria-label', 'Close');
  head.append(title, x);
  const wrap = el('div', 'pp-big');
  wrap.append(board(s, 8));
  const dl = el('dl');
  dl.innerHTML = `<dt>8×8</dt><dd>${vtext(s.a)}</dd><dt>10×10</dt><dd>${vtext(s.b)}</dd><dt>Symmetry</dt><dd>${
    s.sym ? [...s.sym].map((t) => `<code>${t}</code> ${TAGNAME[t]}`).join(', ') : 'none'
  }</dd>`;
  const nav = el('div', 'pp-nav');
  const prev = el('button', '', 'Previous');
  const next = el('button', '', 'Next');
  prev.disabled = i <= 0;
  next.disabled = i >= shown.length - 1;
  nav.append(prev, next);
  dlg.append(head, el('p', 'pp-sub', 'Centred on an 8×8 board'), wrap, dl, nav);
  ov.append(dlg);
  const close = () => (ov.remove(), document.removeEventListener('keydown', key));
  const go = (d: number) => {
    const t = shown[i + d];
    if (t) (close(), open(t));
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowRight') go(1);
    if (e.key === 'ArrowLeft') go(-1);
  };
  ov.addEventListener('click', (e) => e.target === ov && close());
  x.addEventListener('click', close);
  prev.addEventListener('click', () => go(-1));
  next.addEventListener('click', () => go(1));
  document.addEventListener('keydown', key);
  document.body.append(ov);
  x.focus();
}

const on = (id: string, f: (v: string) => void) =>
  document.getElementById(id)!.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (b) (f(b.dataset.v!), render());
  });
on('pal', (v) => (st.pal = v as Kind));
on('ver', (v) => (st.ver = v));
on('sym', (v) => {
  st.sym = v;
  if (v === 'none') st.tags = [];
});
on('tag', (v) => {
  st.tags = st.tags.includes(v) ? st.tags.filter((t) => t !== v) : [...st.tags, v];
  if (st.tags.length) st.sym = 'any';
});
on('axes', () => (st.axes = !st.axes));

tally();
render();
