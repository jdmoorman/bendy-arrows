import { applyStep, findHint, findStrokeHint, RULES, runLogic, runStroke, strokeFrom, TRIAL_RULE, trialPreview, type Contradiction, type LogicOptions, type LogicState, type RuleId } from './logic';
import { edgeCells, isOneShot, type Puzzle } from './model';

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
      /** The rule's name. */
      label: string;
    }
  | { kind: 'mistake'; cells: number[]; reason: string; fixCells?: number[] }
  | { kind: 'solved' }
  | { kind: 'none' };

export function logicStep(p: Puzzle, logic: LogicState, rules: RuleId[], opts: LogicOptions): LogicStep {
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
  return {
    kind: 'step',
    segments: [...after.segments],
    xs: [...after.xs],
    fresh: [...d.segments, ...d.xs],
    focus,
    checker: d.rule === 'balance',
    trial: t ? { phantom: t.phantom, broken: t.broken.filter((c) => !focus.includes(c)) } : null,
    label: [...RULES, TRIAL_RULE].find((r) => r.id === d.rule)?.label ?? d.rule,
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
