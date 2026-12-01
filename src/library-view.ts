import { decodePuzzle } from './codec';
import { missingEnds } from './rules';
import { ICONS } from './icons';
import { COLLECTIONS, libraryRows, needsRating, type LibRow, type Rating } from './library-table';
import type { Puzzle } from './model';
import type { Progress } from './play';
import type { RatingMessage } from './rating.worker';
import { padFor, renderBoard } from './render';
import { newId, type LibraryEntry, type Storage } from './storage';
import { exportText, parseImport } from './library-io';
import { defaultName } from './save-ui';
import { el, openSheet, ratingBadge, toast } from './ui';

export interface OpenRequest {
  puzzle: Puzzle;
  progress?: Progress;
  id?: string;
}

/** Today's date (local time) as YYYY-MM-DD, for export file names. */
function dateKey(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The two sections, classic puzzles first. */
const SECTIONS = [
  { oneShot: false, title: 'Classic' },
  { oneShot: true, title: 'One-shot' },
];

/**
 * The Library tab: your saved puzzles (never the shipped levels, unless you made one and added it
 * to a pack) as cards, like the Packs tab's, in two sections: classic and one-shot. Tap a card to
 * edit it; hovering one shows a dot to highlight it and a button to delete it (always shown on a
 * touch screen).
 */
export class LibraryView {
  readonly el: HTMLElement;
  onOpen?: (req: OpenRequest, tab: 'play' | 'edit') => void;
  /** Save whatever puzzle is current. */
  onSave?: () => void;
  /** Called after a saved puzzle is deleted. */
  onDeleted?: (id: string) => void;
  /** Share code of the puzzle being played, to mark its card. */
  currentCode = '';

  private ratings: Record<string, Rating>;
  private rows: LibRow[] = [];
  private worker: Worker | null = null;
  private requested = new Set<string>();
  private body: HTMLElement;
  /** Highlighted puzzles (by id), kept in this browser. */
  private marks: Set<string>;

  constructor(private storage: Storage) {
    this.ratings = storage.loadRatings();
    this.marks = storage.loadLibraryMarks();
    this.el = el('div', 'view library-view hidden');
    const top = el('div', 'lib-top');
    const save = el('button', 'btn', `${ICONS.save}<span>Save current</span>`);
    save.addEventListener('click', () => this.onSave?.());
    top.append(save);
    this.body = el('div', 'lib-body');
    this.el.append(top, this.body);
  }

  // --- Export and import ------------------------------------------------------

  /** Buttons to move saved puzzles to or from a text file of links. */
  private transferRow(): HTMLElement {
    const row = el('div', 'lib-transfer');
    const exp = el('button', 'btn', `${ICONS.share}<span>Export</span>`);
    exp.addEventListener('click', () => (this.rows.length ? this.openExportSheet() : toast('No saved puzzles to export yet.')));
    const file = el('input') as HTMLInputElement;
    file.type = 'file';
    file.accept = '.txt,text/plain';
    file.hidden = true;
    file.addEventListener('change', async () => {
      const f = file.files?.[0];
      file.value = '';
      // The puzzles become a collection, named by you (the file's name to start with).
      if (f) this.openImportSheet(await f.text(), f.name.replace(/\.[^.]*$/, '').trim() || 'Imported');
    });
    const imp = el('button', 'btn', `${ICONS.library}<span>Import</span>`);
    imp.title = 'Add the puzzles from a text file of links';
    imp.addEventListener('click', () => file.click());
    row.append(exp, imp, file);
    return row;
  }

  /** Pick the puzzles to export (tap boards to choose), or export them all. */
  private openExportSheet() {
    const chosen = new Set<string>();
    const body = el('div', 'lib-export');
    const top = el('div', 'lib-export-top');
    const note = el('span', 'lib-export-note');
    const toggle = el('button', 'link-btn');
    top.append(note, toggle);
    const grid = el('div', 'lib-export-grid');
    const tiles = new Map<string, HTMLElement>();
    // Classic puzzles first, then one-shots, as on the tab.
    for (const { oneShot, title } of SECTIONS) {
      const rows = this.rows.filter((r) => r.oneShot === oneShot);
      if (!rows.length) continue;
      grid.append(el('h3', 'lib-export-head', title));
      const tilesEl = el('div', 'pack-tiles lib-cards');
      for (const r of rows) {
        const t = el('button', 'pack-tile lib-card lib-export-tile');
        t.type = 'button';
        t.setAttribute('aria-pressed', 'false');
        t.setAttribute('aria-label', `${oneShot ? 'One-shot' : 'Classic'} puzzle, ${r.puzzle.w} by ${r.puzzle.h}`);
        t.append(this.board(r), el('span', 'lib-card-size', `${r.puzzle.w}×${r.puzzle.h}`), el('span', 'lib-export-mark', ICONS.check));
        t.addEventListener('click', () => {
          if (chosen.has(r.entry.id)) chosen.delete(r.entry.id);
          else chosen.add(r.entry.id);
          update();
        });
        tiles.set(r.entry.id, t);
        tilesEl.append(t);
      }
      grid.append(tilesEl);
    }
    const actions = el('div', 'sheet-row');
    const all = el('button', 'btn', '<span>Export all</span>');
    const some = el('button', 'btn primary', '');
    actions.append(all, some);
    body.append(top, grid, actions);
    const sheet = openSheet('Export', body);
    const update = () => {
      for (const [id, t] of tiles) {
        t.classList.toggle('chosen', chosen.has(id));
        t.setAttribute('aria-pressed', String(chosen.has(id)));
      }
      const n = chosen.size;
      note.textContent = n ? `${n} of ${this.rows.length} chosen` : 'Tap puzzles to choose them.';
      toggle.textContent = n === this.rows.length ? 'Choose none' : 'Choose all';
      some.innerHTML = `${ICONS.share}<span>Export ${n || ''}</span>`;
      some.toggleAttribute('disabled', !n);
    };
    toggle.addEventListener('click', () => {
      if (chosen.size === this.rows.length) chosen.clear();
      else for (const r of this.rows) chosen.add(r.entry.id);
      update();
    });
    const exportEntries = (entries: LibraryEntry[]) => {
      downloadText(`bendy-arrows-puzzles-${dateKey()}.txt`, exportText(entries, location.href));
      toast(`Exported ${entries.length} puzzle${entries.length === 1 ? '' : 's'}.`);
      sheet.close();
    };
    all.addEventListener('click', () => exportEntries(this.rows.map((r) => r.entry)));
    some.addEventListener('click', () => exportEntries(this.rows.filter((r) => chosen.has(r.entry.id)).map((r) => r.entry)));
    update();
  }

  /** Ask what to call the collection the file's puzzles go into, then import them. */
  private openImportSheet(text: string, suggested: string) {
    const { puzzles, bad } = parseImport(text);
    if (!puzzles.length) {
      toast(bad ? `No puzzles found: ${bad} line${bad === 1 ? '' : 's'} not understood.` : 'No puzzles found in that file.', 'error');
      return;
    }
    const body = el('form', 'sheet-stack lib-import');
    const label = el('label', 'field-label', 'Collection name');
    const name = el('input', 'text-input') as HTMLInputElement;
    name.value = suggested;
    name.required = true;
    name.setAttribute('aria-label', 'Collection name');
    // An existing collection's name adds the puzzles to it.
    const sets = [...new Set(this.storage.list().flatMap((e) => (e.collection ? [e.collection] : [])))].sort((a, b) => a.localeCompare(b));
    const list = el('datalist');
    list.id = `import-sets-${Date.now()}`;
    for (const s of sets) list.append(Object.assign(el('option'), { value: s }));
    name.setAttribute('list', list.id);
    label.append(name, list);
    const note = el('p', 'lib-import-note', `${puzzles.length} puzzle${puzzles.length === 1 ? '' : 's'} to import${sets.length ? '; use an existing collection’s name to add them to it' : ''}.`);
    const go = el('button', 'btn primary', '<span>Import</span>');
    go.type = 'submit';
    const check = () => {
      const n = name.value.trim();
      const reserved = n === COLLECTIONS.yours;
      go.disabled = !n || reserved;
      note.classList.toggle('error', reserved);
      if (reserved) note.textContent = `“${n}” is taken: pick another name.`;
      else note.textContent = `${puzzles.length} puzzle${puzzles.length === 1 ? '' : 's'} to import${sets.includes(n) ? `, added to the collection “${n}”` : sets.length ? '; use an existing collection’s name to add them to it' : ''}.`;
    };
    name.addEventListener('input', check);
    check();
    body.append(label, note, go);
    const sheet = openSheet('Import puzzles', body);
    body.addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (go.disabled) return;
      sheet.close();
      this.importText(text, name.value.trim());
    });
    name.focus();
    name.select();
  }

  /**
   * Add the puzzles to the collection, as new copies even if you have them elsewhere (you may
   * have lost track of those); only a puzzle the collection already holds is skipped.
   */
  private importText(text: string, collection: string) {
    const { puzzles, bad } = parseImport(text);
    const inSet = new Set(this.storage.list().filter((e) => e.collection === collection).map((e) => e.code));
    let added = 0;
    let failed = false;
    const now = Date.now();
    for (const { code, name } of puzzles) {
      if (inSet.has(code)) continue;
      const entry: LibraryEntry = { id: newId(), name: name ?? defaultName(decodePuzzle(code)), code, created: now + added, updated: now + added, collection };
      if (!this.storage.put(entry)) {
        failed = true;
        break;
      }
      inSet.add(code);
      added++;
    }
    const skipped = puzzles.length - added;
    const parts = [`Imported ${added} puzzle${added === 1 ? '' : 's'}`];
    if (skipped && !failed) parts.push(`${skipped} already in this collection`);
    if (bad) parts.push(`${bad} line${bad === 1 ? '' : 's'} not understood`);
    if (failed) parts.push('storage is full');
    toast(`${parts.join(', ')}.${added ? ` Collection: “${collection}”.` : ''}`, failed || (!added && bad > 0) ? 'error' : '');
    if (added) this.refresh();
  }

  /** Re-read the library and redraw (call when the tab is shown). */
  refresh(): void {
    this.rows = libraryRows(this.storage, this.ratings);
    this.draw();
    this.rateMissing();
  }

  // --- Cards ------------------------------------------------------------------

  /** The two sections of cards, then export and import. */
  private draw() {
    const sections = SECTIONS.map(({ oneShot, title }) => {
      const rows = this.rows.filter((r) => r.oneShot === oneShot);
      const section = el('section', 'pack-group lib-section');
      const head = el('h2', 'pack-group-title');
      head.textContent = title;
      const count = el('span', 'lib-section-count', `${rows.length}`);
      head.append(' ', count);
      section.append(head);
      if (rows.length) {
        const grid = el('div', 'pack-tiles lib-cards');
        for (const r of rows) grid.append(this.card(r));
        section.append(grid);
      } else {
        section.append(el('p', 'pack-group-note', oneShot ? 'No one-shots saved yet.' : 'No classic puzzles saved yet.'));
      }
      return section;
    });
    this.body.replaceChildren(...sections, this.transferRow());
  }

  /** A puzzle's card: its board, name, size and difficulty, and the pack it's in. */
  private card(r: LibRow): HTMLElement {
    // (Not a button: it holds the highlight and delete buttons.)
    const t = el('div', 'pack-tile lib-card');
    t.tabIndex = 0;
    t.setAttribute('role', 'button');
    t.dataset.code = r.code;
    if (r.code === this.currentCode) t.classList.add('current');
    if (r.solved) t.classList.add('solved');
    const svg = this.board(r);
    // Its size, with a check once solved.
    const size = el('span', 'lib-card-size', `${r.puzzle.w}×${r.puzzle.h}`);
    if (r.solved) size.prepend(el('span', 'lib-check', ICONS.check));
    t.append(svg, size);
    if (missingEnds(r.puzzle)) {
      // Saved without its ends: no solution to rate yet.
      t.append(el('span', 'pack-tile-label lib-nonunique', 'no ends'));
    } else if (r.unique === false) {
      // That it isn't unique (the board shows how far the hints get).
      t.append(el('span', 'pack-tile-label lib-nonunique', 'nonunique'));
    } else if (typeof r.points === 'number') t.append(ratingBadge({ points: r.points, stuck: !!r.stuck }));
    if (r.pack) {
      const pack = el('span', 'lib-card-pack');
      pack.textContent = r.pack;
      t.append(pack);
    }
    t.setAttribute('aria-label', `${r.oneShot ? 'One-shot' : 'Classic'} puzzle, ${r.puzzle.w} by ${r.puzzle.h}${missingEnds(r.puzzle) ? ', without its ends' : r.unique === false ? ', more than one solution' : ''}${r.solved ? ', solved' : ''}${r.pack ? `, in ${r.pack}` : ''}`);
    t.addEventListener('click', () => this.open(r));
    t.addEventListener('keydown', (ev) => {
      if (ev.target === t && (ev.key === 'Enter' || ev.key === ' ')) {
        ev.preventDefault();
        this.open(r);
      }
    });
    const id = r.entry.id;
    const remove = el('button', 'pack-tile-remove', ICONS.close);
    remove.setAttribute('aria-label', 'Delete this puzzle');
    remove.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (!confirm(`Delete this puzzle?${r.pack ? ` It stays a level in ${r.pack}.` : ''}`)) return;
      this.storage.remove(id);
      if (this.marks.delete(id)) this.storage.saveLibraryMarks(this.marks);
      this.onDeleted?.(id);
      this.refresh();
    });
    const mark = el('button', 'pack-tile-mark');
    mark.setAttribute('aria-label', 'Highlight');
    const showMark = () => {
      t.classList.toggle('marked', this.marks.has(id));
      mark.setAttribute('aria-pressed', String(this.marks.has(id)));
    };
    mark.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (!this.marks.delete(id)) this.marks.add(id);
      this.storage.saveLibraryMarks(this.marks);
      showMark();
    });
    t.append(remove, mark);
    showMark();
    return t;
  }

  /** A puzzle's board: its solution once worked out, or (not unique) the lines the hints get to. */
  private board(r: LibRow): SVGSVGElement {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.classList.add('board');
    const solution = r.segments ? new Set(r.segments) : undefined;
    const lines = solution ?? (r.reach?.segments.length ? new Set(r.reach.segments) : undefined);
    const faint = !solution && r.reach?.faint?.length ? new Set(r.reach.faint) : undefined;
    renderBoard(svg, r.puzzle, { coordinates: false, pad: padFor(r.puzzle, false, false), segments: lines, faint, solved: !!solution });
    return svg;
  }

  /** A card tapped: edit it. */
  private open(r: LibRow) {
    const e = r.entry;
    this.onOpen?.({ puzzle: decodePuzzle(r.code), progress: e.progress, id: e.id }, 'edit');
  }

  // --- Background ratings ---------------------------------------------------

  /** Work out the uniqueness, solution and hint steps of puzzles that haven't been rated. */
  private rateMissing() {
    const codes = [...new Set(this.rows.filter((r) => needsRating(this.ratings[r.code])).map((r) => r.code))].filter((c) => !this.requested.has(c));
    if (!codes.length) return;
    for (const c of codes) this.requested.add(c);
    if (!this.worker) {
      this.worker = new Worker(new URL('./rating.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (ev: MessageEvent<RatingMessage>) => {
        const { code, rating } = ev.data;
        this.ratings[code] = rating;
        this.storage.saveRating(code, rating);
        for (const r of this.rows) {
          if (r.code !== code) continue;
          r.unique = rating.unique;
          r.points = rating.unique ? rating.points : undefined;
          r.stuck = rating.stuck;
          r.segments = rating.segments;
          r.reach = rating.reach;
          for (const t of this.body.querySelectorAll<HTMLElement>(`.lib-card[data-code="${code}"]`)) t.replaceWith(this.card(r));
        }
      };
    }
    this.worker.postMessage(codes);
  }
}

function downloadText(filename: string, text: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
