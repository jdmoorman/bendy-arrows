import { hintPoints } from './difficulty';
import { applyStep, deductions, findHint, findStrokeHint, RULES, runLogic, runStroke, strokeFrom, TRIAL_RULE, trialPreview, type Contradiction, type Deduction, type LogicOptions, type LogicState, type RuleId } from './logic';
import { edgeCells, isOneShot, type Puzzle } from './model';
import { columnName } from './render';

/**
 * One press of the editor's Step: exactly what a Play hint would suggest (for a one-shot, the
 * next lines of the stroke from the entrance), from `logic`. The arrays make it easy to post
 * from a worker.
 */
export type LogicStep =
  | {
      kind: 'step';
      /** The lines and X marks after the step. */
      segments: number[];
      xs: number[];
      /** The marks the step put down. */
      fresh: number[];
      /** The tiles it's about, and whether to show them as a checkerboard (Checkerboard balance). */
      focus: number[];
      checker: boolean;
      /** A trial's supposed lines, and the tiles where it breaks. */
      trial: { phantom: number[]; broken: number[] } | null;
      /** The rule's name, its id, and the step's difficulty points. */
      label: string;
      rule: RuleId;
      points: number;
      /**
       * With `withOptions`: every move the rules find where the step was taken (it among them),
       * by points then rule.
       */
      options?: MoveOption[];
    }
  | { kind: 'mistake'; cells: number[]; reason: string; fixCells?: number[] }
  | { kind: 'solved' }
  | { kind: 'none' };

/** One move the rules find: its rule, difficulty points, tile, and the lines and X marks it adds. */
/**
 * A move: its rule, difficulty points, tile and the marks it adds. An area rule's (Bottlenecks,
 * Checkerboard balance) is named by the border it marks first (`edge`, `cell` one of its tiles) and
 * its area's size, as its own tile is only the area's first.
 */
export type MoveOption = { rule: RuleId; points: number; cell: number; lines: number; xs: number; edge?: number; area?: number };

/** A deduction as a move from `base`. */
function moveOf(p: Puzzle, base: LogicState, d: Deduction): MoveOption {
  const lines = d.segments.filter((e) => !base.segments.has(e));
  const xs = d.xs.filter((e) => !base.xs.has(e));
  const o: MoveOption = { rule: d.rule, points: hintPoints(d), cell: d.cell, lines: lines.length, xs: xs.length };
  const edge = lines[0] ?? xs[0];
  if ((d.rule === 'balance' || d.rule === 'bottlenecks') && edge !== undefined) {
    o.edge = edge;
    o.cell = edgeCells(p, edge)[0];
    if (d.cells) o.area = d.cells.length;
  }
  return o;
}

/** The moves as easy as the easiest: its difficulty points. */
export function nearEasiest(options: MoveOption[]): MoveOption[] {
  const min = Math.min(...options.map((o) => o.points));
  return options.filter((o) => o.points === min);
}

/** The marks a deduction adds to `base`, as a key (moves that add the same marks are one move). */
const marksKey = (base: LogicState, d: Deduction) =>
  `${d.segments.filter((e) => !base.segments.has(e)).sort((a, b) => a - b)}|${d.xs.filter((e) => !base.xs.has(e)).sort((a, b) => a - b)}`;

/** `logicStep`; `withOptions`: also every move the rules find there (see its `options`). */
export function logicStep(p: Puzzle, logic: LogicState, rules: RuleId[], opts: LogicOptions, withOptions = false): LogicStep {
  const stroke = isOneShot(p) ? strokeFrom(p, logic.segments) : null;
  const hint = stroke ? findStrokeHint(p, stroke.lines, stroke.tiles[stroke.tiles.length - 1], opts, rules, logic.xs) : findHint(p, logic, rules, opts);
  if (hint.kind === 'mistake') return { kind: 'mistake', cells: hint.cells ?? [hint.cell], reason: hint.reason ?? hint.text, fixCells: hint.fixCells };
  if (hint.kind === 'solved') return { kind: 'solved' };
  if (hint.kind !== 'deduction') return { kind: 'none' };
  const d = hint.deduction;
  const drawn = stroke ? stroke.lines : logic.segments;
  const t = d.rule === 'trial' ? trialPreview(p, drawn, d) : null;
  const after = applyStep(stroke ? { segments: stroke.lines, xs: logic.xs } : logic, { segments: d.segments, xs: d.xs, byRule: {}, solved: false });
  // A trial is about its border's two tiles (as in Play); its cells are where it breaks, shown in red.
  const focus = t ? edgeCells(p, d.xs[0] ?? d.segments[0]) : (d.cells ?? [d.cell]);
  let options: MoveOption[] | undefined;
  if (withOptions) {
    // A one-shot's: from its stroke, the trial at its head (as its hints look).
    const base = stroke ? { segments: stroke.lines, xs: logic.xs } : logic;
    const head = stroke?.tiles[stroke.tiles.length - 1];
    const seen = new Map<string, MoveOption>();
    for (const x of deductions(p, base, rules, head === undefined ? opts : { ...opts, focus: head })) {
      const k = marksKey(base, x);
      const o = moveOf(p, base, x);
      // The same marks by more than one rule: the cheapest.
      const had = seen.get(k);
      if (k !== '|' && (!had || o.points < had.points)) seen.set(k, o);
    }
    // The step itself (a one-shot's may be X marks no single rule finds alone).
    const own = marksKey(base, d);
    if (!seen.has(own)) seen.set(own, moveOf(p, base, d));
    const rank = (r: RuleId) => [...RULES, TRIAL_RULE].findIndex((x) => x.id === r);
    options = [...seen.values()].sort((a, b) => a.points - b.points || rank(a.rule) - rank(b.rule) || a.cell - b.cell);
  }
  return {
    kind: 'step',
    segments: [...after.segments],
    xs: [...after.xs],
    fresh: [...d.segments, ...d.xs],
    focus,
    checker: d.rule === 'balance',
    trial: t ? { phantom: t.phantom, broken: t.broken.filter((c) => !focus.includes(c)) } : null,
    label: ruleLabel(d.rule),
    rule: d.rule,
    points: hintPoints(d),
    options,
  };
}

/** What Run all does from some lines and X marks (see runAll). */
export type RunAllResult = {
  segments: number[];
  xs: number[];
  rounds: number;
  solved: boolean;
  contradiction?: Contradiction;
  /** A one-shot whose stroke stalls: the lines the rules find over the rest of the board (drawn faintly). */
  faint: number[];
};

/** The editor's Run all: the rules on a puzzle until they get stuck (a one-shot's stroke, from its entrance). */
export function runAll(p: Puzzle, rules: RuleId[], start: LogicState, opts?: LogicOptions): RunAllResult {
  const run = isOneShot(p) ? runStroke(p, rules, start, opts) : runLogic(p, rules, start, opts);
  // A one-shot's stroke that's stuck: the rules over the rest of the board, whose lines are shown
  // faintly, and may find the puzzle can't be solved.
  let faint: number[] = [];
  if (isOneShot(p) && !run.solved && !run.contradiction) {
    const whole = runLogic(p, rules, run.state, opts);
    faint = [...whole.state.segments].filter((e) => !run.state.segments.has(e));
    const c = whole.contradiction;
    if (c) run.contradiction = { ...c, reason: `The stroke is stuck, and the rules find a problem elsewhere on the board. ${c.reason}` };
  }
  return { segments: [...run.state.segments], xs: [...run.state.xs], rounds: run.rounds, solved: run.solved, contradiction: run.contradiction, faint };
}

/** A rule's name. */
export function ruleLabel(r: RuleId): string {
  return [...RULES, TRIAL_RULE].find((x) => x.id === r)?.label ?? r;
}

/**
 * A step's moves in words, those as easy as the easiest (see nearEasiest): "7 moves:
 * Continue ×4, Corners ×2, Bottlenecks (3 harder)".
 */
export function optionsText(options: MoveOption[]): string {
  const near = nearEasiest(options);
  const by = new Map<RuleId, number>();
  for (const o of near) by.set(o.rule, (by.get(o.rule) ?? 0) + 1);
  const parts = [...by].map(([r, n]) => (n > 1 ? `${ruleLabel(r)} ×${n}` : ruleLabel(r)));
  const harder = options.length - near.length;
  return `${near.length} move${near.length === 1 ? '' : 's'}: ${parts.join(', ')}${harder ? ` (${harder} harder)` : ''}`;
}

/** A move in words, its tile named as the grid coordinates label it: "Continue at E3: 2 lines, 1 X (1 point)". */
export function moveText(p: { w: number; h: number }, o: MoveOption): string {
  const tile = (c: number) => `${columnName(c % p.w)}${Math.floor(c / p.w) + 1}`;
  const marks = [o.lines && `${o.lines} line${o.lines === 1 ? '' : 's'}`, o.xs && `${o.xs} X${o.xs === 1 ? '' : 's'}`, o.area && `area of ${o.area} tiles`].filter(Boolean).join(', ');
  const pts = o.points ? ` (${o.points} point${o.points === 1 ? '' : 's'})` : '';
  const at = o.edge === undefined ? tile(o.cell) : edgeCells(p, o.edge).map(tile).join('–');
  return `${ruleLabel(o.rule)} at ${at}: ${marks}${pts}`;
}
