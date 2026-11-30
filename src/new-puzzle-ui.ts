import type { Place } from './build';
import { encodePuzzle } from './codec';
import { generateInBackground, type GeneratorRun } from './generator-client';
import { randomSeed, type ClueKind, type GenOptions } from './generator';
import { DIFFICULTIES, DIFFICULTY_NAMES, type Difficulty } from './difficulty';
import { ICONS } from './icons';
import type { Puzzle } from './model';
import type { Storage } from './storage';
import { el, openSheet } from './ui';

/** Sizes the generator offers (bigger boards take too long to make unique). */
const GEN_MIN = 4;
const GEN_MAX = 12;

export interface NewPuzzleContext {
  storage: Storage;
  /** Size of the puzzle being edited; the sheet starts at this size. */
  w: number;
  h: number;
  /** The puzzle being edited: a build can keep its walls and black tiles. */
  current: Puzzle;
  onBlank(w: number, h: number): void;
  /** `wanted`: the difficulties asked for. */
  onGenerated(p: Puzzle, info: { seed: number; difficulty: Difficulty; wanted: Difficulty[] }): void;
}

/** The difficulties as players see them on level cards (see difficulty.ts). */
const DIFFS: [Difficulty, string][] = DIFFICULTIES.map((d) => [d, DIFFICULTY_NAMES[d]]);
const CLUES: [ClueKind, string][] = [
  ['mixed', 'Walls & tiles'],
  ['walls', 'Walls only'],
  ['tiles', 'Tiles only'],
];

/**
 * How a puzzle is made: built hint by hint as a one-shot or a classic (see build.ts), or a
 * random path first, then clues that leave it the only one (see generator.ts).
 */
type Builder = 'oneshot' | 'classic' | 'path';
const BUILDERS: [Builder, string][] = [
  ['oneshot', 'One-shot'],
  ['classic', 'Classic'],
  ['path', 'Path first'],
];
const PLACES: [Place, string][] = [
  ['black', 'Tiles'],
  ['walls', 'Walls'],
  ['both', 'Both'],
];

/** Seeds a build tries, one after another, before giving up. */
const BUILD_TRIES = 100;

/** The last-used options (the size comes from the sheet's size picker). */
type Saved = Omit<GenOptions, 'seed' | 'w' | 'h'> & { builder: Builder; target: Difficulty; place: Place; keepObstacles: boolean; blackNear: boolean };

/** Choices for the obstacle limit. */
const MAX_OBSTACLE_CHOICES = 30;

function savedOptions(storage: Storage): Saved {
  const o = storage.loadGeneratorOptions() ?? {};
  const oneOf = <T extends string>(v: unknown, list: [T, string][], d: T): T => (list.some(([k]) => k === v) ? (v as T) : d);
  return {
    difficulties: savedDifficulties(o),
    clues: oneOf(o.clues, CLUES, 'mixed'),
    minimal: typeof o.minimal === 'boolean' ? o.minimal : true,
    maxObstacles: typeof o.maxObstacles === 'number' && o.maxObstacles >= 0 ? o.maxObstacles : undefined,
    builder: oneOf(o.builder, BUILDERS, 'oneshot'),
    target: oneOf(o.target, DIFFS, 'easy'),
    place: oneOf(o.place, PLACES, 'black'),
    keepObstacles: o.keepObstacles === true,
    blackNear: o.blackNear === true,
  };
}

/** The saved difficulties; older saves kept one difficulty, or 'any' for all of them. */
function savedDifficulties(o: Record<string, unknown>): Difficulty[] {
  const saved = Array.isArray(o.difficulties) ? o.difficulties : o.difficulty === 'any' ? DIFFICULTIES : [o.difficulty];
  const list = DIFFICULTIES.filter((d) => saved.includes(d));
  return list.length ? list : ['easy'];
}

/** A row of buttons that each switch on and off; at least one stays on. */
function multiToggle<T extends string>(label: string, options: [T, string][], value: T[], onChange: (v: T[]) => void): HTMLElement {
  const group = el('div', 'segmented');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);
  let chosen = [...value];
  const buttons = options.map(([k, text]) => {
    const b = el('button', 'seg-btn', text);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(chosen.includes(k)));
    b.addEventListener('click', () => {
      const on = chosen.includes(k);
      if (on && chosen.length === 1) return; // keep at least one
      chosen = options.map(([x]) => x).filter((x) => (x === k ? !on : chosen.includes(x)));
      b.setAttribute('aria-pressed', String(!on));
      onChange(chosen);
    });
    return b;
  });
  group.append(...buttons);
  return group;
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

/** A labelled on/off switch. */
function switchRow(title: string, note: string, value: boolean, onChange: (v: boolean) => void): HTMLElement {
  const row = el('label', 'switch-row');
  const text = el('span', 'switch-text');
  text.append(document.createTextNode(title), Object.assign(el('small'), { textContent: note }));
  const input = el('input', 'switch') as HTMLInputElement;
  input.type = 'checkbox';
  input.setAttribute('role', 'switch');
  input.checked = value;
  input.addEventListener('change', () => onChange(input.checked));
  row.append(text, input);
  return row;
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

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

function sizeRow(picker: { el: HTMLElement }): HTMLElement {
  const row = el('div', 'sheet-row size-row');
  row.append(el('span', 'field-label', 'Size'), picker.el);
  return row;
}

type Sheet = { close(): void };

/** The kind of new puzzle last picked (Blank or Generate), for the next time the sheet opens. */
let lastKind: 'blank' | 'generate' = 'blank';

/** The editor's New puzzle sheet: a blank grid of any size, or a generated puzzle. */
export function openNewPuzzleSheet(ctx: NewPuzzleContext): void {
  const body = el('div', 'sheet-stack new-puzzle');
  const sheet = openSheet('New puzzle', body);
  const pane = el('div', 'sheet-stack');
  let stop: (() => void) | null = null;
  const show = (kind: 'blank' | 'generate') => {
    stop?.();
    stop = null;
    lastKind = kind;
    if (kind === 'blank') pane.replaceChildren(blankPane(ctx, sheet));
    else {
      const g = generatorPane(ctx, sheet);
      stop = g.stop;
      pane.replaceChildren(g.el);
    }
  };
  sheet.dialog.addEventListener('close', () => stop?.());
  body.append(
    segmented<'blank' | 'generate'>(
      'Kind',
      [
        ['blank', 'Blank'],
        ['generate', 'Generate'],
      ],
      lastKind,
      show,
    ),
    pane,
  );
  show(lastKind);
}

/** A blank grid of any size. */
function blankPane(ctx: NewPuzzleContext, sheet: Sheet): HTMLElement {
  const body = el('div', 'sheet-stack');
  let size = { w: ctx.w, h: ctx.h };
  const picker = sizePicker(size.w, size.h, 1, 30, (w, h) => (size = { w, h }));
  const create = el('button', 'btn primary', `${ICONS.plus}<span>Create</span>`);
  create.addEventListener('click', () => {
    ctx.onBlank(size.w, size.h);
    sheet.close();
  });
  body.append(sizeRow(picker), create);
  return body;
}

/** A random puzzle with the chosen options; `stop` cancels a run under way. */
function generatorPane(ctx: NewPuzzleContext, sheet: Sheet): { el: HTMLElement; stop(): void } {
  const body = el('div', 'sheet-stack');
  let run: GeneratorRun | null = null;
  let size = { w: clamp(ctx.w, GEN_MIN, GEN_MAX), h: clamp(ctx.h, GEN_MIN, GEN_MAX) };
  const picker = sizePicker(size.w, size.h, GEN_MIN, GEN_MAX, (w, h) => (size = { w, h }));

  // --- Generate ---
  const o = savedOptions(ctx.storage);
  const save = () => ctx.storage.saveGeneratorOptions(o);
  const minimal = switchRow('Minimal clues', 'Remove every wall, tile and number the puzzle doesn’t need', o.minimal, (v) => {
    o.minimal = v;
    save();
  });

  // --- Built hint by hint ---
  const obstacles = ctx.current.walls.size + ctx.current.blocked.size;
  const sizeEl = sizeRow(picker);
  const keepRow = switchRow('Keep this board’s walls & tiles', `Build around the ${obstacles} on the board now, at its size (${ctx.current.w}×${ctx.current.h})`, o.keepObstacles, (v) => {
    o.keepObstacles = v;
    save();
    shown();
  });
  const nearRow = switchRow('Tiles beside kept ones', 'Let new black tiles touch the kept walls and tiles (corners too)', o.blackNear, (v) => {
    o.blackNear = v;
    save();
  });
  const keeping = () => o.builder !== 'path' && o.keepObstacles && obstacles > 0;
  const buildOnly = [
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
    keepRow,
    nearRow,
  ];

  // Sparsity: at most this many walls and black tiles.
  const maxRow = el('label', 'switch-row');
  const maxText = el('span', 'switch-text');
  maxText.append(document.createTextNode('Max obstacles'), Object.assign(el('small'), { textContent: 'At most this many walls and black tiles (ends don’t count)' }));
  const maxSelect = el('select', 'max-obstacles') as HTMLSelectElement;
  maxSelect.setAttribute('aria-label', 'Max obstacles');
  maxSelect.innerHTML = `<option value="">Any</option>${Array.from({ length: MAX_OBSTACLE_CHOICES + 1 }, (_, i) => `<option>${i}</option>`).join('')}`;
  maxSelect.value = o.maxObstacles === undefined ? '' : String(o.maxObstacles);
  maxSelect.addEventListener('change', () => {
    o.maxObstacles = maxSelect.value === '' ? undefined : Number(maxSelect.value);
    save();
  });
  maxRow.append(maxText, maxSelect);
  const pathOnly = [
    el('p', 'field-label', 'Difficulty (any of the chosen)'),
    multiToggle('Difficulty', DIFFS, o.difficulties, (v) => {
      o.difficulties = v;
      save();
    }),
    segmented('Clues', CLUES, o.clues, (v) => {
      o.clues = v;
      save();
    }),
    minimal,
    maxRow,
  ];
  // Only the builder's own options show.
  const shown = () => {
    for (const x of buildOnly) x.classList.toggle('hidden', o.builder === 'path');
    for (const x of pathOnly) x.classList.toggle('hidden', o.builder !== 'path');
    keepRow.classList.toggle('hidden', o.builder === 'path' || obstacles === 0);
    nearRow.classList.toggle('hidden', !keeping());
    sizeEl.classList.toggle('hidden', keeping());
  };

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
  const genRow = el('div', 'sheet-row');
  genRow.append(cancelBtn, genBtn);

  const busy = (on: boolean) => {
    genBtn.disabled = on;
    cancelBtn.classList.toggle('hidden', !on);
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
    const wanted = o.builder === 'path' ? o.difficulties : [o.target];
    const request =
      o.builder === 'path'
        ? ({ ...o, w: size.w, h: size.h, seed } satisfies GenOptions)
        : {
            build: o.builder,
            w: size.w,
            h: size.h,
            target: o.target,
            place: o.place,
            fixed: keeping() ? encodePuzzle({ ...ctx.current, endpoints: [], oneShot: false }) : undefined,
            blackNear: o.blackNear,
            seed,
            tries: BUILD_TRIES,
          };
    busy(true);
    status.innerHTML = '<span class="spinner" aria-hidden="true"></span> Generating…';
    const thisRun = generateInBackground(request, (attempt) => {
      if (attempt > 1) status.innerHTML = `<span class="spinner" aria-hidden="true"></span> Generating… (try ${attempt})`;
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
    segmented('Builder', BUILDERS, o.builder, (v) => {
      o.builder = v;
      save();
      shown();
    }),
    sizeEl,
    ...buildOnly,
    ...pathOnly,
    el('p', 'field-label', 'Seed (the same options and seed always give the same puzzle)'),
    seedRow,
    status,
    genRow,
  );
  shown();
  return {
    el: body,
    stop() {
      run?.cancel();
      run = null;
    },
  };
}
