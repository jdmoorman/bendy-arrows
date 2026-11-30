import { band, type Place } from './build';
import { decodePuzzle, encodePuzzle } from './codec';
import { checkBoardInBackground, generateInBackground, type Best, type GeneratorRun } from './generator-client';
import type { Near } from './generator.worker';
import { randomSeed } from './generator';
import { DIFFICULTIES, DIFFICULTY_NAMES, difficultyOf, type Difficulty } from './difficulty';
import { ICONS } from './icons';
import { CRITERIA, scoreText, type Criterion } from './magic';
import type { Puzzle } from './model';
import { padFor, renderBoard } from './render';
import type { Storage } from './storage';
import { el, openSheet } from './ui';

export interface NewPuzzleContext {
  storage: Storage;
  /** The puzzle being edited: the blank grid starts at its size, and Magic builds on it. */
  current: Puzzle;
  onBlank(w: number, h: number): void;
  /** `wanted`: the difficulties asked for. */
  /** `aim`: what was asked for (a difficulty's name, or a points range); `closest`: none hit it. */
  onGenerated(p: Puzzle, info: { seed: number; difficulty: Difficulty; points: number; aim: string; closest: boolean }): void;
}

/** The difficulties as players see them on level cards (see difficulty.ts). */
const DIFFS: [Difficulty, string][] = DIFFICULTIES.map((d) => [d, DIFFICULTY_NAMES[d]]);
const PLACES: [Place, string][] = [
  ['black', 'Tiles'],
  ['walls', 'Walls'],
  ['both', 'Both'],
];

/** A difficulty, or the points range in `range`. */
type Target = Difficulty | 'custom';
/** The most points a custom range can ask for. */
const MAX_POINTS = 200;

/** The last-used options (the size comes from the sheet's size picker). */
type Saved = { target: Target; place: Place; range: [number, number]; maximize: Criterion | 'none' };

function savedOptions(storage: Storage): Saved {
  const o = storage.loadGeneratorOptions() ?? {};
  const oneOf = <T extends string>(v: unknown, list: T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
  const r = o.range;
  const ok = (n: unknown) => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= MAX_POINTS;
  return {
    target: oneOf<Target>(o.target, [...DIFFICULTIES, 'custom'], 'easy'),
    place: oneOf(o.place, PLACES.map(([k]) => k), 'black'),
    range: Array.isArray(r) && ok(r[0]) && ok(r[1]) && r[0] <= r[1] ? [r[0], r[1]] : band('hard'),
    maximize: oneOf<Criterion | 'none'>(o.maximize, ['none', ...CRITERIA.map((c) => c.id)], 'none'),
  };
}

/** A points range as text: 2–11, or 40+ for very hard's (which has no top). */
const rangeText = ([lo, hi]: [number, number], open = false) => (open ? `${lo}+` : lo === hi ? `${lo}` : `${lo}–${hi}`);

/** A difficulty button's label: its name, and its points under it. */
const twoLines = (name: string, sub: string) => `<span class="seg-main">${name}</span><span class="seg-sub">${sub}</span>`;

/** A row of mutually exclusive buttons (`options`: each one's value and label, as HTML). */
function segmented<T extends string>(label: string, options: [T, string][], value: T, onChange: (v: T) => void): HTMLElement {
  const group = el('div', 'segmented');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);
  const buttons = options.map(([k, text]) => {
    const b = el('button', 'seg-btn', text);
    b.type = 'button';
    b.dataset.value = k;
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
  // Whether the board has obstacles or ends for a build to keep.
  const kept = ctx.current.walls.size + ctx.current.blocked.size + ctx.current.endpoints.length > 0;
  // The difficulties with their points, and a range of points to choose.
  const customSub = () => rangeText(o.range);
  const difficulty = segmented(
    'Difficulty',
    [...DIFFS.map(([d, name]): [Target, string] => [d, twoLines(name, rangeText(band(d), d === 'veryhard'))]), ['custom', twoLines('Custom', customSub())]],
    o.target,
    (v) => {
      o.target = v;
      rangeRow.classList.toggle('hidden', v !== 'custom');
      save();
    },
  );
  difficulty.classList.add('difficulty-picker');
  const customLabel = difficulty.querySelector<HTMLElement>('[data-value=custom] .seg-sub')!;
  const pointsInput = (value: number, label: string) => {
    const i = el('input', 'text-input') as HTMLInputElement;
    i.type = 'number';
    i.inputMode = 'numeric';
    i.min = '0';
    i.max = String(MAX_POINTS);
    i.value = String(value);
    i.setAttribute('aria-label', label);
    return i;
  };
  const loInput = pointsInput(o.range[0], 'Fewest points');
  const hiInput = pointsInput(o.range[1], 'Most points');
  // Whole numbers from 0 to MAX_POINTS, the lower first (swapped if typed the other way round).
  const readRange = () => {
    const n = (i: HTMLInputElement, d: number) => {
      const v = Number.parseInt(i.value, 10);
      return Number.isFinite(v) ? Math.max(0, Math.min(MAX_POINTS, v)) : d;
    };
    const a = n(loInput, o.range[0]);
    const b = n(hiInput, o.range[1]);
    o.range = a <= b ? [a, b] : [b, a];
    customLabel.textContent = customSub();
    save();
  };
  const settle = () => {
    readRange();
    loInput.value = String(o.range[0]);
    hiInput.value = String(o.range[1]);
  };
  for (const i of [loInput, hiInput]) {
    i.addEventListener('input', readRange);
    i.addEventListener('change', settle);
  }
  const rangeRow = el('div', 'range-row points-range');
  rangeRow.append(el('span', 'field-label', 'Points'), loInput, el('span', 'field-label', 'to'), hiInput);
  rangeRow.classList.toggle('hidden', o.target !== 'custom');
  // Among builds in the difficulty, the one with the most of this (the trial: one-shots only).
  const maximizePicker = el('select', 'text-input maximize-picker') as HTMLSelectElement;
  maximizePicker.setAttribute('aria-label', 'Then maximize');
  const criteria = CRITERIA.filter((c) => ctx.current.oneShot || !c.oneShotOnly);
  for (const [v, text] of [['none', 'Nothing'], ...criteria.map((c) => [c.id, c.id === 'sparse' ? 'Sparsity (fewest obstacles)' : `Uses of ${c.label}`])]) {
    const opt = el('option', '', text);
    opt.value = v;
    maximizePicker.append(opt);
  }
  maximizePicker.value = criteria.some((c) => c.id === o.maximize) ? o.maximize : 'none';
  maximizePicker.addEventListener('change', () => {
    o.maximize = maximizePicker.value as Criterion | 'none';
    save();
  });
  const options = [
    el('p', 'field-label', 'Desired difficulty<span class="field-sub">Point range</span>'),
    difficulty,
    rangeRow,
    el('p', 'field-label', 'Puts on'),
    segmented('Puts on', PLACES, o.place, (v) => {
      o.place = v;
      save();
    }),
    el('p', 'field-label', 'Then maximize'),
    maximizePicker,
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

  const stopBtn = el('button', 'btn hidden', '<span>Stop</span>');
  const genRow = el('div', 'sheet-row');
  genRow.append(stopBtn, genBtn);

  const busy = (on: boolean) => {
    genBtn.disabled = on;
    stopBtn.classList.toggle('hidden', !on);
  };
  /** Stop and edit a build; `closest`: it misses the aim. */
  const take = (b: Near, aim: string, closest: boolean) => {
    run?.cancel();
    run = null;
    sheet.close();
    ctx.onGenerated(decodePuzzle(b.code), { seed: b.seed, difficulty: b.difficulty, points: b.points, aim, closest });
  };
  // Set when a run starts: what Stop leaves in the status.
  let stopped = () => {};
  stopBtn.addEventListener('click', () => {
    run?.cancel();
    run = null;
    busy(false);
    stopped();
  });
  genBtn.addEventListener('click', async () => {
    const typed = Number.parseInt(seedInput.value, 10);
    const seed = Number.isFinite(typed) ? Math.abs(typed) : randomSeed();
    seedInput.value = String(seed);
    if (o.target === 'custom') settle();
    const range = o.target === 'custom' ? o.range : undefined;
    // What was asked for, as the status and the editor's message name it.
    const aim = range ? `${rangeText(range)}-point` : DIFFICULTY_NAMES[o.target as Difficulty].toLowerCase();
    const maximize = maximizePicker.value === 'none' ? undefined : (maximizePicker.value as Criterion);
    const request = {
      build: builder,
      w: ctx.current.w,
      h: ctx.current.h,
      // With a range, the difficulty of its fewest points (only a name: the range is the aim).
      target: range ? difficultyOf({ points: range[0], stuck: false }) : (o.target as Difficulty),
      range,
      place: o.place,
      fixed: kept ? encodePuzzle({ ...ctx.current, oneShot: false }) : undefined,
      maximize,
      seed,
    };
    busy(true);
    const spin = el('span', 'spinner');
    spin.setAttribute('aria-hidden', 'true');
    // The count changes with every seed; the line with the link only when its build does, so
    // a tap on the link isn't lost to a redraw.
    const counter = document.createTextNode('Generating…');
    const line = el('span');
    status.replaceChildren(spin, ' ', counter, line);
    let tried = 0;
    // The build the link takes (the best, else the nearest), and the newest while it's held.
    let shown: { b: Best; hit: boolean } | null = null;
    let latest: { b: Best; hit: boolean } | null = null;
    let pressing = false;
    const draw = (s: { b: Best; hit: boolean }) => {
      shown = s;
      const d = s.b;
      const extra = maximize && d.score !== undefined ? `, ${scoreText(maximize, d.score)}` : '';
      const link = el('button', 'link-btn', `${DIFFICULTY_NAMES[d.difficulty].toLowerCase()}, ${d.points} point${d.points === 1 ? '' : 's'}${extra} (seed ${d.seed})`);
      link.type = 'button';
      link.title = 'Use this puzzle';
      // Hovering the link, focusing it from the keyboard, or holding it down shows the board.
      const wrap = el('span', 'near-link');
      wrap.append(link, nearPreview(decodePuzzle(d.code)));
      let timer = 0;
      let held = false;
      link.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0) return;
        pressing = true;
        held = false;
        timer = window.setTimeout(() => {
          held = true;
          wrap.classList.add('held');
        }, 400);
      });
      const release = () => {
        clearTimeout(timer);
        wrap.classList.remove('held');
        if (!pressing) return;
        pressing = false;
        // A better build that came in meanwhile.
        if (latest && latest !== shown) draw(latest);
      };
      for (const t of ['pointerup', 'pointercancel', 'pointerleave'] as const) link.addEventListener(t, release);
      link.addEventListener('contextmenu', (ev) => ev.preventDefault());
      link.addEventListener('click', (ev) => {
        // Let go after a long press: only a look, not a take.
        if (held) {
          held = false;
          ev.preventDefault();
          return;
        }
        take(d, aim, !s.hit);
      });
      line.replaceChildren(document.createElement('br'), s.hit ? 'Best so far: ' : `No ${aim} puzzle yet. Closest so far: `, wrap, '.');
    };
    stopped = () => {
      spin.remove();
      counter.textContent = `Stopped after ${tried} seed${tried === 1 ? '' : 's'}.`;
      if (!shown) line.replaceChildren();
    };
    const thisRun = generateInBackground(request, (n, near, best) => {
      if (run !== thisRun) return;
      tried = n;
      counter.textContent = `Generating… (${n} seed${n === 1 ? '' : 's'} tried)`;
      const next = best ? { b: best, hit: true } : near ? { b: near, hit: false } : null;
      if (!next || (shown && shown.hit === next.hit && shown.b.seed === next.b.seed)) return;
      latest = next;
      // Not while the link is held down: its board stays up until let go.
      if (!pressing) draw(next);
    });
    run = thisRun;
    try {
      await thisRun.result;
    } catch (err) {
      if (run !== thisRun) return;
      run = null;
      busy(false);
      if ((err as Error).name !== 'AbortError') status.textContent = (err as Error).message;
    }
  });

  body.append(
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

/** A small drawing of a board, shown over the link to it. */
function nearPreview(p: Puzzle): HTMLElement {
  const box = el('span', 'near-preview');
  box.setAttribute('aria-hidden', 'true');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.classList.add('board');
  renderBoard(svg, p, { coordinates: false, pad: padFor(p, false, false) });
  box.append(svg);
  return box;
}
