#!/usr/bin/env node
/**
 * Reproducible, zero-dependency generator for the Bendy Arrow README demo animation.
 *
 * Outputs self-contained animated SVGs (pure CSS @keyframes, zero <script>, zero external
 * resources) that play at native 60/120 fps inside GitHub README <img> / <picture> tags
 * and all modern browsers, with exact geometry and colour tokens matching src/render.ts,
 * src/play.ts, src/style.css, and src/themes.ts.
 *
 * Usage:
 *   node scripts/generate-demo.mjs
 *   node scripts/generate-demo.mjs --preview scratch/demo-preview.html
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

// ---------------------------------------------------------------------------
// Theme tokens (matching src/themes.ts)
// ---------------------------------------------------------------------------
const THEMES = {
  light: {
    bg: '#f2f3f5',
    tile: '#ffffff',
    tileAlt: '#e3e6ec',
    gridLine: '#c4c9d2',
    wall: '#000000',
    path: '#9b7cf0',
    pathEdge: '#6a46c9',
    gold: '#facc15',
    goldEdge: '#a16207',
  },
  dark: {
    bg: '#0f1218',
    tile: '#1d2230',
    tileAlt: '#121621',
    gridLine: '#2f3749',
    wall: '#c9cfdb',
    path: '#a78bfa',
    pathEdge: '#7c5cdb',
    gold: '#facc15',
    goldEdge: '#ca8a04',
  },
};

// ---------------------------------------------------------------------------
// Puzzle BwMVqNVA geometry (4x3, wall between (1,2) and (1,3))
// ---------------------------------------------------------------------------
const CELL = 100;
const PAD = 64;
const W = 4;
const H = 3;
const GRID_W = W * CELL;
const GRID_H = H * CELL;

/** Solution tiles (1-based row, col), tail to head. */
const PATH_TILES = [
  [3, 1], [2, 1], [1, 1], [1, 2], [2, 2], [3, 2],
  [3, 3], [3, 4], [2, 4], [2, 3], [1, 3], [1, 4],
];

const tileCenter = ([r, c]) => [PAD + (c - 0.5) * CELL, PAD + (r - 0.5) * CELL];

// Full arrow polyline: tail stub tip -> 12 tile centers -> head stub tip
const TAIL_TIP = [PAD - 34, PAD + 2.5 * CELL]; // (30, 314)
const HEAD_TIP = [PAD + GRID_W + 26, PAD + 0.5 * CELL]; // (490, 114)
const TILE_PTS = PATH_TILES.map(tileCenter);
const FULL_PTS = [TAIL_TIP, ...TILE_PTS, HEAD_TIP];

const AT = [0];
for (let i = 1; i < FULL_PTS.length; i++) {
  const [x0, y0] = FULL_PTS[i - 1];
  const [x1, y1] = FULL_PTS[i];
  AT.push(AT[i - 1] + Math.hypot(x1 - x0, y1 - y0));
}
const TOTAL_LEN = AT[AT.length - 1]; // 1260
const DRAW_LEN = AT[AT.length - 2] - AT[1]; // 1100 (between tile centers)

// ---------------------------------------------------------------------------
// Exact win-animation geometry from src/render.ts (retractedArrow)
// ---------------------------------------------------------------------------
const TAIL_ARM = 40;
const HEAD_ARM = 90;

const CHECK_LONG = Math.max(130, Math.min(W, H) * CELL * 0.5); // 150
const CHECK_GROW = CHECK_LONG / 150; // 1
const CHECK_SHORT = CHECK_LONG * 0.45; // 67.5
const DOWN = [Math.SQRT1_2, Math.SQRT1_2];
const UP = [Math.cos(-0.96), Math.sin(-0.96)];

const a0 = [0, 0];
const v0 = [DOWN[0] * CHECK_SHORT, DOWN[1] * CHECK_SHORT];
const e0 = [v0[0] + UP[0] * CHECK_LONG, v0[1] + UP[1] * CHECK_LONG];
const checkCx = PAD + GRID_W / 2 - (Math.min(a0[0], e0[0]) + Math.max(a0[0], e0[0])) / 2 - 10 * CHECK_GROW;
const checkCy = PAD + GRID_H / 2 - (Math.min(a0[1], e0[1]) + v0[1]) / 2 + 12 * CHECK_GROW;
const CHECK_A = [a0[0] + checkCx, a0[1] + checkCy];
const CHECK_V = [v0[0] + checkCx, v0[1] + checkCy];
const CHECK_E = [e0[0] + checkCx, e0[1] + checkCy];
const CHECK_CORNER = CHECK_SHORT / (CHECK_SHORT + CHECK_LONG);

// Pivot corner: tile [3,2] (index 6 in FULL_PTS), s = 584
const PIVOT_IDX = 6;
const MID_S = AT[PIVOT_IDX]; // 584
const FROM_END = MID_S - TAIL_ARM; // 544
const TO_END = MID_S + HEAD_ARM; // 674
const SPAN_END = TO_END - FROM_END; // 130
const PIVOT_PT = FULL_PTS[PIVOT_IDX]; // [214, 314]

const ARM_RAD = Math.atan2(
  FULL_PTS[PIVOT_IDX + 1][1] - FULL_PTS[PIVOT_IDX][1],
  FULL_PTS[PIVOT_IDX + 1][0] - FULL_PTS[PIVOT_IDX][0],
); // 0
let ALIGN_RAD = Math.atan2(UP[1], UP[0]) - ARM_RAD;
ALIGN_RAD = Math.atan2(Math.sin(ALIGN_RAD), Math.cos(ALIGN_RAD)); // -0.96 rad (-55.004 deg)
const TURN = ALIGN_RAD > 0 ? -2 : -1; // -1
const SPIN_TOTAL_RAD = -(ALIGN_RAD + TURN * 2 * Math.PI); // +7.2432 rad (+415.004 deg)
const SPIN_TOTAL_DEG = (SPIN_TOTAL_RAD * 180) / Math.PI;
const ALIGN_DEG = (ALIGN_RAD * 180) / Math.PI;

function pathAt(s) {
  const lastSeg = FULL_PTS.length - 2;
  let seg = lastSeg;
  for (let i = 0; i < lastSeg; i++) {
    if (s < AT[i + 1]) {
      seg = i;
      break;
    }
  }
  const denom = AT[seg + 1] - AT[seg];
  const f = denom > 0 ? (s - AT[seg]) / denom : 0;
  const x = FULL_PTS[seg][0] + (FULL_PTS[seg + 1][0] - FULL_PTS[seg][0]) * f;
  const y = FULL_PTS[seg][1] + (FULL_PTS[seg + 1][1] - FULL_PTS[seg][1]) * f;
  const ang = Math.atan2(FULL_PTS[seg + 1][1] - FULL_PTS[seg][1], FULL_PTS[seg + 1][0] - FULL_PTS[seg][0]);
  return { x, y, ang, seg };
}

function checkAt(f) {
  if (f <= CHECK_CORNER) {
    const u = f / CHECK_CORNER;
    return [CHECK_A[0] + (CHECK_V[0] - CHECK_A[0]) * u, CHECK_A[1] + (CHECK_V[1] - CHECK_A[1]) * u];
  }
  const u = (f - CHECK_CORNER) / (1 - CHECK_CORNER);
  return [CHECK_V[0] + (CHECK_E[0] - CHECK_V[0]) * u, CHECK_V[1] + (CHECK_E[1] - CHECK_V[1]) * u];
}

function meanOf(fn) {
  let x = 0;
  let y = 0;
  for (let i = 0; i <= 40; i++) {
    const q = fn(i / 40);
    x += q[0] / 41;
    y += q[1] / 41;
  }
  return [x, y];
}

const pc = (MID_S - FROM_END) / SPAN_END;
const toCheck = (f) => (f <= pc ? (f / pc) * CHECK_CORNER : CHECK_CORNER + ((f - pc) / (1 - pc)) * (1 - CHECK_CORNER));
const C0 = meanOf((f) => {
  const q = pathAt(FROM_END + f * SPAN_END);
  return [q.x, q.y];
});
const C1 = meanOf((f) => checkAt(toCheck(f)));

// Corner V in the aligned local frame at bend=0 and bend=1
const [ac, as] = [Math.cos(ALIGN_RAD), Math.sin(ALIGN_RAD)];
const V_LOCAL_0 = [
  (PIVOT_PT[0] - C0[0]) * ac - (PIVOT_PT[1] - C0[1]) * as,
  (PIVOT_PT[0] - C0[0]) * as + (PIVOT_PT[1] - C0[1]) * ac,
];
const V_LOCAL_1 = [CHECK_V[0] - C1[0], CHECK_V[1] - C1[1]];

// Tail arm local direction:
// At bend=0 (aligned by ALIGN_RAD), tail arm points from V toward A along (-90° + ALIGN_DEG).
// At bend=1, tail arm points from CHECK_V toward CHECK_A along -135° (atan2(-1, -1)).
const TAIL_DIR_0_DEG = -90 + ALIGN_DEG; // -145.004°
const TAIL_DIR_1_DEG = (Math.atan2(CHECK_A[1] - CHECK_V[1], CHECK_A[0] - CHECK_V[0]) * 180) / Math.PI; // -135°
const TAIL_DELTA_DEG = TAIL_DIR_1_DEG - TAIL_DIR_0_DEG; // +10.004°

// ---------------------------------------------------------------------------
// Timing choreography (all percentages of TOTAL_SEC)
// Matches original LEAD_MS (600), TILE_MS (110), HOLD_MS (1200) and play.ts
// delay (300), pullTime (400 + 11 * 42 = 862), spinTime (1000), plus a smooth
// restart dissolve back to the unsolved board.
// ---------------------------------------------------------------------------
const TILE_SEC = 0.11;
const SEG_COUNT = PATH_TILES.length - 1; // 11 segments
const TOTAL_SEC = 5.8;
const T = {
  leadEnd: 0.60,                             // 600ms lead-in (matches original LEAD_MS)
  drawEnd: 0.60 + (SEG_COUNT - 1) * TILE_SEC, // 1.70s: 10 purple steps, 11th segment solves & turns gold
  pullStart: 2.00,                           // +300ms solved pause (exact play.ts delay)
  pullEnd: 2.862,                            // +862ms pull (exact play.ts: 400 + 11 * 42)
  spinEnd: 3.862,                            // +1000ms spin (exact play.ts spinTime)
  holdEnd: 5.062,                            // +1200ms hold on settled check mark (matches HOLD_MS)
  checkFadeEnd: 5.42,                        // Check mark dissolves cleanly
  boardResetStart: 5.12,
  boardResetEnd: 5.70,                       // Board gold tint smoothly returns to white/gray checkerboard
  stubsInStart: 5.38,
  stubsInEnd: 5.76,                          // Purple tail & head stubs gently fade back in
};

const pct = (sec) => `${((sec / TOTAL_SEC) * 100).toFixed(4)}%`;
const fmt = (n) => Number(n.toFixed(2));

// Exact cubic-bezier curves matching src/play.ts:
//   t²           === cubic-bezier(0.3333, 0, 0.6667, 0.3333)
//   1 - (1 - t)³ === cubic-bezier(0.3333, 1, 0.6667, 1)
const EASE_PULL = 'cubic-bezier(0.3333, 0, 0.6667, 0.3333)';
const EASE_SPIN = 'cubic-bezier(0.3333, 1, 0.6667, 1)';

// ---------------------------------------------------------------------------
// Colour mixing helper (matches CSS color-mix(in srgb, ...))
// ---------------------------------------------------------------------------
function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function mixHex(a, b, weightA) {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  const ch = (i) => Math.round(ca[i] * weightA + cb[i] * (1 - weightA)).toString(16).padStart(2, '0');
  return `#${ch(0)}${ch(1)}${ch(2)}`;
}

// ---------------------------------------------------------------------------
// Build dense, exact keyframes for moving tail & head polygons during pull-in
// ---------------------------------------------------------------------------
function buildPullEndKeyframes(which) {
  // which === 'tail' -> s(k) = FROM_END * k, facing forward along path
  // which === 'head' -> s(k) = TOTAL_LEN - (TOTAL_LEN - TO_END) * k, facing forward along path
  const isTail = which === 'tail';
  const sOf = (k) => (isTail ? FROM_END * k : TOTAL_LEN - (TOTAL_LEN - TO_END) * k);

  // Collect interesting u in [0, 1] (where k = u^2): regular grid + exact corner crossings.
  const us = new Set([0, 1]);
  const SAMPLES = 48;
  for (let i = 1; i < SAMPLES; i++) us.add(i / SAMPLES);

  // Add tight brackets around each vertex the end crosses so 90° turns stay crisp and never cut corners
  const EPS_U = 0.004;
  for (let i = 1; i < AT.length - 1; i++) {
    const s = AT[i];
    const k = isTail ? s / FROM_END : (TOTAL_LEN - s) / (TOTAL_LEN - TO_END);
    if (k > 0.0001 && k < 0.9999) {
      const u = Math.sqrt(k);
      us.add(Math.max(0, u - EPS_U));
      us.add(u);
      us.add(Math.min(1, u + EPS_U));
    }
  }
  const sorted = [...us].sort((a, b) => a - b);

  // Unwrap angles continuously so CSS never rotates 270° instead of 90°
  let prevDeg = null;
  const frames = [];
  for (const u of sorted) {
    const k = u * u;
    const s = sOf(k);
    // Slightly bias right at vertex crossings to match the incoming/outgoing segment cleanly
    const probe = isTail ? Math.min(s + 0.01, TOTAL_LEN - 0.01) : Math.max(s - 0.01, 0.01);
    const p = pathAt(s);
    const dir = pathAt(probe);
    let deg = (dir.ang * 180) / Math.PI;
    if (prevDeg !== null) {
      while (deg - prevDeg > 180) deg -= 360;
      while (deg - prevDeg < -180) deg += 360;
    }
    prevDeg = deg;
    const tSec = T.pullStart + u * (T.pullEnd - T.pullStart);
    frames.push(`  ${pct(tSec)} { transform: translate(${fmt(p.x)}px, ${fmt(p.y)}px) rotate(${fmt(deg)}deg); }`);
  }
  return frames.join('\n');
}

// ---------------------------------------------------------------------------
// Polygon definitions in local coordinates (origin = attachment tip, facing +x)
// Exact offsets from src/render.ts lines 606-607
// ---------------------------------------------------------------------------
const TAIL_POLY_PTS = '20,0 6,24 -22,24 -10,0 -22,-24 6,-24';
const HEAD_POLY_PTS = '32,0 -2,29 -2,-29';

const FULL_PATH_D = FULL_PTS.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join('');
const DRAW_PATH_D = TILE_PTS.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join('');

// Static end stubs (exact coordinates from src/render.ts endMarker)
const TAIL_STUB_D = `M${TILE_PTS[0][0]} ${TILE_PTS[0][1]}L${TAIL_TIP[0]} ${TAIL_TIP[1]}`;
const HEAD_STUB_D = `M${TILE_PTS[TILE_PTS.length - 1][0]} ${TILE_PTS[TILE_PTS.length - 1][1]}L${HEAD_TIP[0]} ${HEAD_TIP[1]}`;

// ---------------------------------------------------------------------------
// SVG generator for a given theme ('light' | 'dark')
// ---------------------------------------------------------------------------
export function buildSvg(scheme = 'light') {
  const c = THEMES[scheme];
  const tileSolved = mixHex(c.gold, c.tile, 0.4);
  const gridSolved = mixHex(c.goldEdge, c.gridLine, 0.45);
  const wallSolved = mixHex(c.goldEdge, c.wall, 0.45);

  // Tight, balanced viewBox: board is x:64..464, y:64..364; arrows reach x:3..527;
  // check mark + spin stays comfortably inside y:44..384.
  const vbX = -16;
  const vbY = 26;
  const vbW = 560;
  const vbH = 376;

  // Checkerboard tiles
  const tiles = [];
  for (let r = 0; r < H; r++) {
    for (let col = 0; col < W; col++) {
      const alt = (r + col) % 2 === 1;
      tiles.push(
        `    <rect class="tile${alt ? ' alt' : ''}" x="${PAD + col * CELL}" y="${PAD + r * CELL}" width="${CELL}" height="${CELL}"/>`,
      );
    }
  }

  // Grid lines
  const gridLines = [];
  for (let col = 1; col < W; col++) {
    const x = PAD + col * CELL;
    gridLines.push(`    <line class="grid-line" x1="${x}" y1="${PAD}" x2="${x}" y2="${PAD + GRID_H}"/>`);
  }
  for (let r = 1; r < H; r++) {
    const y = PAD + r * CELL;
    gridLines.push(`    <line class="grid-line" x1="${PAD}" y1="${y}" x2="${PAD + GRID_W}" y2="${y}"/>`);
  }

  // Vertical wall between (1,2) and (1,3): col boundary 2, row 0
  const wallX = PAD + 2 * CELL;
  const wallY1 = PAD;
  const wallY2 = PAD + CELL;

  const dur = `${TOTAL_SEC}s`;
  const pullTailFrames = buildPullEndKeyframes('tail');
  const pullHeadFrames = buildPullEndKeyframes('head');

  const css = `
  svg { display: block; }
  .bg { fill: ${c.bg}; }

  .tile {
    fill: ${c.tile};
    animation: tile-tint ${dur} linear infinite;
  }
  .tile.alt {
    fill: ${c.tileAlt};
    animation: tile-alt-tint ${dur} linear infinite;
  }
  .grid-line {
    stroke: ${c.gridLine};
    stroke-width: 2;
    animation: grid-tint ${dur} linear infinite;
  }
  .wall {
    stroke: ${c.wall};
    stroke-width: 12;
    stroke-linecap: round;
    animation: wall-tint ${dur} linear infinite;
  }
  .outer {
    fill: none;
    stroke: ${c.wall};
    stroke-width: 8;
    animation: wall-tint ${dur} linear infinite;
  }

  .seg-edge {
    fill: none;
    stroke-width: 28;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .seg {
    fill: none;
    stroke-width: 22;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .head-edge {
    stroke-width: 10;
    stroke-linejoin: round;
  }
  .head-fill {
    stroke-width: 4;
    stroke-linejoin: round;
  }

  /* Gold colours for pull-in and spin layers */
  .gold-edge { stroke: ${c.goldEdge}; fill: ${c.goldEdge}; }
  .gold-fill { stroke: ${c.gold}; fill: ${c.gold}; }
  .gold-line-edge { stroke: ${c.goldEdge}; }
  .gold-line-fill { stroke: ${c.gold}; }

  /* Phase 1-2: purple static stubs and smoothly growing path */
  .static-layer {
    animation: static-vis ${dur} step-end infinite;
  }
  .stubs-fade {
    animation: stubs-in ${dur} ease-out infinite;
  }
  .purple-line-edge { stroke: ${c.pathEdge}; }
  .purple-line-fill { stroke: ${c.path}; }
  .purple-poly-edge { fill: ${c.pathEdge}; stroke: ${c.pathEdge}; }
  .purple-poly-fill { fill: ${c.path}; stroke: ${c.path}; }

  .draw-vis {
    animation: draw-vis ${dur} step-end infinite;
  }
  .draw-stroke {
    stroke-dasharray: ${DRAW_LEN};
    stroke-dashoffset: ${DRAW_LEN};
    animation: draw-progress ${dur} step-end infinite;
  }

  /* Phase 3-4: gold solved arrow (holds 300ms, then pulls in along the solution path) */
  .pull-layer {
    opacity: 0;
    animation: pull-vis ${dur} step-end infinite;
  }
  .pull-body {
    stroke-dasharray: ${TOTAL_LEN} 2000;
    stroke-dashoffset: 0;
    animation: pull-body ${dur} linear infinite;
  }
  .pull-tail {
    transform-origin: 0px 0px;
    transform: translate(${TAIL_TIP[0]}px, ${TAIL_TIP[1]}px) rotate(0deg);
    animation: pull-tail ${dur} linear infinite;
  }
  .pull-head {
    transform-origin: 0px 0px;
    transform: translate(${HEAD_TIP[0]}px, ${HEAD_TIP[1]}px) rotate(0deg);
    animation: pull-head ${dur} linear infinite;
  }

  /* Phase 5-7: spinning arrow into settled check mark and smooth dissolve on restart */
  .spin-layer {
    opacity: 0;
    animation: spin-vis ${dur} step-end infinite;
  }
  .spin-fade {
    transform-origin: ${fmt(CHECK_V[0])}px ${fmt(CHECK_V[1])}px;
    animation: spin-fade ${dur} ease-in-out infinite;
  }
  .spin-pos {
    transform-origin: 0px 0px;
    transform: translate(${fmt(C0[0])}px, ${fmt(C0[1])}px);
    animation: spin-pos ${dur} linear infinite;
  }
  .spin-rot {
    transform-origin: 0px 0px;
    transform: rotate(${fmt(SPIN_TOTAL_DEG)}deg);
    animation: spin-rot ${dur} linear infinite;
  }
  .spin-v {
    transform-origin: 0px 0px;
    transform: translate(${fmt(V_LOCAL_0[0])}px, ${fmt(V_LOCAL_0[1])}px);
    animation: spin-v ${dur} linear infinite;
  }
  .spin-head-arm {
    stroke-dasharray: ${CHECK_LONG};
    stroke-dashoffset: ${CHECK_LONG - HEAD_ARM};
    animation: spin-head-arm ${dur} linear infinite;
  }
  .spin-head-poly {
    transform-origin: 0px 0px;
    transform: translate(${HEAD_ARM}px, 0px);
    animation: spin-head-poly ${dur} linear infinite;
  }
  .spin-tail-rot {
    transform-origin: 0px 0px;
    transform: rotate(${fmt(TAIL_DIR_0_DEG)}deg);
    animation: spin-tail-rot ${dur} linear infinite;
  }
  .spin-tail-arm {
    stroke-dasharray: ${CHECK_SHORT};
    stroke-dashoffset: ${CHECK_SHORT - TAIL_ARM};
    animation: spin-tail-arm ${dur} linear infinite;
  }
  .spin-tail-poly {
    transform-origin: 0px 0px;
    transform: translate(${TAIL_ARM}px, 0px) rotate(180deg);
    animation: spin-tail-poly ${dur} linear infinite;
  }

  /* ---- Board celebration tint and smooth reset ---- */
  @keyframes tile-tint {
    0%, ${pct(T.pullEnd)} { fill: ${c.tile}; animation-timing-function: ${EASE_SPIN}; }
    ${pct(T.spinEnd)}, ${pct(T.boardResetStart)} { fill: ${tileSolved}; animation-timing-function: ease-in-out; }
    ${pct(T.boardResetEnd)}, 100% { fill: ${c.tile}; }
  }
  @keyframes tile-alt-tint {
    0%, ${pct(T.pullEnd)} { fill: ${c.tileAlt}; animation-timing-function: ${EASE_SPIN}; }
    ${pct(T.spinEnd)}, ${pct(T.boardResetStart)} { fill: ${tileSolved}; animation-timing-function: ease-in-out; }
    ${pct(T.boardResetEnd)}, 100% { fill: ${c.tileAlt}; }
  }
  @keyframes grid-tint {
    0%, ${pct(T.pullEnd)} { stroke: ${c.gridLine}; animation-timing-function: ${EASE_SPIN}; }
    ${pct(T.spinEnd)}, ${pct(T.boardResetStart)} { stroke: ${gridSolved}; animation-timing-function: ease-in-out; }
    ${pct(T.boardResetEnd)}, 100% { stroke: ${c.gridLine}; }
  }
  @keyframes wall-tint {
    0%, ${pct(T.pullEnd)} { stroke: ${c.wall}; animation-timing-function: ${EASE_SPIN}; }
    ${pct(T.spinEnd)}, ${pct(T.boardResetStart)} { stroke: ${wallSolved}; animation-timing-function: ease-in-out; }
    ${pct(T.boardResetEnd)}, 100% { stroke: ${c.wall}; }
  }

  /* ---- Visibility switches ---- */
  @keyframes static-vis {
    0% { opacity: 1; }
    ${pct(T.drawEnd)} { opacity: 0; }
    ${pct(T.stubsInStart)} { opacity: 1; }
    100% { opacity: 1; }
  }
  @keyframes stubs-in {
    0%, ${pct(T.drawEnd)} { opacity: 1; }
    ${pct(T.stubsInStart)} { opacity: 0; animation-timing-function: ease-out; }
    ${pct(T.stubsInEnd)}, 100% { opacity: 1; }
  }
  @keyframes draw-vis {
    0% { opacity: 0; }
    ${pct(T.leadEnd)} { opacity: 1; }
    ${pct(T.drawEnd)} { opacity: 0; }
    100% { opacity: 0; }
  }

  /* ---- Phase 2: segment-by-segment path drawing (110ms per tile) ---- */
  @keyframes draw-progress {
    0% { stroke-dashoffset: ${DRAW_LEN}; }
${Array.from({ length: SEG_COUNT - 1 }, (_, i) => `    ${pct(T.leadEnd + i * TILE_SEC)} { stroke-dashoffset: ${DRAW_LEN - (i + 1) * CELL}; }`).join('\n')}
    ${pct(T.drawEnd)}, 100% { stroke-dashoffset: 0; }
  }

  /* ---- Phase 3-4: gold solved hold and pull-in ---- */
  @keyframes pull-vis {
    0% { opacity: 0; }
    ${pct(T.drawEnd)} { opacity: 1; }
    ${pct(T.pullEnd)} { opacity: 0; }
    100% { opacity: 0; }
  }
  @keyframes pull-body {
    0%, ${pct(T.pullStart)} {
      stroke-dasharray: ${TOTAL_LEN} 2000;
      stroke-dashoffset: 0;
      animation-timing-function: ${EASE_PULL};
    }
    ${pct(T.pullEnd)}, 100% {
      stroke-dasharray: ${SPAN_END} 2000;
      stroke-dashoffset: ${-FROM_END};
    }
  }
  @keyframes pull-tail {
    0% { transform: translate(${TAIL_TIP[0]}px, ${TAIL_TIP[1]}px) rotate(0deg); }
${pullTailFrames}
    100% { transform: translate(${PIVOT_PT[0]}px, ${PIVOT_PT[1] - TAIL_ARM}px) rotate(90deg); }
  }
  @keyframes pull-head {
    0% { transform: translate(${HEAD_TIP[0]}px, ${HEAD_TIP[1]}px) rotate(0deg); }
${pullHeadFrames}
    100% { transform: translate(${PIVOT_PT[0] + HEAD_ARM}px, ${PIVOT_PT[1]}px) rotate(0deg); }
  }

  /* ---- Phase 5-7: spin into check mark and gentle dissolve on restart ---- */
  @keyframes spin-vis {
    0% { opacity: 0; }
    ${pct(T.pullEnd)} { opacity: 1; }
    ${pct(T.checkFadeEnd + 0.02)} { opacity: 0; }
    100% { opacity: 0; }
  }
  @keyframes spin-fade {
    0%, ${pct(T.holdEnd)} { opacity: 1; transform: scale(1); }
    ${pct(T.checkFadeEnd)}, 100% { opacity: 0; transform: scale(0.86); }
  }
  @keyframes spin-pos {
    0%, ${pct(T.pullEnd)} { transform: translate(${fmt(C0[0])}px, ${fmt(C0[1])}px); animation-timing-function: ${EASE_SPIN}; }
    ${pct(T.spinEnd)}, 100% { transform: translate(${fmt(C1[0])}px, ${fmt(C1[1])}px); }
  }
  @keyframes spin-rot {
    0%, ${pct(T.pullEnd)} { transform: rotate(${fmt(SPIN_TOTAL_DEG)}deg); animation-timing-function: ${EASE_SPIN}; }
    ${pct(T.spinEnd)}, 100% { transform: rotate(0deg); }
  }
  @keyframes spin-v {
    0%, ${pct(T.pullEnd)} { transform: translate(${fmt(V_LOCAL_0[0])}px, ${fmt(V_LOCAL_0[1])}px); animation-timing-function: ${EASE_SPIN}; }
    ${pct(T.spinEnd)}, 100% { transform: translate(${fmt(V_LOCAL_1[0])}px, ${fmt(V_LOCAL_1[1])}px); }
  }
  @keyframes spin-head-arm {
    0%, ${pct(T.pullEnd)} { stroke-dashoffset: ${CHECK_LONG - HEAD_ARM}; animation-timing-function: ${EASE_SPIN}; }
    ${pct(T.spinEnd)}, 100% { stroke-dashoffset: 0; }
  }
  @keyframes spin-head-poly {
    0%, ${pct(T.pullEnd)} { transform: translate(${HEAD_ARM}px, 0px); animation-timing-function: ${EASE_SPIN}; }
    ${pct(T.spinEnd)}, 100% { transform: translate(${CHECK_LONG}px, 0px); }
  }
  @keyframes spin-tail-rot {
    0%, ${pct(T.pullEnd)} { transform: rotate(${fmt(TAIL_DIR_0_DEG)}deg); animation-timing-function: ${EASE_SPIN}; }
    ${pct(T.spinEnd)}, 100% { transform: rotate(${fmt(TAIL_DIR_1_DEG)}deg); }
  }
  @keyframes spin-tail-arm {
    0%, ${pct(T.pullEnd)} { stroke-dashoffset: ${CHECK_SHORT - TAIL_ARM}; animation-timing-function: ${EASE_SPIN}; }
    ${pct(T.spinEnd)}, 100% { stroke-dashoffset: 0; }
  }
  @keyframes spin-tail-poly {
    0%, ${pct(T.pullEnd)} { transform: translate(${TAIL_ARM}px, 0px) rotate(180deg); animation-timing-function: ${EASE_SPIN}; }
    ${pct(T.spinEnd)}, 100% { transform: translate(${CHECK_SHORT}px, 0px) rotate(180deg); }
  }
`;

  // Spin arm SVG snippet builder (outline pass vs fill pass)
  const spinPass = (isEdge) => {
    const lineCls = isEdge ? 'seg-edge gold-line-edge' : 'seg gold-line-fill';
    const polyCls = isEdge ? 'head-edge gold-edge' : 'head-fill gold-fill';
    return `          <g transform="rotate(${fmt(ALIGN_DEG)})">
            <path class="${lineCls} spin-head-arm" d="M0 0L${CHECK_LONG} 0"/>
            <polygon class="${polyCls} spin-head-poly" points="${HEAD_POLY_PTS}"/>
          </g>
          <g class="spin-tail-rot">
            <path class="${lineCls} spin-tail-arm" d="M0 0L${CHECK_SHORT} 0"/>
            <polygon class="${polyCls} spin-tail-poly" points="${TAIL_POLY_PTS}"/>
          </g>`;
  };

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vbX} ${vbY} ${vbW} ${vbH}" width="${vbW}" height="${vbH}" role="img" aria-label="Solving a Bendy Arrow level: the path is drawn from tail to head, then the arrow pulls in and spins into a check mark">
  <style><![CDATA[${css}]]></style>
  <defs>
    <clipPath id="grid-clip"><rect x="${PAD}" y="${PAD}" width="${GRID_W}" height="${GRID_H}"/></clipPath>
  </defs>
  <rect class="bg" x="${vbX}" y="${vbY}" width="${vbW}" height="${vbH}"/>
  <g class="tiles">
${tiles.join('\n')}
  </g>
  <g class="grid">
${gridLines.join('\n')}
  </g>
  <g class="walls" clip-path="url(#grid-clip)">
    <line class="wall" x1="${wallX}" y1="${wallY1}" x2="${wallX}" y2="${wallY2}"/>
  </g>
  <rect class="outer" x="${PAD}" y="${PAD}" width="${GRID_W}" height="${GRID_H}" rx="4"/>

  <!-- Phases 1–2: purple end stubs and smoothly drawn solution path -->
  <g class="static-layer">
    <g class="stubs-fade">
      <path class="seg-edge purple-line-edge" d="${TAIL_STUB_D}"/>
      <polygon class="head-edge purple-poly-edge" transform="translate(${TAIL_TIP[0]} ${TAIL_TIP[1]})" points="${TAIL_POLY_PTS}"/>
      <path class="seg-edge purple-line-edge" d="${HEAD_STUB_D}"/>
      <polygon class="head-edge purple-poly-edge" transform="translate(${HEAD_TIP[0]} ${HEAD_TIP[1]})" points="${HEAD_POLY_PTS}"/>
      <g class="draw-vis">
        <path class="seg-edge purple-line-edge draw-stroke" d="${DRAW_PATH_D}"/>
        <path class="seg purple-line-fill draw-stroke" d="${DRAW_PATH_D}"/>
      </g>
      <path class="seg purple-line-fill" d="${TAIL_STUB_D}"/>
      <polygon class="head-fill purple-poly-fill" transform="translate(${TAIL_TIP[0]} ${TAIL_TIP[1]})" points="${TAIL_POLY_PTS}"/>
      <path class="seg purple-line-fill" d="${HEAD_STUB_D}"/>
      <polygon class="head-fill purple-poly-fill" transform="translate(${HEAD_TIP[0]} ${HEAD_TIP[1]})" points="${HEAD_POLY_PTS}"/>
    </g>
  </g>

  <!-- Phases 3–4: solved gold arrow holds briefly, then pulls in toward the pivot corner -->
  <g class="pull-layer">
    <path class="seg-edge gold-line-edge pull-body" d="${FULL_PATH_D}"/>
    <polygon class="head-edge gold-edge pull-tail" points="${TAIL_POLY_PTS}"/>
    <polygon class="head-edge gold-edge pull-head" points="${HEAD_POLY_PTS}"/>
    <path class="seg gold-line-fill pull-body" d="${FULL_PATH_D}"/>
    <polygon class="head-fill gold-fill pull-tail" points="${TAIL_POLY_PTS}"/>
    <polygon class="head-fill gold-fill pull-head" points="${HEAD_POLY_PTS}"/>
  </g>

  <!-- Phases 5–7: arrow spins into check mark, holds, then dissolves smoothly -->
  <g class="spin-layer">
    <g class="spin-fade">
      <g class="spin-pos">
        <g class="spin-rot">
          <g class="spin-v">
${spinPass(true)}
${spinPass(false)}
          </g>
        </g>
      </g>
    </g>
  </g>
</svg>
`;
}

// ---------------------------------------------------------------------------
// CLI entry point
// ---------------------------------------------------------------------------
const args = process.argv.slice(2);
const previewIdx = args.indexOf('--preview');

const outDir = path.join(ROOT, 'docs');
fs.mkdirSync(outDir, { recursive: true });
for (const scheme of ['light', 'dark']) {
  const svg = buildSvg(scheme);
  const outPath = path.join(outDir, `solve-${scheme}.svg`);
  fs.writeFileSync(outPath, svg, 'utf8');
  console.log(`Wrote ${path.relative(ROOT, outPath)} (${(Buffer.byteLength(svg) / 1024).toFixed(1)} KB)`);
}

if (previewIdx >= 0) {
  const previewPath = args[previewIdx + 1] ?? path.join(ROOT, 'research/out/demo-preview.html');
  fs.mkdirSync(path.dirname(previewPath), { recursive: true });
  const lightSvg = buildSvg('light');
  const darkSvg = buildSvg('dark');
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Bendy Arrow Demo Preview</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 24px; background: #e5e7eb; color: #111827; display: flex; flex-direction: column; gap: 24px; align-items: center; }
  .row { display: flex; gap: 24px; flex-wrap: wrap; justify-content: center; }
  .card { background: #fff; padding: 16px; border-radius: 16px; box-shadow: 0 4px 20px rgba(0,0,0,0.08); }
  .card.dark { background: #0d1117; color: #e6edf3; }
  .controls { display: flex; gap: 12px; align-items: center; background: #fff; padding: 10px 16px; border-radius: 12px; }
  button { padding: 6px 12px; border-radius: 8px; border: 1px solid #d1d5db; background: #f9fafb; cursor: pointer; }
  input[type=range] { width: 320px; }
</style>
</head>
<body>
  <div class="controls">
    <button id="toggle">Pause</button>
    <input id="scrub" type="range" min="0" max="${TOTAL_SEC}" step="0.01" value="0" />
    <span id="time">0.00s / ${TOTAL_SEC.toFixed(2)}s</span>
  </div>
  <div class="row">
    <div class="card">${lightSvg}</div>
    <div class="card dark">${darkSvg}</div>
  </div>
  <script>
    const svgs = [...document.querySelectorAll('svg')];
    const anims = () => svgs.flatMap((s) => s.getAnimations({ subtree: true }));
    const btn = document.getElementById('toggle');
    const scrub = document.getElementById('scrub');
    const timeEl = document.getElementById('time');
    let paused = false;
    btn.onclick = () => {
      paused = !paused;
      for (const a of anims()) paused ? a.pause() : a.play();
      btn.textContent = paused ? 'Play' : 'Pause';
    };
    scrub.oninput = () => {
      const ms = Number(scrub.value) * 1000;
      for (const a of anims()) { a.pause(); a.currentTime = ms; }
      paused = true;
      btn.textContent = 'Play';
      timeEl.textContent = Number(scrub.value).toFixed(2) + 's / ${TOTAL_SEC.toFixed(2)}s';
    };
    setInterval(() => {
      if (paused) return;
      const a = anims()[0];
      if (!a || a.currentTime == null) return;
      const s = ((a.currentTime / 1000) % ${TOTAL_SEC});
      scrub.value = s.toFixed(2);
      timeEl.textContent = s.toFixed(2) + 's / ${TOTAL_SEC.toFixed(2)}s';
    }, 50);
  </script>
</body>
</html>`;
  fs.writeFileSync(previewPath, html, 'utf8');
  console.log(`Wrote preview ${previewPath}`);
}
