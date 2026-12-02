import { checkSolution } from './rules';
import { cellCount, cellEdges, edgeCells, edgeCount, endpointCells, isHorizontalEdge, isOneShot, isUsableEdge, openCells, portCell, type Puzzle } from './model';

/**
 * Simple, local deduction rules for the editor's logic helper. A "step"
 * looks at the current deductions, finds everything every enabled rule can
 * conclude from them, and applies all of it at once.
 */

export type RuleId =
  | 'corners'
  | 'passages'
  | 'continue'
  | 'noLoops'
  | 'noFinish'
  | 'loopDodge'
  | 'noSeal'
  | 'bottlenecks'
  | 'balance'
  | 'trial';

export interface RuleInfo {
  id: RuleId;
  label: string;
  hint: string;
}

export const RULES: RuleInfo[] = [
  {
    id: 'continue',
    label: 'Continue',
    hint: 'A tile whose remaining ways out are exactly what it still needs takes them — including a path end with only one way out.',
  },
  { id: 'corners', label: 'Corners', hint: 'A tile with only two ways out, at a right angle, uses both.' },
  { id: 'passages', label: 'Passages', hint: 'A tile walled in on two opposite sides gets a line straight through.' },
  { id: 'noLoops', label: 'No early loops', hint: 'X out a border that would close a loop before every tile is used.' },
  {
    id: 'noFinish',
    label: 'No early finish',
    hint: 'X out a border that would join both ends of the path before every tile is used.',
  },
  {
    id: 'noSeal',
    label: 'No sealed areas',
    hint: 'X out a border whose line would wall off tiles the path could then never reach.',
  },
  {
    id: 'bottlenecks',
    label: 'Bottlenecks',
    hint: 'An area reachable through only two borders uses both (or just one, when one end of the path is inside).',
  },
  {
    id: 'loopDodge',
    label: 'Dodge the loop',
    hint: 'An empty tile with three ways out uses the third when going through the other two would close a loop.',
  },
  {
    id: 'balance',
    label: 'Checkerboard',
    hint: 'The path alternates colours, so it crosses into an area with as many dark tiles as light ones on dark and light tiles equally often.',
  },
];

/**
 * One-step trial: suppose a line (or an X) on a border and let the quick rules run; if that
 * breaks the puzzle, the border gets the opposite. It's trial and error, so it is left out
 * of RULES (and so of ALL_RULES and ratings and logic runs); one-shot hints use it at the head before the checkerboard rules (STROKE_HINT_ORDER),
 * and elsewhere it must be passed explicitly. Classic boards never use it, even when it's passed.
 */
export const TRIAL_RULE: RuleInfo = {
  id: 'trial',
  label: 'One-step trial',
  hint: 'Try a line (or an X) on a border and apply the quick rules: if that breaks the puzzle, the border gets the opposite. One-shots only, when nothing else applies.',
};

/** The rules from before the advanced ones were added (for migrating saved choices). */
export const BASIC_RULES: RuleId[] = ['continue', 'corners', 'passages', 'noLoops'];

export const ALL_RULES: RuleId[] = RULES.map((r) => r.id);

export interface LogicState {
  segments: Set<number>;
  xs: Set<number>;
}

export interface Contradiction {
  cell: number;
  /** Tiles to highlight (defaults to `cell`). */
  cells?: number[];
  /** Short reason for the editor. */
  reason: string;
  /** Longer explanation for a Play hint. */
  hint: string;
  /** A checkerboard area that can't balance: how many of its tiles are shaded and white. */
  balance?: { shaded: number; white: number };
  /** Tiles worth trying to change (made black, or made open) to fix it, when that's not just around `cells`. */
  fixCells?: number[];
}

export interface StepResult {
  /** Newly deduced segments and X marks. */
  segments: number[];
  xs: number[];
  /** How many marks each rule contributed. */
  byRule: Partial<Record<RuleId, number>>;
  /** A tile where the deductions break the rules (the puzzle has no solution). */
  contradiction?: Contradiction;
  /** Every tile has all its lines: the logic has solved the puzzle. */
  solved: boolean;
}

/**
 * How many path segments each open tile must have: one at a path end, two
 * elsewhere. With fewer than two ends this is wrong for the missing ends'
 * tiles, so rules that rely on it may find contradictions or wrong marks.
 */
function needs(p: Puzzle): Int8Array {
  const ends = endpointCells(p);
  const need = new Int8Array(cellCount(p));
  for (const c of openCells(p)) need[c] = 2;
  for (const c of ends) need[c] = 1;
  return need;
}

/** Why the board's checkerboard colours rule out a path through every tile, or null if they don't. */
function parityProblem(p: Puzzle): { shaded: number; white: number; wrongEnds: number[]; why: string } | null {
  const shaded = (c: number) => (Math.floor(c / p.w) + (c % p.w)) % 2 === 1;
  const open = openCells(p);
  const s = open.filter(shaded).length;
  const w = open.length - s;
  const ends = endpointCells(p).slice(0, 2);
  const mix = `The board has ${s} dark and ${w} light tiles`;
  // The path alternates colours: over every tile, the two colours differ by at most one, and an
  // odd count puts both ends on the commoner colour; an even one, one end on each.
  if (Math.abs(s - w) > 1) return { shaded: s, white: w, wrongEnds: [], why: `${mix}, but a path through every tile alternates colours, so they can differ by one at most.` };
  if (s !== w) {
    const wrong = ends.filter((c) => shaded(c) !== s > w);
    if (wrong.length) {
      const common = s > w ? 'dark' : 'light';
      return { shaded: s, white: w, wrongEnds: wrong, why: `${mix}, so both ends of the path must be on ${common} tiles, but ${wrong.length === 1 ? 'one is' : 'both are'} on ${s > w ? 'light' : 'dark'}.` };
    }
  } else if (ends.length === 2 && shaded(ends[0]) === shaded(ends[1])) {
    return { shaded: s, white: w, wrongEnds: ends, why: `${mix}, so one end of the path must be on each colour, but both are on ${shaded(ends[0]) ? 'dark' : 'light'} tiles.` };
  }
  return null;
}

/**
 * The whole board's checkerboard colours, as a contradiction: the colours of a path through
 * every tile alternate, so the counts and the ends' colours have to fit. Its fix cells are the
 * tiles whose change alone (open made black, black made open; not an end) makes them fit.
 */
export function boardParity(p: Puzzle): Contradiction | null {
  const bad = parityProblem(p);
  if (!bad) return null;
  const ends = new Set(endpointCells(p));
  const fixCells: number[] = [];
  for (let c = 0; c < cellCount(p); c++) {
    if (ends.has(c)) continue;
    const blocked = new Set(p.blocked);
    if (blocked.has(c)) blocked.delete(c);
    else blocked.add(c);
    if (!parityProblem({ ...p, blocked })) fixCells.push(c);
  }
  const open = openCells(p);
  return {
    cell: bad.wrongEnds[0] ?? open[0],
    cells: bad.wrongEnds,
    reason: bad.why,
    hint: `Something is off: ${bad.why[0].toLowerCase()}${bad.why.slice(1)}`,
    balance: { shaded: bad.shaded, white: bad.white },
    fixCells,
  };
}

/** One conclusion of one rule at one tile. */
export interface Deduction {
  rule: RuleId;
  cell: number;
  segments: number[];
  xs: number[];
  /** An area the deduction is about, to highlight. */
  cells?: number[];
  /** Explanation, for rules that work it out when deducing. */
  why?: string;
  /** How big the application is, for picking the simplest hint, when there is no area. */
  size?: number;
  /** One-step trial: the lines its supposition leads to, and the tiles where that breaks. */
  phantom?: number[];
  broken?: number[];
  /** Tiles of the area with a border out of it the path can still cross (open or already drawn), for picking the simplest hint. */
  exitTiles?: number;
}

type Analysis =
  | ({ kind: 'contradiction' } & Contradiction)
  | { kind: 'solved' }
  | { kind: 'open'; deductions: Deduction[] };

/** Loops this small (a 2×2 or 2×3 ring of tiles) are obvious: no X is needed to rule them out. */
const OBVIOUS_LOOP = 6;

/**
 * Borders that are closed because a tile next to them already has all its lines, or
 * because a line there would close an obvious little loop (OBVIOUS_LOOP tiles or fewer).
 * These are taken as understood: no rule step or hint is spent on them.
 */
function closedBorders(p: Puzzle, state: LogicState, need: Int8Array): Set<number> {
  const closed = new Set<number>();
  for (const c of openCells(p)) {
    const edges = cellEdges(p, c);
    if (edges.filter((e) => state.segments.has(e)).length !== need[c]) continue;
    for (const e of edges) if (!state.segments.has(e)) closed.add(e);
  }
  for (const { edge, size } of earlyLoopEdges(p, state, need)) if (size <= OBVIOUS_LOOP) closed.add(edge);
  return closed;
}

/** Everything the rules can conclude from a state (each deduction is new). */
/** Where Checkerboard looks for areas to check: one or two ways out on one colour. */
export type AreaSource = 'mincut' | 'mincut2';
export const AREA_SOURCES: AreaSource[] = ['mincut', 'mincut2'];

export interface LogicOptions {
  /** Only use Checkerboard on areas of at most this many tiles. */
  balanceMaxArea?: number;
  /** Which kinds of area to check (all of them if missing). */
  areaSources?: AreaSource[];
  /** A tile to look near first: the one-step trial tries the borders closest to it first (a one-shot's head). */
  focus?: number;
  /** Checkerboard only draws lines: no X marks from it (always so for a one-shot). */
  checkerboardLinesOnly?: boolean;
  /**
   * Tiles joined to a stroke: contradictions that touch none of them are passed over (Trial's
   * second look, for a break at the stroke behind one away from it).
   */
  near?: Set<number>;
}

/** Whether `near` is given and none of `cells` is in it. */
function far(near: Set<number> | undefined, cells: number[]): boolean {
  return !!near && !cells.some((c) => near.has(c));
}

function analyse(p: Puzzle, state: LogicState, enabled: Set<RuleId>, opts: LogicOptions = {}): Analysis {
  const need = needs(p);
  const open = openCells(p);
  const closed = closedBorders(p, state, need);
  const deductions: Deduction[] = [];
  const pieces = enabled.has('loopDodge') ? drawnPieces(p, state) : null;
  let allDone = true;
  for (const c of open) {
    const a = cellEdges(p, c).filter((e) => isUsableEdge(p, e) && !state.xs.has(e) && (state.segments.has(e) || !closed.has(e)));
    const drawn = a.filter((e) => state.segments.has(e));
    const free = a.filter((e) => !state.segments.has(e));
    if ((drawn.length > need[c] || a.length < need[c]) && far(opts.near, [c])) {
      allDone = false;
      continue;
    }
    if (drawn.length > need[c]) return { kind: 'contradiction', cell: c, reason: 'A tile has too many lines.', hint: TOO_MANY };
    if (a.length < need[c]) return { kind: 'contradiction', cell: c, reason: 'A tile has too few ways in or out.', hint: TOO_FEW };
    if (drawn.length < need[c]) allDone = false;

    if (drawn.length < need[c] && a.length === need[c]) {
      // Every remaining way out is needed.
      let rule: RuleId;
      // Two fresh ways out at an ordinary tile are a corner or a passage; anything
      // else (a partly drawn tile, or a path end) is continuing the path.
      if (drawn.length > 0 || need[c] === 1) rule = 'continue';
      else rule = isHorizontalEdge(p, free[0]) === isHorizontalEdge(p, free[1]) ? 'passages' : 'corners';
      if (enabled.has(rule)) deductions.push({ rule, cell: c, segments: free, xs: [] });
    }
    if (pieces && drawn.length === 0 && need[c] === 2 && a.length === 3) {
      const d = loopDodge(p, c, a, pieces);
      if (d) deductions.push(d);
    }
  }
  if (allDone) {
    // Every tile has its lines, but they may still not be one path: a closed loop apart from it.
    const check = checkSolution(p, state.segments);
    if (check.solved) return { kind: 'solved' };
    const cells = [...new Set([...check.loopEdges].flatMap((e) => edgeCells(p, e)))];
    if (far(opts.near, cells)) return { kind: 'open', deductions: [] };
    return { kind: 'contradiction', cell: cells[0] ?? open[0], cells: cells.length ? cells : undefined, reason: 'A closed loop is cut off from the path.', hint: CUT_OFF_LOOP };
  }
  if (enabled.has('noLoops')) {
    for (const { edge: e, size } of earlyLoopEdges(p, state, need)) {
      if (size <= OBVIOUS_LOOP) continue; // already closed: obvious
      deductions.push({ rule: 'noLoops', cell: edgeCells(p, e)[0], segments: [], xs: [e], size });
    }
  }
  if (enabled.has('noFinish')) deductions.push(...earlyFinishEdges(p, state, need, closed, open.length));
  if (enabled.has('noSeal')) deductions.push(...sealingEdges(p, state, need, closed));
  const sources = new Set(opts.areaSources ?? AREA_SOURCES);
  const maxArea = opts.balanceMaxArea ?? Infinity;
  if (enabled.has('bottlenecks') || enabled.has('balance')) {
    const found = areaRulesCached(p, state, need, closed, enabled, maxArea, sources, opts.focus, opts.near);
    if ('reason' in found) return { kind: 'contradiction', ...found };
    deductions.push(...found);
  }
  // Checkerboard rules that may only draw lines (always, for a one-shot): their X marks are
  // dropped (and a deduction with nothing else goes).
  if (opts.checkerboardLinesOnly || isOneShot(p)) {
    for (let i = deductions.length - 1; i >= 0; i--) {
      const d = deductions[i];
      if (d.rule !== 'balance') continue;
      if (d.segments.some((e) => !state.segments.has(e))) deductions[i] = { ...d, xs: [] };
      else deductions.splice(i, 1);
    }
  }
  // The board's colours rule out a path: said once the other rules have nothing left to draw,
  // so the logic still gets as far as it can first.
  if (!deductions.length) {
    const parity = boardParity(p);
    if (parity) return { kind: 'contradiction', ...parity };
  }
  // The trial is a last resort, and for one-shots only: only when nothing simpler draws a line at
  // the stroke's head (the focus).
  const atFocus = (d: Deduction) => opts.focus !== undefined && d.segments.some((e) => !state.segments.has(e) && edgeCells(p, e).includes(opts.focus!));
  if (enabled.has('trial') && isOneShot(p) && opts.focus !== undefined && !deductions.some(atFocus) && open.length <= TRIAL_MAX_TILES) {
    // If the board breaks with no supposition at all, every trial would "break" too and prove
    // anything: no trial then (the other rules get as far as they can and find what's wrong).
    const d = breaks(p, state) ? null : trialDeduction(p, state, closed, opts.focus);
    if (d) deductions.push(d);
  }
  return { kind: 'open', deductions };
}

/** The one-step trial only runs on boards up to this many tiles (it is slow). */
const TRIAL_MAX_TILES = 150;

/** The rules a trial runs: the quick, local ones. */
const TRIAL_RULES: RuleId[] = ['corners', 'passages', 'continue', 'noLoops', 'noFinish', 'noSeal', 'bottlenecks'];

/** How a state breaks, as far as the trial rules can tell. */
type Break = { phrase: string; cells: number[]; state: LogicState };

/**
 * Run the trial rules on a state, round after round (up to `maxRounds`), until they stall or the
 * state breaks: the state they reach, and how it broke (if it did). With `tip` (a one-shot), the
 * path first: while some rule puts a mark beside the path (the lines joined to `tip`), only those
 * marks go down; the rest of the board only when there is nothing to do on the path. With `nearOnly`
 * (and a tip), breaks away from the tiles joined to the tip are passed over.
 */
function quickRun(p: Puzzle, start: LogicState, maxRounds: number, tip?: number, nearOnly = false): { state: LogicState; broke: Break | null } {
  let state = start;
  for (let i = 0; i < maxRounds; i++) {
    // A one-shot's path never branches: if it would, going this way is wrong, whatever else follows.
    const fork = tip === undefined ? undefined : branchTile(p, state.segments, tip);
    if (fork !== undefined) return { state, broke: { phrase: FORK, cells: [fork], state } };
    const on = tip === undefined ? null : joinedTiles(p, state.segments, tip);
    const near = nearOnly && on ? on : undefined;
    const counts = <T extends { cells: number[] } | number[]>(found: T | null): found is T => !!found && !far(near, Array.isArray(found) ? found : found.cells);
    const loop = earlyLoop(p, state);
    if (counts(loop)) return { state, broke: { phrase: 'the lines would close a loop too soon', cells: loop, state } };
    const finish = earlyFinish(p, state);
    if (counts(finish)) return { state, broke: { phrase: 'the path would reach its end too soon', cells: finish, state } };
    const sealed = sealedArea(p, state);
    if (counts(sealed)) return { state, broke: { phrase: sealed.phrase, cells: sealed.cells, state } };
    let an = analyse(p, state, TRIAL_SET, near ? { near } : {});
    const beside = (e: number) => !!on && edgeCells(p, e).some((c) => on.has(c));
    const fresh = (d: Deduction) => [...d.segments.filter((e) => !state.segments.has(e)), ...d.xs.filter((e) => !state.xs.has(e))];
    if (on && an.kind === 'open') {
      const atPath = an.deductions.filter((d) => fresh(d).some(beside));
      if (atPath.length) an = { kind: 'open', deductions: atPath };
    }
    let step = stepFrom(p, state, an);
    // Deductions that clash away from the stroke are dropped (near only).
    while (near && an.kind === 'open' && step.contradiction?.reason === DISAGREE) {
      const e = clashingBorder(state, an.deductions);
      if (e === undefined || !far(near, edgeCells(p, e))) break;
      an = { kind: 'open', deductions: an.deductions.filter((d) => !d.segments.includes(e) && !d.xs.includes(e)) };
      step = stepFrom(p, state, an);
    }
    if (step.contradiction) {
      const c = step.contradiction;
      // Two rules (or one rule, two ways) at once: one draws a line where another puts an X.
      const clash = an.kind === 'open' && c.reason === DISAGREE ? clashingBorder(state, an.deductions) : undefined;
      if (clash !== undefined) {
        const at = { segments: new Set([...state.segments, clash]), xs: state.xs };
        return { state, broke: { phrase: i ? 'the quick rules would soon need a line and an X on the same border' : 'a border would need both a line and an X', cells: edgeCells(p, clash), state: at } };
      }
      const phrase =
        c.reason === 'A tile has too many lines.'
          ? 'a tile would end up with too many lines'
          : c.reason === 'A tile has too few ways in or out.'
            ? 'a tile would be left with too few ways in or out'
            : 'the rules would contradict each other';
      return { state, broke: { phrase: i ? `the quick rules would soon find that ${phrase}` : phrase, cells: c.cells ?? [c.cell], state } };
    }
    if (step.solved || (!step.segments.length && !step.xs.length) || an.kind !== 'open') break;
    // One mark a round, so the trial reads as a chain: the simplest deduction's first mark (one
    // beside the path first). Rules that clash this round were caught above, all at once.
    const d = simplest(an.deductions.filter((x) => fresh(x).length), HINT_ORDER)!;
    const lines = d.segments.filter((e) => !state.segments.has(e));
    const xs = d.xs.filter((e) => !state.xs.has(e));
    const mark = [...lines.filter(beside), ...lines, ...xs.filter(beside), ...xs][0];
    state = lines.includes(mark) ? { segments: new Set([...state.segments, mark]), xs: state.xs } : { segments: state.segments, xs: new Set([...state.xs, mark]) };
  }
  return { state, broke: null };
}

const TRIAL_SET = new Set(TRIAL_RULES);
const DISAGREE = 'The rules disagree about a border.';
/** A one-shot trial's path branching: said plainly, however far the path got. */
const FORK = 'the rules would contradict each other';

/** A border some deduction draws a line on while another (or the board) has an X there. */
function clashingBorder(state: LogicState, ds: Deduction[]): number | undefined {
  const xs = new Set([...state.xs, ...ds.flatMap((d) => d.xs)]);
  return ds.flatMap((d) => d.segments).find((e) => xs.has(e));
}

/** The tiles joined to `tip` through lines (with `tip` itself). */
function joinedTiles(p: Puzzle, segments: Iterable<number>, tip: number): Set<number> {
  const joined = new Set([tip]);
  const lines = [...segments];
  for (let grew = true; grew; ) {
    grew = false;
    for (const e of lines) {
      const [x, y] = edgeCells(p, e);
      if (joined.has(x) === joined.has(y)) continue;
      joined.add(x).add(y);
      grew = true;
    }
  }
  return joined;
}

/** A tile joined to `tip` through lines with more lines than it can have (the path branches there). */
function branchTile(p: Puzzle, segments: Set<number>, tip: number): number | undefined {
  const need = needs(p);
  const degree = new Int32Array(cellCount(p));
  for (const e of segments) for (const c of edgeCells(p, e)) degree[c]++;
  return [...joinedTiles(p, segments, tip)].find((c) => degree[c] > need[c]);
}

/** Does this state break, as far as the trial rules can tell? Returns how. */
function breaks(p: Puzzle, start: LogicState): Break | null {
  return quickRun(p, start, 2 * edgeCount(p) + 1).broke;
}

/**
 * A one-shot's version of `breaks`: from a supposition at the stroke's head, run the quick rules
 * (the path first: see quickRun) until they stall (or break), then keep only the lines joined
 * (through lines) to the head, dropping every other line and X mark they drew: only the path carried on
 * counts. Breaks if that path does, or if the run broke at a tile of it (rules clashing there at
 * once: a line and an X on one of its borders, too many lines into one of its tiles); else again
 * from it, while it grows. A break away from the path stops a run before it may reach one at the
 * path, so when one did, look again passing over those.
 */
function strokeBreaks(p: Puzzle, start: LogicState, head: number): Break | null {
  const { broke, farBreak } = strokeRuns(p, start, head, false);
  return broke || !farBreak ? broke : strokeRuns(p, start, head, true).broke;
}

/** The break `strokeBreaks` looks for, and whether a run broke away from the path. */
function strokeRuns(p: Puzzle, start: LogicState, head: number, nearOnly: boolean): { broke: Break | null; farBreak: boolean } {
  let state = start;
  let farBreak = false;
  for (;;) {
    const run = quickRun(p, state, 2 * edgeCount(p) + 1, head, nearOnly);
    const joined = new Set([head]);
    const kept = new Set(state.segments);
    for (const e of kept) edgeCells(p, e).forEach((c) => joined.add(c));
    for (let grew = true; grew; ) {
      grew = false;
      for (const e of run.state.segments) {
        if (kept.has(e)) continue;
        const [x, y] = edgeCells(p, e);
        if (!joined.has(x) && !joined.has(y)) continue;
        kept.add(e);
        joined.add(x).add(y);
        grew = true;
      }
    }
    const next: LogicState = { segments: kept, xs: start.xs };
    const atPath = run.broke && run.broke.cells.some((c) => joined.has(c)) ? run.broke : null;
    if (run.broke && !atPath) farBreak = true;
    const broke = atPath ?? quickRun(p, next, 1, head, nearOnly).broke;
    if (broke) return { broke: kept.size > start.segments.size + 1 && broke.phrase !== FORK ? { ...broke, phrase: `carrying the path on, ${broke.phrase}` } : broke, farBreak };
    if (kept.size === state.segments.size) return { broke: null, farBreak };
    state = next;
  }
}

/** Tiles of a loop among the lines (a path never closes one). */
function earlyLoop(p: Puzzle, state: LogicState): number[] | null {
  const n = cellCount(p);
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]];
    return x;
  };
  for (const e of state.segments) {
    const [a, b] = edgeCells(p, e);
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) {
      parent[ra] = rb;
      continue;
    }
    return openCells(p).filter((c) => find(c) === ra);
  }
  return null;
}

/** Tiles of a path joining both ends while open tiles are left off it (it finishes too soon). */
function earlyFinish(p: Puzzle, state: LogicState): number[] | null {
  const [s, t] = endpointCells(p);
  if (s === undefined || t === undefined) return null;
  const on = new Set([s]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const e of state.segments) {
      const [a, b] = edgeCells(p, e);
      if (on.has(a) === on.has(b)) continue;
      on.add(a).add(b);
      grew = true;
    }
  }
  return on.has(t) && on.size < openCells(p).length ? [...on] : null;
}

/**
 * Tiles the path could no longer cover, or null: some tiles walled off from the rest (by X marks,
 * walls and full tiles), or joined to it by a single border with no end of the path among them,
 * or an area of tiles with no lines yet that has too few ways out (two, one
 * in and one out, with no end of the path in it; one with one end; two again with both, unless it
 * is the whole board).
 */
function sealedArea(p: Puzzle, state: LogicState): { phrase: string; cells: number[] } | null {
  const ends = endpointCells(p);
  if (ends.length < 2) return null;
  const need = needs(p);
  const cells = openCells(p);
  const n = cellCount(p);
  const degree = new Int32Array(n);
  for (const e of state.segments) for (const c of edgeCells(p, e)) degree[c]++;
  // The borders a path can still cross: its lines, and open borders between tiles with room left.
  const ways: number[][] = Array.from({ length: n }, () => []);
  for (let e = 0; e < edgeCount(p); e++) {
    if (!isUsableEdge(p, e) || state.xs.has(e)) continue;
    const [a, b] = edgeCells(p, e);
    if (!state.segments.has(e) && (degree[a] >= need[a] || degree[b] >= need[b])) continue;
    ways[a].push(e);
    ways[b].push(e);
  }
  const other = (e: number, c: number) => edgeCells(p, e).find((x) => x !== c)!;
  const spread = (from: number, within: (c: number) => boolean) => {
    const seen = new Set([from]);
    const queue = [from];
    for (let i = 0; i < queue.length; i++)
      for (const e of ways[queue[i]]) {
        const m = other(e, queue[i]);
        if (seen.has(m) || !within(m)) continue;
        seen.add(m);
        queue.push(m);
      }
    return queue;
  };
  const all = spread(cells[0], () => true);
  if (all.length < cells.length) {
    const inAll = new Set(all);
    const rest = cells.filter((c) => !inAll.has(c));
    return { phrase: 'some tiles would be sealed off', cells: all.length < rest.length ? all : rest };
  }
  const isEnd = new Set(ends);
  // A border that alone joins some tiles to the rest: the path crosses it once at most, so those
  // tiles need an end of the path (and the rest the other one).
  const order = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  const endsUnder = new Int32Array(n);
  const under: number[][] = Array.from({ length: n }, () => []);
  const stack: { c: number; via: number; i: number }[] = [{ c: cells[0], via: -1, i: 0 }];
  let time = 0;
  order[cells[0]] = low[cells[0]] = time++;
  endsUnder[cells[0]] = isEnd.has(cells[0]) ? 1 : 0;
  while (stack.length) {
    const top = stack[stack.length - 1];
    if (top.i < ways[top.c].length) {
      const e = ways[top.c][top.i++];
      if (e === top.via) continue;
      const m = other(e, top.c);
      if (order[m] >= 0) {
        low[top.c] = Math.min(low[top.c], order[m]);
        continue;
      }
      order[m] = low[m] = time++;
      endsUnder[m] = isEnd.has(m) ? 1 : 0;
      stack.push({ c: m, via: e, i: 0 });
      continue;
    }
    stack.pop();
    const up = stack[stack.length - 1];
    if (!up) break;
    low[up.c] = Math.min(low[up.c], low[top.c]);
    endsUnder[up.c] += endsUnder[top.c];
    under[up.c].push(top.c);
    if (low[top.c] > order[up.c] && endsUnder[top.c] !== 1) {
      const side: number[] = [];
      const todo = [top.c];
      while (todo.length) {
        const c = todo.pop()!;
        side.push(c);
        todo.push(...under[c]);
      }
      const inSide = new Set(side);
      const cut = endsUnder[top.c] === 0 ? side : cells.filter((c) => !inSide.has(c));
      return { phrase: 'some tiles would be left with only one way in and out', cells: cut };
    }
  }
  const done = new Set<number>();
  for (const c of cells) {
    if (degree[c] || done.has(c)) continue;
    const area = spread(c, (m) => !degree[m]);
    area.forEach((m) => done.add(m));
    if (area.length === cells.length) continue;
    const inArea = new Set(area);
    const endsIn = area.filter((m) => isEnd.has(m)).length;
    const wanted = endsIn === 1 ? 1 : 2;
    // Ways out, at most as many into a tile as it has room for.
    const into = new Map<number, number>();
    for (const m of area) for (const e of ways[m]) {
      const t = other(e, m);
      if (!inArea.has(t)) into.set(t, (into.get(t) ?? 0) + 1);
    }
    let out = 0;
    for (const [t, k] of into) out += Math.min(k, need[t] - degree[t]);
    if (out < wanted) return { phrase: endsIn === 1 ? 'some tiles would be left with no way in' : 'some tiles would be left without a way both in and out', cells: area };
  }
  return null;
}

/**
 * One-step trial: try a line (then an X) on each open border and run the quick rules; if that
 * breaks, the border must be the other way. Borders nearest `focus` (a one-shot's head) are
 * tried first, since only a move there helps the stroke.
 */
function trialDeduction(p: Puzzle, state: LogicState, closed: Set<number>, focus?: number): Deduction | null {
  let borders = openBorders(p, state, closed);
  // A one-shot (its stroke's head the focus): only the head's borders (see strokeBreaks).
  if (focus !== undefined) borders = borders.filter((e) => edgeCells(p, e).includes(focus));
  const test = (st: LogicState, e: number, line: boolean) => {
    if (focus === undefined) return breaks(p, st);
    const tip = line ? edgeCells(p, e).find((c) => c !== focus)! : focus;
    return strokeBreaks(p, st, tip);
  };
  // The lines the supposition leads to, for showing faintly (the supposed line among them).
  const phantom = (b: { state: LogicState }) => [...b.state.segments].filter((x) => !state.segments.has(x));
  // A one-shot tries a line on each of the head's borders first: showing where a wrong turn
  // leads (so it gets an X) reads better than supposing an X.
  const order: [number, boolean][] = focus === undefined ? borders.flatMap((e) => [[e, true], [e, false]] as [number, boolean][]) : [...borders.map((e) => [e, true] as [number, boolean]), ...borders.map((e) => [e, false] as [number, boolean])];
  for (const [e, line] of order) {
    const [a] = edgeCells(p, e);
    if (line) {
      const withLine = test({ segments: new Set([...state.segments, e]), xs: state.xs }, e, true);
      if (withLine) {
        return { rule: 'trial', cell: a, cells: withLine.cells, segments: [], xs: [e], phantom: phantom(withLine), broken: withLine.cells, why: `Suppose the highlighted border had a line: then ${withLine.phrase}. So it gets an X.` };
      }
    } else {
      const withX = test({ segments: state.segments, xs: new Set([...state.xs, e]) }, e, false);
      if (withX) {
        return { rule: 'trial', cell: a, cells: withX.cells, segments: [e], xs: [], phantom: phantom(withX), broken: withX.cells, why: `Suppose the highlighted border had an X: then ${withX.phrase}. So the path must go through it.` };
      }
    }
  }
  return null;
}

/** Every deduction the rules make from a state (empty if stuck, solved or contradictory). */
export function deductions(p: Puzzle, state: LogicState, rules: Iterable<RuleId>, opts: LogicOptions = {}): Deduction[] {
  const an = analyse(p, state, new Set(rules), opts);
  return an.kind === 'open' ? an.deductions : [];
}

export function logicStep(p: Puzzle, state: LogicState, rules: Iterable<RuleId>, opts: LogicOptions = {}): StepResult {
  return stepFrom(p, state, analyse(p, state, new Set(rules), opts));
}

/** The marks an analysis adds, checked for rules that disagree. */
function stepFrom(p: Puzzle, state: LogicState, an: Analysis): StepResult {
  const result: StepResult = { segments: [], xs: [], byRule: {}, solved: false };
  if (an.kind === 'contradiction') {
    const { kind: _, ...c } = an;
    result.contradiction = c;
    return result;
  }
  if (an.kind === 'solved') {
    result.solved = true;
    return result;
  }
  const addSeg = new Map<number, RuleId>();
  const addX = new Map<number, RuleId>();
  for (const d of an.deductions) {
    // The first (simplest) rule to find a mark gets the credit.
    for (const e of d.segments) if (!addSeg.has(e)) addSeg.set(e, d.rule);
    for (const e of d.xs) if (!addX.has(e)) addX.set(e, d.rule);
  }
  for (const [e, rule] of addSeg) {
    if (addX.has(e) || state.xs.has(e)) {
      result.contradiction = {
        cell: edgeCells(p, e)[0],
        reason: DISAGREE,
        hint: 'Something is off: the highlighted tile has a border that must be both a line and an X — check your lines and X marks nearby.',
      };
      return result;
    }
    if (state.segments.has(e)) continue;
    result.segments.push(e);
    result.byRule[rule] = (result.byRule[rule] ?? 0) + 1;
  }
  for (const [e, rule] of addX) {
    if (state.xs.has(e) || state.segments.has(e)) continue;
    result.xs.push(e);
    result.byRule[rule] = (result.byRule[rule] ?? 0) + 1;
  }
  return result;
}

/**
 * Rules grouped from cheapest to most expensive, for running them to the end quickly.
 * (Hints use HINT_ORDER instead: there the choice of move matters, here only speed.)
 */
const SPEED_TIERS: RuleId[][] = [
  ['continue', 'corners', 'passages', 'noLoops', 'noFinish', 'loopDodge'],
  ['noSeal'],
  ['bottlenecks', 'balance'],
  ['trial'],
];

/**
 * One round of deductions, cheapest rules first: stop at the first group of rules that
 * finds anything. Applying cheap moves before computing expensive ones reaches the same
 * end, since each rule only ever adds marks that hold in every solution.
 */
export function fastStep(p: Puzzle, state: LogicState, rules: Iterable<RuleId>, opts: LogicOptions = {}): StepResult {
  const chosen = new Set(rules);
  const tiered = new Set(SPEED_TIERS.flat());
  // Rules not in any group (none today) run with the expensive ones, before the trial.
  const tiers = [...SPEED_TIERS.slice(0, -1), [...chosen].filter((r) => !tiered.has(r)), SPEED_TIERS.at(-1)!];
  let last: StepResult = { segments: [], xs: [], byRule: {}, solved: false };
  for (const tier of tiers) {
    const use = tier.filter((r) => chosen.has(r));
    if (!use.length) continue;
    last = logicStep(p, state, use, opts);
    if (last.contradiction || last.solved || last.segments.length || last.xs.length) return last;
  }
  return last;
}

/** Where running the rules to the end got to. */
export interface LogicRun {
  state: LogicState;
  /** How many rounds of deductions were applied. */
  rounds: number;
  solved: boolean;
  contradiction?: Contradiction;
}

/** Apply every deduction the rules find, round after round, until they find nothing more. */
export function runLogic(p: Puzzle, rules: Iterable<RuleId>, start: LogicState = { segments: new Set(), xs: new Set() }, opts: LogicOptions = {}): LogicRun {
  const chosen = [...rules];
  let state = start;
  // Every round adds a mark, so there can't be more rounds than borders.
  const limit = edgeCount(p) + 1;
  for (let rounds = 0; rounds < limit; rounds++) {
    const step = fastStep(p, state, chosen, opts);
    if (step.contradiction) return { state, rounds, solved: false, contradiction: step.contradiction };
    if (step.solved) return { state, rounds, solved: true };
    if (!step.segments.length && !step.xs.length) return { state, rounds, solved: false };
    state = applyStep(state, step);
  }
  return { state, rounds: limit, solved: false };
}

/** The rules outside the editor's "Easy rules" group. */
export const ADVANCED_RULES: RuleId[] = ['loopDodge', 'balance', 'trial'];

/** One hint a player needed: its rule, and for area rules how many tiles the area had. */
export interface HintStep {
  rule: RuleId;
  area?: number;
}

/**
 * One step of a hint journey, for watching it: the board after the easy rules ran to the end,
 * or after one hint (with the rule, and the tiles it's about).
 */
export interface JourneyFrame {
  kind: 'easy' | 'hint';
  segments: number[];
  xs: number[];
  rule?: RuleId;
  focus?: number[];
  /** A One-step trial hint: its supposition's lines (drawn faintly), and where it breaks. */
  phantom?: number[];
  broken?: number[];
}
/** Receives each step of a hint journey as it's taken. */
export type JourneyWatcher = (f: JourneyFrame) => void;
const frameOf = (p: Puzzle, kind: 'easy' | 'hint', s: LogicState, d?: Deduction): JourneyFrame => {
  if (!d) return { kind, segments: [...s.segments], xs: [...s.xs] };
  // A hint shows the tiles a player's hint would (see hintPrompt), and for a One-step trial its
  // supposition's lines and where they break (see trialPreview).
  const focus = hintPrompt(p, s, d).cells;
  const t = d.rule === 'trial' ? trialPreview(p, s.segments, d) : null;
  return { kind, segments: [...s.segments], xs: [...s.xs], rule: d.rule, focus, ...(t ? { phantom: t.phantom, broken: t.broken.filter((c) => !focus.includes(c)) } : {}) };
};

/**
 * What a One-step trial hint shows besides its tiles: the lines its supposition leads to (for a
 * one-shot only those carrying the stroke on from its head, and those where it breaks), drawn
 * faintly, and the tiles where it breaks.
 */
export function trialPreview(p: Puzzle, drawn: Set<number>, d: Deduction): { phantom: number[]; broken: number[] } {
  const broken = d.broken ?? [];
  let phantom = (d.phantom ?? []).filter((e) => !drawn.has(e));
  if (phantom.length && isOneShot(p)) {
    const on = strokeFrom(p, new Set([...drawn, ...phantom])).lines;
    const inBroken = new Set(broken);
    phantom = phantom.filter((e) => on.has(e) || edgeCells(p, e).every((c) => inBroken.has(c)));
  }
  return { phantom, broken };
}

/**
 * What solving is like for a player who applies the easy rules until they get stuck, then
 * asks for a hint, and repeats: the hints they'd need, in order, and whether that finishes
 * the puzzle or leaves them stuck with no hint to give.
 */
export function hintJourney(p: Puzzle, opts: LogicOptions = {}, watch?: JourneyWatcher, rules?: RuleId[]): { steps: HintStep[]; outcome: 'solved' | 'stuck' } {
  // (With `rules`, only those: its easy ones drawn freely, all of them for hints.)
  const easy = (rules ?? ALL_RULES).filter((r) => !ADVANCED_RULES.includes(r));
  const hintRules = rules ?? HINT_ORDER;
  const steps: HintStep[] = [];
  let state: LogicState = { segments: new Set(), xs: new Set() };
  for (let i = 0; i <= edgeCount(p); i++) {
    const run = runLogic(p, easy, state, opts);
    if (watch && run.state.segments.size + run.state.xs.size > state.segments.size + state.xs.size) watch(frameOf(p, 'easy', run.state));
    state = run.state;
    if (run.solved) return { steps, outcome: 'solved' };
    if (run.contradiction) return { steps, outcome: 'stuck' };
    // Stuck on the easy rules: take the hint the Hint button would give.
    const h = findHint(p, state, hintRules, opts);
    if (h.kind === 'solved') return { steps, outcome: 'solved' };
    if (h.kind !== 'deduction') return { steps, outcome: 'stuck' };
    const d = h.deduction;
    // Only the area rules report a size.
    const areaRule = d.rule === 'balance' || d.rule === 'bottlenecks';
    steps.push(areaRule && d.cells ? { rule: d.rule, area: d.cells.length } : { rule: d.rule });
    state = applyStep(state, { segments: d.segments, xs: d.xs, byRule: {}, solved: false });
    watch?.(frameOf(p, 'hint', state, d));
  }
  return { steps, outcome: 'stuck' };
}

/** How hidden the moves are, round by round (see `searchMetrics`). */
export interface SearchMetrics {
  /** The most undecided borders per available move at any round: high when one move hides on an open board. */
  tightest: number;
  /** Undecided borders per available move, added up over every round: the whole search. */
  effort: number;
  /** Rounds where the easy rules had nothing and all the rules were needed. */
  hardRounds: number;
  /** The rules ran out (or contradicted) before the end. */
  stuck: boolean;
}

/**
 * How hard the moves are to find. In each round, count the places a move can be made (the
 * easy rules' moves, or when there are none, every rule's), then make them (only the hint's
 * move, when the easy rules had none, as in `hintJourney`). A place is a
 * group of deductions sharing a mark, so a corner's two lines, or a line both of its tiles
 * force, are one place. Each round scores undecided borders per place: one move on a mostly
 * open board scores high, the last move on a nearly full one scores low.
 */
export function searchMetrics(p: Puzzle, opts: LogicOptions = {}): SearchMetrics {
  const easy = new Set(ALL_RULES.filter((r) => !ADVANCED_RULES.includes(r)));
  const all = new Set(ALL_RULES);
  const need = needs(p);
  const out: SearchMetrics = { tightest: 0, effort: 0, hardRounds: 0, stuck: false };
  let state: LogicState = { segments: new Set(), xs: new Set() };
  for (let i = 0; i <= edgeCount(p); i++) {
    let an = analyse(p, state, easy, opts);
    let hard = false;
    if (an.kind === 'open' && !an.deductions.length) {
      an = analyse(p, state, all, opts);
      hard = true;
    }
    if (an.kind === 'solved') return out;
    if (an.kind === 'contradiction' || !an.deductions.length) {
      out.stuck = true;
      return out;
    }
    if (hard) out.hardRounds++;
    const places = movePlaces(an.deductions, state);
    const closed = closedBorders(p, state, need);
    let undecided = 0;
    for (let e = 0; e < edgeCount(p); e++) {
      if (isUsableEdge(p, e) && !state.segments.has(e) && !state.xs.has(e) && !closed.has(e)) undecided++;
    }
    const score = undecided / Math.max(1, places);
    out.tightest = Math.max(out.tightest, score);
    out.effort += score;
    // Easy moves are all made at once; a hard round makes just the move a hint would show, as in
    // the hint journey, and the easy rules carry on from there.
    const pick = hard ? simplest(an.deductions) : undefined;
    const step = stepFrom(p, state, pick ? { kind: 'open', deductions: [pick] } : an);
    if (step.contradiction || (!step.segments.length && !step.xs.length)) {
      out.stuck = true;
      return out;
    }
    state = applyStep(state, step);
  }
  out.stuck = true;
  return out;
}

/** Groups of deductions that share a new mark: each group is one place to make a move. */
function movePlaces(ds: Deduction[], state: LogicState): number {
  const parent = ds.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const byEdge = new Map<number, number>();
  const fresh = new Set<number>();
  ds.forEach((d, i) => {
    for (const e of [...d.segments, ...d.xs]) {
      if (state.segments.has(e) || state.xs.has(e)) continue;
      fresh.add(i);
      const j = byEdge.get(e);
      if (j === undefined) byEdge.set(e, i);
      else parent[find(i)] = find(j);
    }
  });
  return new Set([...fresh].map(find)).size;
}

/** Simplest rules first: the order hints are chosen in. */
export const HINT_ORDER: RuleId[] = ['continue', 'corners', 'passages', 'noLoops', 'noFinish', 'bottlenecks', 'noSeal', 'loopDodge', 'balance'];
/**
 * A one-shot's hints: HINT_ORDER, with the One-step trial at the stroke's head before the
 * checkerboard rules (all but the small steps: see smallBalance and findStrokeHint).
 */
export const STROKE_HINT_ORDER: RuleId[] = [...HINT_ORDER.filter((r) => r !== 'balance'), 'trial', 'balance'];
/** A small Checkerboard step: an area of up to 7 tiles drawing at most one line (2 points, the fewest; one-shots take it before the trial). */
export function smallBalance(d: Deduction): boolean {
  return d.rule === 'balance' && (d.cells?.length ?? 0) <= 7 && d.segments.length <= 1;
}
/** HINT_ORDER with the One-step trial last, used only when it is passed in explicitly. */
const HINT_ORDER_ALL: RuleId[] = [...HINT_ORDER, 'trial'];

const TOO_MANY = 'Something is off: the highlighted tile has more lines than the path can use there.';
const CUT_OFF_LOOP = 'Something is off: the highlighted lines close into a loop, apart from the path between the arrows.';
const TOO_FEW = 'Something is off: the highlighted tile has too few ways in or out left — check the X marks around it.';

export type Hint =
  | { kind: 'deduction'; deduction: Deduction; text: string }
  | { kind: 'mistake'; cell: number; cells?: number[]; fixCells?: number[]; reason?: string; text: string }
  | { kind: 'solved'; text: string }
  | { kind: 'none'; text: string };

/**
 * The single simplest thing the rules can tell the player about their board,
 * with an explanation.
 */
export function findHint(p: Puzzle, state: LogicState, rules: Iterable<RuleId> = HINT_ORDER, opts: LogicOptions = {}): Hint {
  const allowed = new Set(rules);
  const order = HINT_ORDER_ALL.filter((r) => allowed.has(r));
  const an = analyse(p, state, new Set(order), opts);
  if (an.kind === 'contradiction') return { kind: 'mistake', cell: an.cell, cells: an.cells, fixCells: an.fixCells, reason: an.reason, text: an.hint };
  if (an.kind === 'solved') return { kind: 'solved', text: 'Every tile already has its lines.' };
  const d = simplest(an.deductions, order);
  if (d) return { kind: 'deduction', deduction: d, text: explain(p, state, d) };
  return { kind: 'none', text: 'No hint available.' };
}

/**
 * A one-shot's stroke: its tiles in order from the entrance tile, along `segments` as far as
 * they go (lines not joined to it are left out), and the lines it uses.
 */
export function strokeFrom(p: Puzzle, segments: Set<number>): { tiles: number[]; lines: Set<number> } {
  let cur = portCell(p, p.endpoints[0].port);
  const tiles = [cur];
  const lines = new Set<number>();
  for (;;) {
    const e = cellEdges(p, cur).find((x) => segments.has(x) && !lines.has(x) && !tiles.includes(edgeCells(p, x).find((c) => c !== cur)!));
    if (e === undefined) return { tiles, lines };
    cur = edgeCells(p, e).find((c) => c !== cur)!;
    tiles.push(cur);
    lines.add(e);
  }
}

/**
 * One-shot mode's hint: the simplest deduction (with `rules`) that forces the stroke's next
 * line out of `head`, from the stroke and the X marks `xs` (no lines off the stroke). Where no
 * rule draws that line yet, the hint is an X-mark move that leads to it: with the simplest
 * rules first (then one more rule at a time), rule out borders until a rule draws the line, and
 * give the first X marks that line relies on, as in "No early finish rules out going up" (and
 * a follow-up hint: "so Continue goes right"). An easy rule's X marks beat a harder rule's line.
 */
export function findStrokeHint(p: Puzzle, stroke: Set<number>, head: number, opts: LogicOptions = {}, rules: Iterable<RuleId> = STROKE_HINT_ORDER, xs: Set<number> = new Set()): Hint {
  const base: LogicState = { segments: stroke, xs };
  // The one-step trial looks at the head first: only a move there carries the stroke on.
  opts = { ...opts, focus: head };
  const allowed = new Set(rules);
  const order = STROKE_HINT_ORDER.filter((r) => allowed.has(r));
  const all = analyse(p, base, new Set(order), opts);
  if (all.kind === 'contradiction') return { kind: 'mistake', cell: all.cell, cells: all.cells, fixCells: all.fixCells, reason: all.reason, text: all.hint };
  if (all.kind === 'solved') return { kind: 'solved', text: 'Every tile already has its lines.' };
  const next = (d: Deduction) => d.segments.find((e) => !stroke.has(e) && edgeCells(p, e).includes(head));
  // The simplest rules first: with each, a line straight away, or else after X marks on the head's borders.
  let found: Deduction | undefined;
  // The X-mark deductions of each round, in order.
  let crossed: Deduction[][] = [];
  const atHead = new Set(cellEdges(p, head));
  // Each stage adds the next rule; but before the trial, a stage with only the small
  // checkerboard steps (the trial comes before the bigger ones).
  const stages: { use: Set<RuleId>; small?: boolean }[] = [];
  for (let k = 1; k <= order.length; k++) {
    if (order[k - 1] === 'trial' && allowed.has('balance')) stages.push({ use: new Set([...order.slice(0, k - 1), 'balance']), small: true });
    stages.push({ use: new Set(order.slice(0, k)) });
  }
  for (let k = 0; !found && k < stages.length; k++) {
    const { use, small } = stages[k];
    const ok = (x: Deduction) => !small || x.rule !== 'balance' || smallBalance(x);
    let state = base;
    crossed = [];
    for (let round = 0; !found && round <= edgeCount(p); round++) {
      const an = round === 0 && k === stages.length - 1 ? all : analyse(p, state, use, opts);
      if (an.kind !== 'open') break;
      const ds = an.deductions.filter(ok);
      found = simplest(ds.filter((x) => next(x) !== undefined), order);
      if (found) break;
      // Only X marks on the head's own borders carry over: X marks further off would stand in for
      // working on the board away from the head, as in a classic puzzle.
      const fresh = ds.map((x) => ({ ...x, xs: x.xs.filter((e) => atHead.has(e)) })).filter((x) => x.xs.some((e) => !state.xs.has(e)));
      if (!fresh.length) break;
      crossed.push(fresh);
      state = { segments: stroke, xs: new Set([...state.xs, ...fresh.flatMap((x) => x.xs)]) };
    }
  }
  const d = found;
  if (!d) return { kind: 'none', text: 'The rules can’t tell where the stroke goes next from here.' };
  if (crossed.length) {
    // X marks first: the line relies on those on the borders of the tiles it's about (its
    // area, or its tile) or beside the head, and they on others in turn. Each X is put down by
    // the simplest deduction of the earliest round that found it; the hint is the first of them.
    const roundOf = new Map<number, number>();
    crossed.forEach((ds, i) => ds.forEach((x) => x.xs.forEach((e) => roundOf.has(e) || roundOf.set(e, i))));
    const touching = (x: Deduction) => [...(x.cells ?? [x.cell]), x === d ? head : x.cell].flatMap((c) => cellEdges(p, c));
    const used = new Set<Deduction>();
    const todo = touching(d);
    const seen = new Set<number>();
    while (todo.length) {
      const e = todo.pop()!;
      if (seen.has(e) || !roundOf.has(e)) continue;
      seen.add(e);
      const by = simplest(crossed[roundOf.get(e)!].filter((x) => x.xs.includes(e)), order)!;
      if (used.has(by)) continue;
      used.add(by);
      for (const f of touching(by)) if (!by.xs.includes(f)) todo.push(f);
    }
    const first = simplest(crossed[0].filter((x) => used.has(x)), order) ?? simplest(crossed[0], order)!;
    return { kind: 'deduction', deduction: { ...first, segments: [], xs: first.xs.filter((e) => !xs.has(e)) }, text: explain(p, base, first) };
  }
  // Show only the lines that carry the stroke on, one after another from its tip (a corner's
  // two lines, say); the rule may force others elsewhere too.
  const chain = [next(d)!];
  let tip = edgeCells(p, chain[0]).find((c) => c !== head)!;
  for (;;) {
    const e = d.segments.find((x) => !stroke.has(x) && !chain.includes(x) && edgeCells(p, x).includes(tip));
    if (e === undefined) break;
    chain.push(e);
    tip = edgeCells(p, e).find((c) => c !== tip)!;
  }
  return { kind: 'deduction', deduction: { ...d, segments: chain, xs: [] }, text: explain(p, base, d) };
}

/**
 * A one-shot drawn as far as `rules` force it, one hint at a time from the stroke in `start`
 * (only the lines joined to the entrance count).
 */
/** The rules a suggested fix must pass: once made, they find no contradiction (starting from `segments`). */
export interface LogicCheck {
  rules: RuleId[];
  opts?: LogicOptions;
  segments?: number[];
}

/**
 * The contradiction the rules find in a puzzle, if any: what Auto-apply would show (for a
 * one-shot whose stroke gets stuck, the rules then run over the whole board).
 */
export function logicContradiction(p: Puzzle, check: LogicCheck): Contradiction | undefined {
  const start = { segments: new Set(check.segments ?? []), xs: new Set<number>() };
  if (!isOneShot(p)) return runLogic(p, check.rules, start, check.opts).contradiction;
  const run = runStroke(p, check.rules, start, check.opts);
  if (run.contradiction || run.solved) return run.contradiction;
  return runLogic(p, check.rules, run.state, check.opts).contradiction;
}

export function runStroke(p: Puzzle, rules: Iterable<RuleId>, start: LogicState = { segments: new Set(), xs: new Set() }, opts: LogicOptions = {}): LogicRun {
  const chosen = [...rules];
  let { tiles, lines } = strokeFrom(p, start.segments);
  let xs = new Set(start.xs);
  // Each round adds a line or an X.
  for (let rounds = 0; rounds <= 2 * edgeCount(p); rounds++) {
    const state = { segments: lines, xs };
    const h = findStrokeHint(p, lines, tiles[tiles.length - 1], opts, chosen, xs);
    if (h.kind === 'solved') return { state, rounds, solved: true };
    if (h.kind === 'mistake') return { state, rounds, solved: false, contradiction: { cell: h.cell, cells: h.cells, fixCells: h.fixCells, reason: h.reason ?? 'The stroke can’t be finished.', hint: h.text } };
    if (h.kind !== 'deduction') return { state, rounds, solved: false };
    if (h.deduction.xs.length) xs = new Set([...xs, ...h.deduction.xs]);
    ({ tiles, lines } = strokeFrom(p, new Set([...lines, ...h.deduction.segments])));
  }
  return { state: { segments: lines, xs: new Set() }, rounds: edgeCount(p), solved: false };
}

/**
 * `hintJourney` for a one-shot: the stroke goes on as far as the easy rules force it; where they
 * can't, a hint (all the rules) takes it one step further.
 */
export function strokeJourney(p: Puzzle, opts: LogicOptions = {}, watch?: JourneyWatcher, rules?: RuleId[]): { steps: HintStep[]; outcome: 'solved' | 'stuck' } {
  // (With `rules`, only those: its easy ones drawn freely, all of them for hints.)
  const easy = (rules ?? ALL_RULES).filter((r) => !ADVANCED_RULES.includes(r));
  const hintRules = rules ?? STROKE_HINT_ORDER;
  const steps: HintStep[] = [];
  let state: LogicState = { segments: new Set(), xs: new Set() };
  for (let i = 0; i <= 2 * edgeCount(p); i++) {
    const run = runStroke(p, easy, state, opts);
    if (watch && run.state.segments.size + run.state.xs.size > state.segments.size + state.xs.size) watch(frameOf(p, 'easy', run.state));
    state = run.state;
    if (run.solved) return { steps, outcome: 'solved' };
    if (run.contradiction) return { steps, outcome: 'stuck' };
    const { tiles, lines } = strokeFrom(p, state.segments);
    const h = findStrokeHint(p, lines, tiles[tiles.length - 1], opts, hintRules, state.xs);
    if (h.kind === 'solved') return { steps, outcome: 'solved' };
    if (h.kind !== 'deduction') return { steps, outcome: 'stuck' };
    const d = h.deduction;
    const areaRule = d.rule === 'balance' || d.rule === 'bottlenecks';
    steps.push(areaRule && d.cells ? { rule: d.rule, area: d.cells.length } : { rule: d.rule });
    state = { segments: new Set([...lines, ...d.segments]), xs: new Set([...state.xs, ...d.xs]) };
    watch?.(frameOf(p, 'hint', state, d));
  }
  return { steps, outcome: 'stuck' };
}

/** The deduction a hint would show: simplest rule first, then the simplest use of it. */
function simplest(ds: Deduction[], order: RuleId[] = HINT_ORDER): Deduction | undefined {
  for (const rule of order) {
    // Within a rule, the simplest: the smallest area (or shortest piece), then the fewest tiles
    // with exits (checkerboard rules), then the fewest marks, then top-left first.
    const exits = (x: Deduction) => x.exitTiles ?? 0;
    const size = (x: Deduction) => x.cells?.length ?? x.size ?? 1;
    const marks = (x: Deduction) => x.segments.length + x.xs.length;
    const sorted = ds.filter((x) => x.rule === rule).sort((a, b) => size(a) - size(b) || exits(a) - exits(b) || marks(a) - marks(b) || a.cell - b.cell);
    const d = sorted[0];
    // A checkerboard area that puts down X marks gives way to one a little bigger (up to two
    // tiles more) that only draws lines: lines are easier to see and to follow.
    if (d && rule === 'balance' && d.xs.length) {
      const lines = sorted.find((x) => !x.xs.length && x.segments.length && size(x) <= size(d) + 2);
      if (lines) return lines;
    }
    if (d) return d;
  }
  return undefined;
}

/**
 * Deductions in the order the hints would give them (with `rules`): the one `findHint` picks,
 * then the one it would pick from the rest, and so on.
 */
export function hintSorted(ds: Deduction[], rules: Iterable<RuleId> = HINT_ORDER): Deduction[] {
  const allowed = new Set(rules);
  const order = HINT_ORDER_ALL.filter((r) => allowed.has(r));
  const rest = [...ds];
  const out: Deduction[] = [];
  for (let d = simplest(rest, order); d; d = simplest(rest, order)) {
    out.push(d);
    rest.splice(rest.indexOf(d), 1);
  }
  return [...out, ...rest];
}

const DIR_NAMES = (p: Puzzle, cell: number, e: number): string => {
  const [a, b] = edgeCells(p, e);
  const other = a === cell ? b : a;
  if (other === cell - p.w) return 'up';
  if (other === cell + p.w) return 'down';
  return other === cell - 1 ? 'left' : 'right';
};

/**
 * A player's hint for a deduction: the tiles to look at and the reasoning to apply there, without
 * the move it leads to (no line or X is drawn for them). The tiles are the deduction's area, or
 * for a rule about one border the two tiles either side of it.
 */
export function hintPrompt(p: Puzzle, state: LogicState, d: Deduction): { cells: number[]; text: string } {
  const border = d.xs[0] ?? d.segments[0];
  const sides = border === undefined ? [d.cell] : edgeCells(p, border);
  const need = endpointCells(p).includes(d.cell) ? 1 : 2;
  const drawn = cellEdges(p, d.cell).filter((e) => state.segments.has(e)).length;
  // A rule's own explanation, up to the move it concludes.
  // (The conclusion is its last sentence when that starts "So" or "The other", else the last ", so …" or "— so …"
  // clause; the board highlights tiles, so "the highlighted border" is the one between them, and "the
  // highlighted" area or tiles are "this" or "these".)
  const reasoning = (why: string) => {
    const cut = / (So|The other) [^.]*\.$/.test(why) ? why.replace(/ (So|The other) [^.]*\.$/, '') : why.replace(/(\s*—|,)\s*so\b[^.]*\.$/, '.');
    return cut
      .replace(/the highlighted border/g, 'the border between these two tiles')
      .replace(/[Tt]he highlighted (area|tile|tiles)\b/g, (m, w: string) => `${m[0] === 'T' ? 'T' : 't'}${w === 'tiles' ? 'hese' : 'his'} ${w}`);
  };
  switch (d.rule) {
    case 'corners':
    case 'passages':
      // (The same for both: which of the two it is, is for the player to see.)
      return { cells: [d.cell], text: 'This tile is blocked on two sides, and the path has to pass through it.' };
    case 'continue':
      return {
        cells: [d.cell],
        text:
          need === 1 && drawn === 0
            ? 'The path ends at this tile, and it has only one way out.'
            : // (Continue is only for an end, or a tile with a line already: an untouched tile with two
              // ways out is Corners or Passages, so this tile needs exactly one more.)
              'This tile needs one more line, and it has only one way out left.',
      };
    case 'noLoops':
      return { cells: sides, text: 'A line between these tiles would close a loop.' };
    case 'noFinish':
      return { cells: sides, text: 'A line between these tiles would join both ends of the path before every tile is used.' };
    case 'loopDodge':
      return { cells: [d.cell], text: "If the path used two of this tile's borders, it would close a loop." };
    case 'trial':
      // The border's two tiles; the play view also shows the supposition's lines faintly and where it breaks.
      return { cells: sides, text: reasoning(d.why!) };
    case 'balance':
      // Without how a path end inside counts, or how often the path must get into the area:
      // those are for the player to work out.
      return { cells: d.cells ?? sides, text: reasoning(d.why!).replace(/ \(a path end inside it counts as a way in\)/, '').replace(/ It has to get into the area[^.]*\./, '') };
    case 'bottlenecks':
      // With a path end inside, that the crossing is the line already drawn is the player's to see.
      if (d.why?.includes('through the line already drawn')) {
        return { cells: d.cells ?? sides, text: 'This area connects to the rest of the board through only two borders, and one end of the path is inside it, so the path crosses just once.' };
      }
      return { cells: d.cells ?? sides, text: reasoning(d.why!) };
    case 'noSeal':
      return { cells: d.cells ?? sides, text: 'A line on a border beside these tiles would wall them off, and then the path could never reach them.' };
    default:
      return { cells: d.cells ?? sides, text: d.why ? reasoning(d.why) : 'Look closely at these tiles.' };
  }
}

function explain(p: Puzzle, state: LogicState, d: Deduction): string {
  const dirs = (es: number[]) => es.map((e) => DIR_NAMES(p, d.cell, e)).join(' and ');
  const isEnd = endpointCells(p).includes(d.cell);
  const drawn = cellEdges(p, d.cell).filter((e) => state.segments.has(e)).length;
  if (d.why) return d.why;
  switch (d.rule) {
    case 'corners':
      return `The highlighted tile has only two ways out, ${dirs(d.segments)}, and the path must pass through it — so it turns the corner using both.`;
    case 'passages':
      return `The highlighted tile is blocked on two opposite sides, so the path must go straight through it, ${dirs(d.segments)}.`;
    case 'continue':
      if (isEnd && drawn === 0) {
        return `The path ends at the highlighted tile, and the only way out of it is ${dirs(d.segments)} — so the path must go that way.`;
      }
      return `The highlighted tile has ${drawn} line${drawn === 1 ? '' : 's'} and needs ${isEnd ? 1 : 2}; its only remaining way out is ${dirs(d.segments)}, so the path must continue there.`;
    case 'noLoops':
      return `Joining the highlighted border would close a loop before every tile is used, so it gets an X.`;
    default:
      return 'The rules say so.';
  }
}

/**
 * Empty, usable borders joining the two loose ends of one drawn piece. Drawing
 * one would close a loop, which the path never does.
 */
function earlyLoopEdges(p: Puzzle, state: LogicState, need: Int8Array): { edge: number; size: number }[] {
  const n = cellCount(p);
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const size = new Int32Array(n).fill(1);
  const find = (x: number): number => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]];
    return x;
  };
  const degree = new Int32Array(n);
  for (const e of state.segments) {
    const [a, b] = edgeCells(p, e);
    degree[a]++;
    degree[b]++;
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) {
      parent[ra] = rb;
      size[rb] += size[ra];
    }
  }
  const out: { edge: number; size: number }[] = [];
  for (const c of openCells(p)) {
    for (const e of cellEdges(p, c)) {
      const [a, b] = edgeCells(p, e);
      if (a !== c) continue; // each border once
      if (!isUsableEdge(p, e) || state.segments.has(e) || state.xs.has(e)) continue;
      if (degree[a] !== 1 || degree[b] !== 1 || need[a] !== 2 || need[b] !== 2) continue;
      const r = find(a);
      if (r !== find(b)) continue;
      out.push({ edge: e, size: size[r] });
    }
  }
  return out;
}

/** Apply step results to a state (returns a new state). */
export function applyStep(state: LogicState, step: StepResult): LogicState {
  return {
    segments: new Set([...state.segments, ...step.segments]),
    xs: new Set([...state.xs, ...step.xs]),
  };
}

/** Drawn pieces of the path, each walked from one loose end to the other. */
interface Pieces {
  /** Index of the piece each tile belongs to (-1 for blocked tiles). */
  of: Int32Array;
  /** Tiles of each piece in path order, or null where the piece branches or loops. */
  order: (number[] | null)[];
}

function drawnPieces(p: Puzzle, state: LogicState): Pieces {
  const n = cellCount(p);
  const nb: number[][] = Array.from({ length: n }, () => []);
  for (const e of state.segments) {
    const [a, b] = edgeCells(p, e);
    nb[a].push(b);
    nb[b].push(a);
  }
  const of = new Int32Array(n).fill(-1);
  const order: (number[] | null)[] = [];
  for (const start of openCells(p)) {
    if (of[start] >= 0) continue;
    const id = order.length;
    const tiles = [start];
    of[start] = id;
    for (let i = 0; i < tiles.length; i++) {
      for (const m of nb[tiles[i]]) {
        if (of[m] < 0) {
          of[m] = id;
          tiles.push(m);
        }
      }
    }
    const end = tiles.find((c) => nb[c].length <= 1);
    if (end === undefined || tiles.some((c) => nb[c].length > 2)) {
      order.push(null);
      continue;
    }
    const walk = [end];
    let prev = -1;
    let cur = end;
    while (true) {
      const next = nb[cur].find((m) => m !== prev);
      if (next === undefined) break;
      prev = cur;
      cur = next;
      walk.push(cur);
    }
    order.push(walk.length === tiles.length ? walk : null);
  }
  return { of, order };
}

/**
 * Dodge the loop: an empty tile (not a path end) with three ways out uses two of them. If the
 * tiles beyond two of them are the loose ends of one drawn piece, using that pair would close a
 * loop, so every pair it can use includes the third: the path must go that way.
 */
function loopDodge(p: Puzzle, c: number, ways: number[], pieces: Pieces): Deduction | null {
  const beyond = ways.map((e) => edgeCells(p, e).find((x) => x !== c)!);
  for (let i = 0; i < 3; i++) {
    const [j, k] = [0, 1, 2].filter((x) => x !== i);
    // Two different tiles of one piece, each with a way out to c (so not yet full): its two loose ends.
    if (pieces.of[beyond[j]] < 0 || pieces.of[beyond[j]] !== pieces.of[beyond[k]]) continue;
    const order = pieces.order[pieces.of[beyond[j]]];
    const dir = (e: number) => DIR_NAMES(p, c, e);
    return {
      rule: 'loopDodge',
      cell: c,
      segments: [ways[i]],
      xs: [],
      size: order?.length ?? 1,
      why: `The highlighted tile has three ways out and needs two of them; going ${dir(ways[j])} and ${dir(ways[k])} would close a loop, so the path must go ${dir(ways[i])}.`,
    };
  }
  return null;
}

/** No early finish: borders that would join both ends of the path before every tile is used. */
function earlyFinishEdges(p: Puzzle, state: LogicState, need: Int8Array, closed: Set<number>, openCount: number): Deduction[] {
  const out: Deduction[] = [];
  if (new Set(endpointCells(p)).size !== 2) return out;
  const { of, order } = drawnPieces(p, state);
  for (let e = 0; e < edgeCount(p); e++) {
    if (!isUsableEdge(p, e) || state.xs.has(e) || state.segments.has(e) || closed.has(e)) continue;
    const [a, b] = edgeCells(p, e);
    const A = order[of[a]];
    const B = order[of[b]];
    if (!A || !B || A === B) continue;
    const ends = [...A, ...B].filter((c) => need[c] === 1).length;
    if (ends >= 2 && A.length + B.length < openCount) {
      out.push({
        rule: 'noFinish',
        cell: a,
        segments: [],
        xs: [e],
        why: 'Joining the highlighted border would link both ends of the path before every tile is used, so it gets an X.',
      });
    }
  }
  return out;
}

/**
 * Bridges of the graph of open tiles and open borders (ignoring `skip`): the
 * borders whose removal splits it.
 */
function bridges(n: number, cells: number[], adj: number[][], other: (e: number, c: number) => number, skip: number): number[] {
  const disc = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  const out: number[] = [];
  let t = 0;
  const stackCell: number[] = [];
  const stackEdge: number[] = [];
  const stackIdx: number[] = [];
  for (const s of cells) {
    if (disc[s] >= 0) continue;
    disc[s] = low[s] = t++;
    stackCell.push(s);
    stackEdge.push(-1);
    stackIdx.push(0);
    while (stackCell.length) {
      const top = stackCell.length - 1;
      const v = stackCell[top];
      const es = adj[v];
      if (stackIdx[top] < es.length) {
        const e = es[stackIdx[top]++];
        if (e === skip || e === stackEdge[top]) continue;
        const w = other(e, v);
        if (disc[w] < 0) {
          disc[w] = low[w] = t++;
          stackCell.push(w);
          stackEdge.push(e);
          stackIdx.push(0);
        } else if (disc[w] < low[v]) low[v] = disc[w];
      } else {
        const pe = stackEdge[top];
        stackCell.pop();
        stackEdge.pop();
        stackIdx.pop();
        if (stackCell.length) {
          const u = stackCell[stackCell.length - 1];
          if (low[v] < low[u]) low[u] = low[v];
          if (low[v] > disc[u]) out.push(pe);
        }
      }
    }
  }
  return out;
}

const MAX_CUTS = 4000;
/** Largest area with two ways out on one colour the min-cut search tries (see `oneExitAreas`). */
const TWO_EXIT_AREA = 30;
/**
 * Areas whose tiles of one colour have only one border out between them, found with a matching
 * (a min cut), each passed to `visit` (which may stop the search by returning a contradiction).
 *
 * Take a border e from tile x to tile y, and a group of tiles of x's colour, x among them, with
 * as many neighbours (not counting y across e) as tiles. The group and those neighbours make an
 * area with as many shaded tiles as white, and if y is outside it, e is the only border out of
 * it from a tile of x's colour. Checkerboard then says the path uses e (and crosses
 * into the area on the other colour exactly once).
 *
 * The smallest such group comes from a maximum matching of the tiles without e (Hall's
 * theorem): grow from x, a tile of x's colour bringing in all its neighbours and a tile of the
 * other colour its partner. Reaching a tile with no partner means there's no such group;
 * reaching y, that e isn't a way out. One matching of the whole board serves every border:
 * without a border its ends aren't partners across, it stays maximum; for one they are, unpair
 * them and look for a new partner for one end, then the other, and undo afterwards.
 *
 * This needs every tile to have a partner, as the tiles of a loop do; a path's don't (on a board
 * with an odd number of tiles, one is always left out, and which one is chance). So the path is
 * closed into a loop through made-up tiles off the board: one joined to both ends when they are
 * the same colour, or two joined to each other, one beside each end, when they aren't. A path end
 * then has a way out through a made-up tile, as Checkerboard counts it. The areas passed
 * on are their real tiles (any area is safe to try: `visit` works out what really follows).
 *
 * With `twoWays`, areas whose tiles of x's colour have a second way out instead, a border e2:
 * such an area is a group like the above in the board without both, and the matching is mended
 * for e2 just as for e (only among the tiles the growth from x reaches, to keep it quick). Each
 * one tried is a border from a tile of x's colour that growth reaches. Checkerboard then
 * says (when the other colour already has two lines out) that the path uses both ways out and
 * crosses no more on the other colour. (Three ways out were tried too, but never changed a
 * rating or a hint.)
 */
function oneExitAreas(
  p: Puzzle,
  cells: number[],
  edges: number[],
  adj: number[][],
  other: (e: number, c: number) => number,
  limit: number,
  visit: (area: number[]) => Contradiction | null,
  twoWays = false,
): Contradiction | null {
  const n = cellCount(p);
  // Tiles n and n + 1 are the made-up ones; borders from edgeCount(p) on are made-up ones.
  const total = n + 2;
  const shaded = new Uint8Array(total);
  for (let c = 0; c < n; c++) shaded[c] = (Math.floor(c / p.w) + (c % p.w)) % 2;
  // Neighbour lists, built once: each neighbour with the border to it.
  const nbr: number[][] = Array.from({ length: total }, () => []);
  const via: number[][] = Array.from({ length: total }, () => []);
  for (const c of cells) {
    for (const e of adj[c]) {
      nbr[c].push(other(e, c));
      via[c].push(e);
    }
  }
  const borders: [number, number, number][] = edges.map((e) => [e, ...edgeCells(p, e)] as [number, number, number]);
  let made = edgeCount(p);
  const link = (a: number, b: number) => {
    nbr[a].push(b);
    via[a].push(made);
    nbr[b].push(a);
    via[b].push(made);
    borders.push([made++, a, b]);
  };
  const inPlay = new Set(cells);
  const ends = endpointCells(p).filter((c) => inPlay.has(c)).slice(0, 2);
  if (ends.length === 1 || (ends.length === 2 && shaded[ends[0]] === shaded[ends[1]])) {
    shaded[n] = 1 - shaded[ends[0]];
    for (const c of ends) link(c, n);
  } else if (ends.length === 2) {
    shaded[n] = 1 - shaded[ends[0]];
    shaded[n + 1] = 1 - shaded[ends[1]];
    link(ends[0], n);
    link(ends[1], n + 1);
    link(n, n + 1);
  }

  const partner = new Int32Array(total).fill(-1);
  // Changes to `partner` (tile, old partner), to undo them.
  const undo: number[] = [];
  const pair = (a: number, b: number) => {
    undo.push(a, partner[a]);
    partner[a] = b;
  };
  // Augmenting paths (each search marks the tiles it tried with a fresh stamp), skipping `skip`.
  const tried = new Int32Array(total);
  let stamp = 0;
  let skip = -1;
  // While re-pairing for an area with two ways out: its second border, and the tiles allowed.
  let skip2 = -1;
  let within: Int32Array | null = null;
  let withinMark = 0;
  const augment = (t: number): boolean => {
    const ns = nbr[t];
    for (let i = 0; i < ns.length; i++) {
      if (via[t][i] === skip || via[t][i] === skip2) continue;
      const m = ns[i];
      if (within && within[m] !== withinMark) continue;
      if (tried[m] === stamp) continue;
      tried[m] = stamp;
      if (partner[m] < 0 || augment(partner[m])) {
        pair(t, m);
        pair(m, t);
        return true;
      }
    }
    return false;
  };
  for (let c = 0; c < total; c++) {
    if (!shaded[c] || partner[c] >= 0 || !nbr[c].length) continue;
    stamp++;
    augment(c);
  }
  undo.length = 0;

  const inArea = new Int32Array(total);
  let mark = 0;
  /**
   * The area grown from x without borders e and e2 (-1 for none), or null if it reaches y
   * (-1 for none), a tile with no partner, or more than `max` real tiles. With `partial`, every
   * tile it reaches, going past tiles with no partner and stopping when it gets too big.
   */
  const grow = (x: number, y: number, e: number, e2: number, max: number, partial = false): number[] | null => {
    mark++;
    inArea[x] = mark;
    const area = [x];
    let real = x < n ? 1 : 0;
    const add = (m: number) => {
      if (inArea[m] === mark) return;
      inArea[m] = mark;
      area.push(m);
      if (m < n) real++;
    };
    for (let i = 0; i < area.length; i++) {
      const t = area[i];
      if (shaded[t] === shaded[x]) {
        const ns = nbr[t];
        for (let j = 0; j < ns.length; j++) {
          if (via[t][j] === e || via[t][j] === e2) continue;
          if (ns[j] === y) return null;
          add(ns[j]);
        }
      } else if (partner[t] >= 0) add(partner[t]);
      else if (!partial) return null;
      if (real > max) return partial ? area : null;
    }
    return area;
  };
  const inReach = new Int32Array(total);
  let reachMark = 0;
  const rollback = (to: number) => {
    for (let i = undo.length - 2; i >= to; i -= 2) partner[undo[i]] = undo[i + 1];
    undo.length = to;
  };
  const checked = new Set<string>();
  const tryArea = (area: number[] | null): Contradiction | null => {
    if (!area) return null;
    const tiles = area.filter((t) => t < n);
    if (tiles.length < 2) return null;
    const key = tiles.sort((u, v) => u - v).join(',');
    if (checked.has(key)) return null;
    checked.add(key);
    return visit(tiles);
  };
  for (const [e, a, b] of borders) {
    skip = e;
    if (partner[a] === b) {
      pair(a, -1);
      pair(b, -1);
      stamp++;
      if (!augment(a)) {
        stamp++;
        augment(b);
      }
    }
    for (const [x, y] of [
      [a, b],
      [b, a],
    ]) {
      if (!twoWays) {
        if (partner[x] < 0) continue;
        const bad = tryArea(grow(x, y, e, -1, limit));
        if (bad) return bad;
        continue;
      }
      // Every tile the growth from x reaches, y too (up to twice the limit).
      const reach = grow(x, -1, e, -1, 2 * limit, true);
      if (!reach) continue;
      reachMark++;
      for (const t of reach) inReach[t] = reachMark;
      // The other way out: borders from a tile of x's colour to one of the other, both reached.
      const more: number[] = [];
      for (const u of reach) {
        if (shaded[u] !== shaded[x]) continue;
        for (let j = 0; j < nbr[u].length; j++) {
          const z = nbr[u][j];
          if (via[u][j] !== e && inReach[z] === reachMark) more.push(u, z, via[u][j]);
        }
      }
      // Without a border its tiles may lose their partners: pair them again among the tiles reached.
      // (x itself may have had no partner without e alone: it gets another try.)
      const mend = (u: number, z: number) => {
        within = inReach;
        withinMark = reachMark;
        if (partner[u] === z) {
          pair(u, -1);
          pair(z, -1);
          stamp++;
          if (!augment(u)) {
            stamp++;
            augment(z);
          }
        }
        if (partner[x] < 0) {
          stamp++;
          augment(x);
        }
        within = null;
      };
      for (let i = 0; i < more.length; i += 3) {
        const base = undo.length;
        skip2 = more[i + 2];
        mend(more[i], more[i + 1]);
        const bad = partner[x] >= 0 ? tryArea(grow(x, y, e, skip2, limit)) : null;
        skip2 = -1;
        rollback(base);
        if (bad) return bad;
      }
    }
    rollback(0);
  }
  return null;
}

/**
 * Rules about areas of the board: the borders into an area (bottlenecks),
 * and its count of shaded and white tiles (checkerboard).
 */
/**
 * `areaRules`, remembered per puzzle: it's a pure function of the board's marks and of which area
 * rules are on (the others don't matter to it), and a hint search asks it the same question many
 * times over (once for each set of rules it tries, the simplest first). Its answers are shared,
 * so they mustn't be changed.
 */
const areaCache = new WeakMap<Puzzle, Map<string, Deduction[] | Contradiction>>();
const AREA_CACHE_SIZE = 4000;
const AREA_RULES: RuleId[] = ['bottlenecks', 'balance'];
function areaRulesCached(
  p: Puzzle,
  state: LogicState,
  need: Int8Array,
  closed: Set<number>,
  enabled: Set<RuleId>,
  balanceMaxArea: number,
  use: Set<AreaSource>,
  focus?: number,
  near?: Set<number>,
): Deduction[] | Contradiction {
  if (near) return areaRules(p, state, need, closed, enabled, balanceMaxArea, use, focus, near);
  let cache = areaCache.get(p);
  if (!cache) areaCache.set(p, (cache = new Map()));
  const sorted = (xs: Iterable<number | string>) => [...xs].sort().join(',');
  // (The board itself is in the key too: some callers change a puzzle in place.)
  const board = `${p.w}x${p.h}:${sorted(p.blocked)}:${sorted(p.walls)}:${p.endpoints.map((e) => e.port).join(',')}`;
  const key = [board, AREA_RULES.filter((r) => enabled.has(r)).join(','), sorted(use), balanceMaxArea, focus ?? '', sorted(state.segments), sorted(state.xs)].join('|');
  const hit = cache.get(key);
  if (hit) return hit;
  const found = areaRules(p, state, need, closed, enabled, balanceMaxArea, use, focus);
  if (cache.size >= AREA_CACHE_SIZE) cache.clear();
  cache.set(key, found);
  return found;
}

function areaRules(
  p: Puzzle,
  state: LogicState,
  need: Int8Array,
  closed: Set<number>,
  enabled: Set<RuleId>,
  balanceMaxArea: number,
  use: Set<AreaSource>,
  focus?: number,
  near?: Set<number>,
): Deduction[] | Contradiction {
  const n = cellCount(p);
  const cells = openCells(p);
  if (cells.length < 2) return [];
  const edges: number[] = [];
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (let e = 0; e < edgeCount(p); e++) {
    if (!isUsableEdge(p, e) || state.xs.has(e)) continue;
    if (!state.segments.has(e) && closed.has(e)) continue;
    edges.push(e);
    const [a, b] = edgeCells(p, e);
    adj[a].push(e);
    adj[b].push(e);
  }
  const other = (e: number, c: number) => {
    const [a, b] = edgeCells(p, e);
    return a === c ? b : a;
  };
  /** Tiles reachable from `start` without crossing `avoid`. */
  const reach = (start: number, avoid: number[], within?: Uint8Array): number[] => {
    const seen = new Uint8Array(n);
    seen[start] = 1;
    const out = [start];
    for (let i = 0; i < out.length; i++) {
      for (const e of adj[out[i]]) {
        if (avoid.includes(e)) continue;
        const m = other(e, out[i]);
        if (seen[m] || (within && !within[m])) continue;
        seen[m] = 1;
        out.push(m);
      }
    }
    return out;
  };

  const all = reach(cells[0], []);
  if (all.length < cells.length) {
    const inAll = new Set(all);
    const rest = cells.filter((c) => !inAll.has(c));
    const cut = all.length < rest.length ? all : rest;
    // The board is split away from the stroke: no areas to reason about.
    if (far(near, cut)) return [];
    return {
      cell: Math.min(...cut),
      cells: cut,
      reason: 'Some tiles are cut off from the rest.',
      hint: 'Something is off: the highlighted tiles are cut off from the rest of the board — check the X marks around them.',
    };
  }

  const out: Deduction[] = [];
  const shaded = (c: number) => (Math.floor(c / p.w) + (c % p.w)) % 2 === 1;

  /** The smaller side of a cut, or null if either side is a single tile (the tile rules cover those). */
  const sideOf = (cut: number[]): number[] | null => {
    const side = reach(edgeCells(p, cut[0])[0], cut);
    const rest = cells.length - side.length;
    if (side.length < 2 || rest < 2) return null;
    if (side.length <= rest) return side;
    const inSide = new Set(side);
    return cells.filter((c) => !inSide.has(c));
  };

  /**
   * Checkerboard. The path alternates colours, so inside any area it
   * runs in stretches whose shaded-minus-white count is +1, 0 or -1 depending
   * on the colours of the stretch's two end tiles. Each stretch ends where the
   * path crosses into the area or at a path end, so
   *   (crossings into shaded tiles + shaded path ends) - (same for white) = 2 x (shaded - white tiles).
   * The path must also cross at least once (twice when the count is even).
   */
  const checker = enabled.has('balance');
  const balance = (area: number[]): Contradiction | null => {
    // Areas of half the grid or more are too big to take in at a glance: never used.
    if (area.length < 2 || area.length >= cells.length || area.length > balanceMaxArea || 2 * area.length >= p.w * p.h) return null;
    // Only areas with as many shaded tiles as white.
    let diff = 0;
    for (const c of area) diff += shaded(c) ? 1 : -1;
    if (diff !== 0) return null;
    const inArea = new Set(area);
    let endS = 0;
    let endW = 0;
    let needSum = 0;
    for (const c of area) {
      needSum += need[c];
      if (need[c] === 1) shaded(c) ? endS++ : endW++;
    }
    let sDrawn = 0;
    let wDrawn = 0;
    const sOpen: number[] = [];
    const wOpen: number[] = [];
    const exitTiles = new Set<number>();
    for (const t of area) {
      for (const e of adj[t]) {
        if (inArea.has(other(e, t))) continue;
        exitTiles.add(t);
        if (state.segments.has(e)) shaded(t) ? sDrawn++ : wDrawn++;
        else (shaded(t) ? sOpen : wOpen).push(e);
      }
    }
    const target = endW - endS; // shaded crossings minus white crossings
    const minCrossings = needSum % 2 ? 1 : 2;
    const sMinBalance = Math.max(sDrawn, wDrawn + target);
    const sMin = Math.max(sMinBalance, Math.ceil((minCrossings + target) / 2));
    const sMax = Math.min(sDrawn + sOpen.length, wDrawn + wOpen.length + target);
    if (!sOpen.length && !wOpen.length) return null;
    if (sMin > sMax) {
      const nS = area.filter(shaded).length;
      const ends = endS + endW;
      const ways = (n: number) => `${n} way${n === 1 ? '' : 's'}`;
      const mix = `${nS} dark and ${area.length - nS} light tiles${ends ? ` and ${ends === 1 ? 'an end' : 'both ends'} of the path` : ''}, with ${ways(sDrawn + sOpen.length)} in or out through dark tiles and ${ways(wDrawn + wOpen.length)} through light`;
      return {
        cell: Math.min(...area),
        cells: [...area],
        reason: `An area of ${mix}, can't balance.`,
        hint: `Something is off: the highlighted area has ${mix}, the wrong mix for the path to pass through — check the lines and X marks around it.`,
        balance: { shaded: nS, white: area.length - nS },
      };
    }
    const wMin = sMin - target;
    const wMax = sMax - target;
    const lines: number[] = [];
    const xs: number[] = [];
    const doing: string[] = [];
    if (sOpen.length && sMin === sDrawn + sOpen.length) {
      lines.push(...sOpen);
      doing.push('use every open border into its dark tiles');
    } else if (sOpen.length && sMax === sDrawn) {
      xs.push(...sOpen);
      doing.push('never cross into its dark tiles');
    }
    if (wOpen.length && wMin === wDrawn + wOpen.length) {
      lines.push(...wOpen);
      doing.push('use every open border into its light tiles');
    } else if (wOpen.length && wMax === wDrawn) {
      xs.push(...wOpen);
      doing.push('never cross into its light tiles');
    }
    if (!doing.length) return null;
    const ends = endS + endW ? ' (a path end inside it counts as a way in)' : '';
    const entry =
      sMin <= sMinBalance ? '' : minCrossings === 1 ? ' It has to get into the area at least once.' : ' It has to get into the area and back out.';
    out.push({
      rule: 'balance',
      cell: Math.min(...area),
      cells: [...area],
      exitTiles: exitTiles.size,
      segments: lines,
      xs,
      why: `On the checkerboard, the highlighted area has as many dark tiles as light ones. The path alternates colours${ends}, so it must cross into the area on dark tiles exactly as often as on light tiles.${entry} So it must ${doing.join(' and ')}.`,
    });
    return null;
  };

  /** Try the area rules that look at a whole area. */
  const checkArea = (area: number[]): Contradiction | null => {
    const bad = checker ? balance(area) : null;
    return bad && far(near, bad.cells ?? []) ? null : bad;
  };

  // Checkerboard tries first the areas whose tiles of one colour have only one border
  // out between them, then two. The extra way out makes an area about twice as hard to spot, so
  // once areas with one find a move, those with two only look for areas under half the size
  // (area x 2 must beat the best found so far).
  if (checker) {
    // Areas Checkerboard can't use (see `balance`) stop the search early.
    const limit = Math.min(balanceMaxArea, cells.length - 1, Math.floor((p.w * p.h - 1) / 2));
    const kinds: [AreaSource, number][] = [
      ['mincut', limit],
      ['mincut2', Math.min(limit, TWO_EXIT_AREA)],
    ];
    // The search runs on the board as it is, and again with the borders of full tiles left in:
    // a full tile can then join an area (as the start of a one-shot's stroke, with its line out).
    const withClosed: number[] = [];
    const adjClosed: number[][] = Array.from({ length: n }, () => []);
    for (let e = 0; e < edgeCount(p); e++) {
      if (!isUsableEdge(p, e) || state.xs.has(e)) continue;
      withClosed.push(e);
      const [a, b] = edgeCells(p, e);
      adjClosed[a].push(e);
      adjClosed[b].push(e);
    }
    const graphs: [number[], number[][]][] = withClosed.length > edges.length ? [[edges, adj], [withClosed, adjClosed]] : [[edges, adj]];
    // (With a focus, a one-shot's head, only a move that draws the head's next line counts.)
    const counts = (d: Deduction) => focus === undefined || d.segments.some((e) => !state.segments.has(e) && edgeCells(p, e).includes(focus));
    let best = Infinity;
    for (let k = 0; k < kinds.length; k++) {
      const [kind, most] = kinds[k];
      const cost = 2 ** k;
      const cap = Math.min(most, Math.floor(best / cost));
      if (!use.has(kind) || cap < 2) continue;
      const before = out.length;
      for (const [es, ad] of graphs) {
        const bad = oneExitAreas(p, cells, es, ad, other, cap, checkArea, k === 1);
        if (bad) return bad;
      }
      for (let i = before; i < out.length; i++) if (counts(out[i])) best = Math.min(best, out[i].cells!.length * cost);
    }
  }

  // Cuts of one or two borders.
  const bridges0 = bridges(n, cells, adj, other, -1);
  const isBridge = new Set(bridges0);
  const cuts: number[][] = bridges0.map((g) => [g]);
  const seen = new Set<string>();
  for (const f of edges) {
    if (cuts.length > MAX_CUTS) break;
    if (state.segments.has(f) || isBridge.has(f)) continue;
    for (const g of bridges(n, cells, adj, other, f)) {
      if (isBridge.has(g)) continue;
      const key = f < g ? `${f},${g}` : `${g},${f}`;
      if (seen.has(key)) continue;
      seen.add(key);
      cuts.push([f, g]);
    }
  }
  // Pairs of drawn borders (the search above starts from undrawn ones): Bottlenecks only
  // asks whether such an area holds a path end. Needs both ends placed, or the free one
  // could be inside.
  const drawnPairs = enabled.has('bottlenecks') && p.endpoints.length >= 2;
  if (drawnPairs) {
    for (const f of edges) {
      if (cuts.length > MAX_CUTS) break;
      if (!state.segments.has(f) || isBridge.has(f)) continue;
      for (const g of bridges(n, cells, adj, other, f)) {
        if (isBridge.has(g) || !state.segments.has(g)) continue;
        const key = f < g ? `${f},${g}` : `${g},${f}`;
        if (seen.has(key)) continue;
        seen.add(key);
        cuts.push([f, g]);
      }
    }
  }
  for (const cut of cuts) {
    const open = cut.filter((e) => !state.segments.has(e));
    // Both borders drawn is only wrong when the area holds one path end (crossed once).
    if (!open.length && !(cut.length === 2 && drawnPairs)) continue;
    const side = sideOf(cut);
    if (!side) continue;
    const odd = side.reduce((s, c) => s + need[c], 0) % 2 === 1;
    if (enabled.has('bottlenecks')) {
      const base = { rule: 'bottlenecks' as const, cell: Math.min(...side), cells: side };
      if (((!open.length && odd) || (cut.length === 1 && !odd)) && far(near, side)) continue;
      if (!open.length) {
        if (odd) {
          return {
            cell: base.cell,
            cells: side,
            reason: 'The path crosses into an area twice but ends inside it.',
            hint: 'Something is off: the path crosses both borders of the highlighted area, but one end of the path is inside it, so it can only cross one — check the lines around it.',
          };
        }
        continue;
      }
      if (cut.length === 1 && !odd) {
        return {
          cell: base.cell,
          cells: side,
          reason: 'An area can only be reached through one border.',
          hint: 'Something is off: the highlighted area can only be reached through one border, so the path could never get back out — check the X marks around it.',
        };
      }
      if (cut.length === 1) {
        out.push({
          ...base,
          segments: open,
          xs: [],
          why: 'The highlighted area connects to the rest of the board through only one border, and one end of the path is inside it — so the path must cross that border.',
        });
      } else if (!odd) {
        out.push({
          ...base,
          segments: open,
          xs: [],
          why: 'The highlighted area connects to the rest of the board through only two borders. The path has to get in and back out, so it uses both.',
        });
      } else if (open.length === 1) {
        out.push({
          ...base,
          segments: [],
          xs: open,
          why: 'The highlighted area connects to the rest of the board through only two borders, and one end of the path is inside it, so the path crosses just once — through the line already drawn. The other border gets an X.',
        });
      }
    }
  }

  return out;
}

/** Empty, usable borders that are neither X'd nor closed by a full tile. */
function openBorders(p: Puzzle, state: LogicState, closed: Set<number>): number[] {
  const out: number[] = [];
  for (let e = 0; e < edgeCount(p); e++) {
    if (isUsableEdge(p, e) && !state.xs.has(e) && !state.segments.has(e) && !closed.has(e)) out.push(e);
  }
  return out;
}

/**
 * No sealed areas: borders whose line would leave some tiles unreachable.
 * Drawing it can fill its two tiles, which closes their other borders; if
 * the tiles the path still needs then fall apart into separate groups, that
 * line can't be in the answer.
 */
function sealingEdges(p: Puzzle, state: LogicState, need: Int8Array, closed: Set<number>): Deduction[] {
  const n = cellCount(p);
  const cells = openCells(p);
  const degree = new Int32Array(n);
  for (const e of state.segments) for (const c of edgeCells(p, e)) degree[c]++;
  const usable: number[][] = Array.from({ length: n }, () => []);
  for (let e = 0; e < edgeCount(p); e++) {
    if (!isUsableEdge(p, e) || state.xs.has(e)) continue;
    const [a, b] = edgeCells(p, e);
    usable[a].push(e);
    usable[b].push(e);
  }
  const out: Deduction[] = [];
  const seen = new Uint8Array(n);
  for (const e of openBorders(p, state, closed)) {
    const [a, b] = edgeCells(p, e);
    const fillsA = degree[a] + 1 === need[a];
    const fillsB = degree[b] + 1 === need[b];
    if (!fillsA && !fillsB) continue; // nothing new gets closed
    // Is border f still passable once e is drawn?
    const passable = (f: number) => {
      if (f === e || state.segments.has(f)) return true;
      if (closed.has(f)) return false;
      const [x, y] = edgeCells(p, f);
      return !((fillsA && (x === a || y === a)) || (fillsB && (x === b || y === b)));
    };
    seen.fill(0);
    seen[cells[0]] = 1;
    const queue = [cells[0]];
    for (let i = 0; i < queue.length; i++) {
      const c = queue[i];
      for (const f of usable[c]) {
        if (!passable(f)) continue;
        const [x, y] = edgeCells(p, f);
        const m = x === c ? y : x;
        if (!seen[m]) {
          seen[m] = 1;
          queue.push(m);
        }
      }
    }
    if (queue.length === cells.length) continue;
    const reached = new Set(queue);
    const rest = cells.filter((c) => !reached.has(c));
    const sealed = rest.length <= queue.length ? rest : queue;
    out.push({
      rule: 'noSeal',
      cell: a,
      cells: sealed,
      segments: [],
      xs: [e],
      why: 'A line on the highlighted border would wall off the highlighted tiles — the path could never reach them. So it gets an X.',
    });
  }
  return out;
}
