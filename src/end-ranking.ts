import { encodePuzzle } from './codec';
import type { RatingMessage, RatingRequest } from './rating.worker';
import { cellRC, clonePuzzle, portCell, portEnd, type End, type Puzzle } from './model';
import { columnName, padFor, renderBoard } from './render';
import { endPlacementsInBackground } from './solver-client';
import type { EndOption } from './solver';
import { el, openSheet, ratingBadge } from './ui';

/** One end placement giving one solution: its ends, and once rated, how hard it is. */
interface Choice {
  ends: End[];
  puzzle: Puzzle;
  points?: number;
  stuck?: boolean;
  segments?: number[];
  row: HTMLElement;
}

/** Hardest first: stuck hints above any points, then the most points; unrated last. */
function harder(a: Choice, b: Choice): number {
  const rank = (c: Choice) => (c.points === undefined ? -1 : (c.stuck ? 1e6 : 0) + c.points);
  return rank(b) - rank(a);
}

/**
 * Suggest with the Ends tool: every placement of the ends (keeping a lone end the puzzle has;
 * with both placed, all of them anew) that gives one solution, rated in the background and
 * listed hardest first. Picking one places its ends.
 */
export function openEndRanking(p: Puzzle, opts: { mustUse: number[]; newFirst: boolean; onPick: (ends: End[]) => void }): void {
  const base = clonePuzzle(p);
  if (base.endpoints.length === 2) base.endpoints = [];
  const fixed = base.endpoints.length === 1;
  const body = el('div', 'sheet-stack end-ranking');
  const status = el('p', 'field-label end-ranking-status', 'Checking every placement…');
  const list = el('div', 'end-ranking-list');
  body.append(status, list);
  const sheet = openSheet('Ends, hardest first', body);

  const tileName = (port: number) => {
    const [r, c] = cellRC(base, portCell(base, port));
    return `${columnName(c)}${r + 1}`;
  };
  const choices: Choice[] = [];
  let searching = true;
  const show = () => {
    const rated = choices.filter((c) => c.points !== undefined).length;
    const n = choices.length;
    status.textContent = searching
      ? `Checking every placement… ${n} with one solution so far${n ? `, ${rated} rated` : ''}.`
      : !n
        ? 'No placement of the ends gives one solution.'
        : rated < n
          ? `${n} placement${n === 1 ? '' : 's'} with one solution; rating them (${rated} done).`
          : `${n} placement${n === 1 ? '' : 's'} with one solution, hardest first. Tap one to place its ends.`;
    choices.sort(harder);
    list.replaceChildren(...choices.map((c) => c.row));
  };

  // The rating workers: each takes the next waiting puzzle as it finishes one.
  const waiting: Choice[] = [];
  const byCode = new Map<string, Choice>();
  const workers: Worker[] = [];
  const idle: Worker[] = [];
  const size = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
  const feed = () => {
    while (idle.length && waiting.length) {
      const c = waiting.shift()!;
      idle.pop()!.postMessage([encodePuzzle(c.puzzle)] satisfies RatingRequest);
    }
  };
  const rate = (c: Choice) => {
    byCode.set(encodePuzzle(c.puzzle), c);
    if (workers.length < size) {
      const w = new Worker(new URL('./rating.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (ev: MessageEvent<RatingMessage>) => {
        const done = byCode.get(ev.data.code);
        const r = ev.data.rating;
        if (done) {
          done.points = r.points ?? 0;
          done.stuck = !!r.stuck;
          done.segments = r.segments ?? undefined;
          drawRow(done);
        }
        idle.push(w);
        feed();
        show();
      };
      workers.push(w);
      idle.push(w);
    }
    waiting.push(c);
    feed();
  };

  const drawRow = (c: Choice) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const lines = c.segments ? new Set(c.segments) : undefined;
    renderBoard(svg, c.puzzle, { coordinates: false, pad: padFor(c.puzzle, false, false), segments: lines, solved: !!lines });
    const [tail, head] = c.ends.map((e) => tileName(e.port));
    const text = el('span', 'end-ranking-ends', `${tail} → ${head}`);
    const rating = c.points === undefined ? el('span', 'end-ranking-pending', 'rating…') : ratingBadge({ points: c.points, stuck: !!c.stuck });
    c.row.replaceChildren(svg, text, rating);
  };

  const add = (o: EndOption) => {
    if (o.status !== 'unique') return;
    const [a, b] = [o.ports[0][0], o.ports[1][0]];
    // The ends in the puzzle's order (tail first); a one-shot with neither end kept tries both
    // ways round, as its stroke runs from the tail.
    const orders: [number, number][] = fixed ? [opts.newFirst ? [b, a] : [a, b]] : p.oneShot ? [[a, b], [b, a]] : [[a, b]];
    for (const [t, h] of orders) {
      const ends = [portEnd(t), portEnd(h)];
      const puzzle = { ...clonePuzzle(base), endpoints: ends };
      const row = el('button', 'end-ranking-row');
      (row as HTMLButtonElement).type = 'button';
      const c: Choice = { ends, puzzle, row };
      row.addEventListener('click', () => {
        sheet.close();
        opts.onPick(ends);
      });
      drawRow(c);
      choices.push(c);
      rate(c);
    }
    show();
  };

  const run = endPlacementsInBackground(base, add, undefined, fixed && opts.newFirst, opts.mustUse);
  const finish = () => {
    searching = false;
    show();
  };
  run.result.then(finish, (err: Error) => {
    if (err.name === 'AbortError') return;
    searching = false;
    status.textContent = `Error: ${err.message}`;
  });
  sheet.dialog.addEventListener('close', () => {
    run.cancel();
    for (const w of workers) w.terminate();
  });
  show();
}
