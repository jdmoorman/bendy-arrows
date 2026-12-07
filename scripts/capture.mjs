/**
 * Records a level being solved in the real app, as an animated WebP of the board for the README.
 * The mouse drags the solution's lines like a player's finger, so the drawing and the win
 * animation are the game's own. Uses the installed Google Chrome (no browser download).
 *
 * The lines go in the order the hints would give them (a drag for each hint's lines), or with
 * --path in one drag from the tail to the head.
 *
 * The page's clock is the script's: it moves time on a step at a time and screenshots each, so
 * no frame is missed however slow the screenshots; BLUR steps are blended into each 50 fps frame,
 * which gives fast motion a little blur.
 *
 *   npm run dev            (in another terminal)
 *   npm run capture             (light and dark, as WebP and GIF, into research/out/)
 *   npm run capture light       (just the one)
 *   npm run capture -- --path   (tail to head)
 *
 * Set URL to use another server (default http://localhost:5173/).
 */
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import sharp from 'sharp';

const BASE = process.env.URL ?? 'http://localhost:5173/';
const CODE = 'BwMVqNVA';
/** The solution, tail to head: tiles as (row, column) from 1 at the top left. */
const PATH = [
  [3, 1], [2, 1], [1, 1], [1, 2], [2, 2], [3, 2], [3, 3], [3, 4], [2, 4], [2, 3], [1, 3], [1, 4],
];
/** A phone, upright. */
const VIEWPORT = { width: 390, height: 844 };
const SCALE = 2;
/** Shots blended into each output frame, for motion blur. */
const BLUR = 4;
/** Time per tile of the drag. */
const TILE_MS = 110;
/** In hint order, the pause between one hint's lines and the next's. */
const GAP_MS = 250;
/** Still frames before the drag and after the check mark lands. */
const LEAD_MS = 600;
const HOLD_MS = 1200;
/** The most the win animation can run (play.ts: a 300 ms delay, the pull, then 1.3 s of spin); it stops once done. */
const SETTLE_MS = 4500;
/** Output frame length: 50 fps, the shortest every player shows at its real length. */
const FRAME_MS = 20;
const OUT = 'research/out';
/** Pixels kept past the farthest any frame reaches, top and bottom (at SCALE). */
const TRIM_PAD = 16;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function capture(browser, scheme) {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: SCALE, colorScheme: scheme });
  // A clock the script turns: once frozen, performance.now stands still and animation frames
  // wait, until __step moves time on and runs them. So no frame is missed, however long each
  // screenshot takes.
  await context.addInitScript(() => {
    const now = performance.now.bind(performance);
    const raf = window.requestAnimationFrame.bind(window);
    let frozen = null;
    let queue = [];
    performance.now = () => frozen ?? now();
    window.requestAnimationFrame = (cb) => {
      if (frozen === null) return raf(cb);
      queue.push(cb);
      return -queue.length;
    };
    window.__freeze = () => {
      frozen = now();
    };
    window.__step = (ms) => {
      frozen += ms;
      const run = queue;
      queue = [];
      for (const cb of run) cb(frozen);
      return queue.length;
    };
  });
  const page = await context.newPage();
  await page.goto(`${BASE}#p=${CODE}`);
  await page.waitForSelector('.play-view svg.board .tile');
  await sleep(500);

  // The drags, as tiles (row, column from 1), and the board's box (with its arrows) on screen,
  // from the board's own transform.
  const { drags, box } = await page.evaluate(
    async ({ path, code, byHints }) => {
      let drags = [path];
      if (byHints) {
        // The hints from an empty board: each one's new lines as a run of tiles, starting at the
        // end with fewer lines already, so the drag draws rather than erases.
        const { findHint } = await import('/src/logic.ts');
        const { decodePuzzle } = await import('/src/codec.ts');
        const { edgeCells } = await import('/src/model.ts');
        const p = decodePuzzle(code);
        const state = { segments: new Set(), xs: new Set() };
        const degree = (c) => [...state.segments].filter((e) => edgeCells(p, e).includes(c)).length;
        drags = [];
        for (;;) {
          const h = findHint(p, state);
          if (h.kind !== 'deduction') {
            if (h.kind !== 'solved') throw new Error(`hints stop: ${h.text}`);
            break;
          }
          const fresh = h.deduction.segments.filter((e) => !state.segments.has(e)).map((e) => edgeCells(p, e));
          const runs = [];
          while (fresh.length) {
            const count = (c) => fresh.filter((l) => l.includes(c)).length;
            // A run's end: a tile on just one of the lines left.
            let ends = fresh.flat().filter((c) => count(c) === 1);
            ends.sort((a, b) => degree(a) - degree(b));
            let cur = ends[0] ?? fresh[0][0];
            const run = [cur];
            for (let i; (i = fresh.findIndex((l) => l.includes(cur))) >= 0; ) {
              cur = fresh.splice(i, 1)[0].find((c) => c !== cur);
              run.push(cur);
            }
            runs.push(run);
          }
          for (const e of h.deduction.segments) state.segments.add(e);
          for (const e of h.deduction.xs) state.xs.add(e);
          drags.push(...runs.map((run) => run.map((c) => [Math.floor(c / p.w) + 1, (c % p.w) + 1])));
        }
      }
      const svg = document.querySelector('.play-view svg.board');
      const pad = Number(svg.dataset.pad);
      const cell = 100;
      const m = svg.getScreenCTM();
      const pt = (x, y) => new DOMPoint(x, y).matrixTransform(m);
      const toScreen = ([r, c]) => {
        const q = pt(pad + (c - 1 + 0.5) * cell, pad + (r - 1 + 0.5) * cell);
        return [q.x, q.y];
      };
      const vb = svg.viewBox.baseVal;
      const a = pt(vb.x, vb.y);
      const b = pt(vb.x + vb.width, vb.y + vb.height);
      return { drags: drags.map((d) => d.map(toScreen)), box: { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y } };
    },
    { path: PATH, code: CODE, byHints: BY_HINTS },
  );
  const margin = 8;
  const clip = { x: box.x - margin, y: box.y - margin, width: box.width + 2 * margin, height: box.height + 2 * margin };

  // Time runs in steps of FRAME_MS / BLUR; each output frame is the average of BLUR shots.
  await page.evaluate(() => window.__freeze());
  const step = FRAME_MS / BLUR;
  const shots = [];
  const shoot = async () => shots.push(await page.screenshot({ clip, type: 'png', scale: 'device', animations: 'allow', caret: 'initial' }));
  const tick = async () => {
    const pending = await page.evaluate((ms) => window.__step(ms), step);
    await shoot();
    return pending;
  };
  await shoot();

  // The drags, TILE_MS a tile, GAP_MS between them.
  for (const [k, points] of drags.entries()) {
    if (k) for (let t = 0; t < GAP_MS; t += step) await tick();
    await page.mouse.move(...points[0]);
    await page.mouse.down();
    for (let i = 1; i < points.length; i++) {
      const [x0, y0] = points[i - 1];
      const [x1, y1] = points[i];
      const n = Math.round(TILE_MS / step);
      for (let s = 1; s <= n; s++) {
        await page.mouse.move(x0 + ((x1 - x0) * s) / n, y0 + ((y1 - y0) * s) / n);
        await tick();
      }
    }
    await page.mouse.up();
  }
  // Then the win animation, until it stops asking for frames.
  for (let t = 0; t < SETTLE_MS; t += step) {
    const pending = await tick();
    if (!pending && t > 500) break;
  }
  await context.close();

  const meta = await sharp(shots[0]).metadata();
  const [width, height] = [meta.width, meta.height];
  const raw = await Promise.all(shots.map((b) => sharp(b).removeAlpha().raw().toBuffer()));
  // The first shot is held as the lead; then every BLUR shots make a frame, runs of the same
  // picture merged into one.
  const out = [raw[0]];
  const delay = [LEAD_MS];
  for (let i = 1; i + BLUR <= raw.length; i += BLUR) {
    const batch = raw.slice(i, i + BLUR);
    const px = Buffer.alloc(batch[0].length);
    for (let j = 0; j < px.length; j++) {
      let sum = 0;
      for (const b of batch) sum += b[j];
      px[j] = Math.round(sum / batch.length);
    }
    if (px.equals(out[out.length - 1])) delay[delay.length - 1] += FRAME_MS;
    else {
      out.push(px);
      delay.push(FRAME_MS);
    }
  }
  delay[delay.length - 1] = HOLD_MS;
  // Top and bottom trimmed the same, to TRIM_PAD past the rows anything ever reaches (the board,
  // its arrows, the check mark's tips as it spins), so the board stays centred.
  const bg = out[0].subarray(0, 3);
  const used = (row) => {
    for (const px of out)
      for (let i = row * width * 3; i < (row + 1) * width * 3; i += 3)
        if (Math.abs(px[i] - bg[0]) + Math.abs(px[i + 1] - bg[1]) + Math.abs(px[i + 2] - bg[2]) > 12) return true;
    return false;
  };
  let top = 0;
  while (top < height / 2 && !used(top)) top++;
  let bottom = height - 1;
  while (bottom > height / 2 && !used(bottom)) bottom--;
  const trim = Math.max(0, Math.min(top, height - 1 - bottom) - TRIM_PAD);
  const frameHeight = height - 2 * trim;
  const cropped = await Promise.all(
    out.map((px) => sharp(px, { raw: { width, height, channels: 3 } }).extract({ left: 0, top: trim, width, height: frameHeight }).png().toBuffer()),
  );
  const file = `${OUT}/solve-${scheme}`;
  // Lossless: lossy WebP streaks the flat colours as the frames change.
  await sharp(cropped, { join: { animated: true } }).webp({ delay, loop: 0, lossless: true, effort: 6 }).toFile(`${file}.webp`);
  // GIF times frames in hundredths of a second, so round the running total, not each frame, to
  // keep it in step with the clock.
  let total = 0;
  const gifDelay = delay.map((d) => {
    const before = Math.round(total / 10) * 10;
    total += d;
    return Math.round(total / 10) * 10 - before;
  });
  await sharp(cropped, { join: { animated: true } }).gif({ delay: gifDelay, loop: 0, effort: 10, dither: 0 }).toFile(`${file}.gif`);
  console.log(`${file}.webp/.gif: ${shots.length} shots, ${out.length} frames, ${width}×${frameHeight}, ${(delay.reduce((a, b) => a + b, 0) / 1000).toFixed(1)} s`);
}

const args = process.argv.slice(2);
const BY_HINTS = !args.includes('--path');
const schemes = args.filter((a) => !a.startsWith('--'));
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
try {
  for (const scheme of schemes.length ? schemes : ['light', 'dark']) await capture(browser, scheme);
} finally {
  await browser.close();
}
