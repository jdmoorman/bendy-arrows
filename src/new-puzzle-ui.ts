import type { Place } from './build';
import { decodePuzzle, encodePuzzle } from './codec';
import { checkBoardInBackground, generateInBackground, type GeneratorRun } from './generator-client';
import type { Near } from './generator.worker';
import { randomSeed } from './generator';
import { DIFFICULTIES, DIFFICULTY_NAMES, type Difficulty } from './difficulty';
import { ICONS } from './icons';
import type { Puzzle } from './model';
import type { Storage } from './storage';
import { el, openSheet } from './ui';

export interface NewPuzzleContext {
  storage: Storage;
  /** The puzzle being edited: the blank grid starts at its size, and Magic builds on it. */
  current: Puzzle;
  onBlank(w: number, h: number): void;
  /** `wanted`: the difficulties asked for. */
  onGenerated(p: Puzzle, info: { seed: number; difficulty: Difficulty; wanted: Difficulty[] }): void;
}

/** The difficulties as players see them on level cards (see difficulty.ts). */
const DIFFS: [Difficulty, string][] = DIFFICULTIES.map((d) => [d, DIFFICULTY_NAMES[d]]);
const PLACES: [Place, string][] = [
  ['black', 'Tiles'],
  ['walls', 'Walls'],
  ['both', 'Both'],
];

/** The last-used options (the size comes from the sheet's size picker). */
type Saved = { target: Difficulty; place: Place };

function savedOptions(storage: Storage): Saved {
  const o = storage.loadGeneratorOptions() ?? {};
  const oneOf = <T extends string>(v: unknown, list: [T, string][], d: T): T => (list.some(([k]) => k === v) ? (v as T) : d);
  return {
    target: oneOf(o.target, DIFFS, 'easy'),
    place: oneOf(o.place, PLACES, 'black'),
  };
}

/** A row of mutually exclusive buttons. */
function segmented<T extends string>(label: string, options: [T, string][], value: T, onChange: (v: T) => void): HTMLElement {
  const group = el('div', 'segmented');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);
  const buttons = options.map(([k, text]) => {
    const b = el('button', 'seg-btn', text);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(k === value));
    b.addEventListener('click', () => {
      for (const x of buttons) x.setAttribute('aria-pressed', String(x === b));
      onChange(k);
    });
    return b;
  });
  group.append(...buttons);
  return group;
}

function sizePicker(w: number, h: number, min: number, max: number, onChange: (w: number, h: number) => void) {
  const opts = Array.from({ length: max - min + 1 }, (_, i) => `<option>${i + min}</option>`).join('');
  const label = el(
    'label',
    'size-picker',
    `<select aria-label="Width">${opts}</select><span aria-hidden="true">×</span><select aria-label="Height">${opts}</select>`,
  );
  const [ws, hs] = label.querySelectorAll('select');
  const set = (a: number, b: number) => {
    ws.value = String(a);
    hs.value = String(b);
  };
  set(w, h);
  const changed = () => onChange(+ws.value, +hs.value);
  ws.addEventListener('change', changed);
  hs.addEventListener('change', changed);
  return { el: label, set };
}

type Sheet = { close(): void };

/** The editor's New puzzle sheet: a blank grid of any size. */
export function openNewPuzzleSheet(ctx: NewPuzzleContext): void {
  const body = el('div', 'sheet-stack new-puzzle');
  const sheet = openSheet('New puzzle', body);
  const picker = sizePicker(ctx.current.w, ctx.current.h, 1, 30, (w, h) => (size = { w, h }));
  let size = { w: ctx.current.w, h: ctx.current.h };
  const create = el('button', 'btn primary', `${ICONS.plus}<span>Create</span>`);
  create.addEventListener('click', () => {
    ctx.onBlank(size.w, size.h);
    sheet.close();
  });
  const row = el('div', 'sheet-row size-row');
  row.append(el('span', 'field-label', 'Size'), picker.el);
  body.append(row, create);
}

/** The editor's Magic sheet: a puzzle built on the board being edited, keeping its walls and tiles. */
export function openMagicSheet(ctx: NewPuzzleContext): void {
  const body = el('div', 'sheet-stack new-puzzle');
  const sheet = openSheet('Magic', body);
  const g = generatorPane(ctx, sheet);
  sheet.dialog.addEventListener('close', () => g.stop());
  body.append(g.el);
}

/** A random puzzle with the chosen options; `stop` cancels a run under way. */
function generatorPane(ctx: NewPuzzleContext, sheet: Sheet): { el: HTMLElement; stop(): void } {
  const body = el('div', 'sheet-stack');
  let run: GeneratorRun | null = null;

  // --- Options ---
  const o = savedOptions(ctx.storage);
  const save = () => ctx.storage.saveGeneratorOptions(o);
  // --- Built hint by hint ---
  const obstacles = ctx.current.walls.size + ctx.current.blocked.size;
  const ends = ctx.current.endpoints.length;
  // What a build keeps: the board's obstacles and ends.
  const kept = [obstacles ? 'obstacles' : '', ends ? (ends === 1 ? 'end' : 'ends') : ''].filter(Boolean).join(' and ');
  const options = [
    el('p', 'field-label', 'Difficulty'),
    segmented('Difficulty', DIFFS, o.target, (v) => {
      o.target = v;
      save();
    }),
    el('p', 'field-label', 'Puts on'),
    segmented('Puts on', PLACES, o.place, (v) => {
      o.place = v;
      save();
    }),
  ];
  // A one-shot or a classic, as the board is set.
  const builder = ctx.current.oneShot ? ('oneshot' as const) : ('classic' as const);

  const seedInput = el('input', 'text-input seed-input') as HTMLInputElement;
  seedInput.inputMode = 'numeric';
  seedInput.setAttribute('aria-label', 'Seed');
  seedInput.value = String(randomSeed());
  const dice = el('button', 'btn icon-only', ICONS.dice);
  dice.setAttribute('aria-label', 'New random seed');
  dice.addEventListener('click', () => (seedInput.value = String(randomSeed())));
  const seedRow = el('div', 'sheet-row seed-row');
  seedRow.append(seedInput, dice);

  const status = el('p', 'field-label gen-status');
  const genBtn = el('button', 'btn primary', `${ICONS.step}<span>Generate</span>`);

  const cancelBtn = el('button', 'btn hidden', '<span>Cancel</span>');
  // While seeds miss the difficulty, the nearest so far (its line in the status takes it).
  let near: { near: Near; wanted: Difficulty[] } | null = null;
  const genRow = el('div', 'sheet-row');
  genRow.append(cancelBtn, genBtn);

  const busy = (on: boolean) => {
    genBtn.disabled = on;
    cancelBtn.classList.toggle('hidden', !on);
  };
  const keepNear = () => {
    if (!near) return;
    const { near: n, wanted } = near;
    run?.cancel();
    run = null;
    sheet.close();
    ctx.onGenerated(decodePuzzle(n.code), { seed: n.seed, difficulty: n.difficulty, wanted });
  };
  cancelBtn.addEventListener('click', () => {
    run?.cancel();
    run = null;
    busy(false);
    status.textContent = 'Cancelled.';
  });
  genBtn.addEventListener('click', async () => {
    const typed = Number.parseInt(seedInput.value, 10);
    const seed = Number.isFinite(typed) ? Math.abs(typed) : randomSeed();
    seedInput.value = String(seed);
    const wanted = [o.target];
    const request = {
      build: builder,
      w: ctx.current.w,
      h: ctx.current.h,
      target: o.target,
      place: o.place,
      fixed: kept ? encodePuzzle({ ...ctx.current, oneShot: false }) : undefined,
      seed,
    };
    near = null;
    busy(true);
    const spin = '<span class="spinner" aria-hidden="true"></span>';
    status.innerHTML = `${spin} `;
    // The count changes with every seed; the closest line (with its link) only when it does,
    // so a tap on the link isn't lost to a redraw.
    const counter = document.createTextNode('Generating…');
    const nearLine = el('span');
    status.append(counter, nearLine);
    const thisRun = generateInBackground(request, (tried, n) => {
      if (run !== thisRun) return;
      counter.textContent = `Generating… (${tried} seed${tried === 1 ? '' : 's'} tried)`;
      if (n && n.seed !== near?.near.seed) {
        near = { near: n, wanted };
        const d = n;
        const take = el('button', 'link-btn', `${DIFFICULTY_NAMES[d.difficulty].toLowerCase()}, ${d.points} point${d.points === 1 ? '' : 's'} (seed ${d.seed})`);
        take.type = 'button';
        take.title = 'Stop and use this puzzle';
        take.addEventListener('click', keepNear);
        nearLine.replaceChildren(document.createElement('br'), `No ${DIFFICULTY_NAMES[o.target].toLowerCase()} yet. Closest so far: `, take, '.');
      }
    });
    run = thisRun;
    try {
      const r = await thisRun.result;
      if (run !== thisRun) return;
      run = null;
      sheet.close();
      ctx.onGenerated(r.puzzle, { seed: r.seed ?? seed, difficulty: r.difficulty, wanted });
    } catch (err) {
      if (run !== thisRun) return;
      run = null;
      busy(false);
      if ((err as Error).name !== 'AbortError') status.textContent = (err as Error).message;
    }
  });

  body.append(
    el('p', 'field-label', `Builds a ${ctx.current.w}×${ctx.current.h} ${ctx.current.oneShot ? 'one-shot' : 'classic puzzle'}${kept ? ` around the existing ${kept} on the board` : ''}.`),
    ...options,
    el('p', 'field-label', 'Seed (the same options and seed always give the same puzzle)'),
    seedRow,
    status,
    genRow,
  );
  // Refuse a board no ends give a path on: check it before Generate is offered.
  let check: { cancel(): void } | null = null;
  if (kept) {
    genBtn.disabled = true;
    status.innerHTML = '<span class="spinner" aria-hidden="true"></span> Checking the board…';
    const c = checkBoardInBackground(ctx.current);
    check = c;
    c.result.then(
      (problem) => {
        check = null;
        if (problem) status.textContent = `Magic can’t build on this board: ${problem}`;
        else {
          status.textContent = '';
          genBtn.disabled = false;
        }
      },
      (err: Error) => {
        check = null;
        if (err.name !== 'AbortError') status.textContent = err.message;
      },
    );
  }

  return {
    el: body,
    stop() {
      check?.cancel();
      check = null;
      run?.cancel();
      run = null;
    },
  };
}
