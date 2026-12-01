//! Incremental one-shot generators: no hidden path. The tail goes on first, then the stroke is
//! drawn hint by hint from it, as the hints of a one-shot give it (`difficulty_points`). Where
//! the hints stop, the board is built up one placement (or two) at a time: a black tile or a
//! wall. The exit goes on with the tail, mostly on the side across from it.

use crate::classic::tune;
use crate::difficulty::{difficulty_of, difficulty_points, hint_points, hint_run, Difficulty};
use crate::generator::{port_for, Rng};
use crate::prefer::{self, Prefer, NEAR};
use crate::logic::{find_stroke_hint, stroke_from, Hint, LogicState, Opts, Rule, STROKE_HINT_ORDER};
use crate::model::{OSet, Puzzle, Side};
use crate::solver::{solve, SolveOpts, Status};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Place {
    Black,
    Walls,
    Both,
}

/// Walls and black tiles a build starts from and never changes, so the board's look can be set
/// before the generator fills it.
#[derive(Clone, Debug)]
pub struct Fixed {
    pub blocked: OSet,
    pub walls: OSet,
    /// Tiles a generated black tile may not go on: those beside a fixed obstacle (sharing a side
    /// or a corner with a fixed black tile, or with an end of a fixed wall at a corner).
    pub near: Vec<bool>,
}

impl Fixed {
    /// The obstacles of `p`; with `black_near`, generated black tiles may go beside them.
    pub fn new(p: &Puzzle, black_near: bool) -> Fixed {
        let (w, h) = (p.w, p.h);
        let mut near = vec![false; p.n()];
        if !black_near {
            // The tiles with a corner at the grid point (r, c) (0..=h, 0..=w).
            let mut mark_point = |r: usize, c: usize| {
                for rr in r.saturating_sub(1)..(r + 1).min(h) {
                    for cc in c.saturating_sub(1)..(c + 1).min(w) {
                        near[rr * w + cc] = true;
                    }
                }
            };
            for b in p.blocked.iter() {
                let (r, c) = (b / w, b % w);
                for (pr, pc) in [(r, c), (r, c + 1), (r + 1, c), (r + 1, c + 1)] {
                    mark_point(pr, pc);
                }
            }
            for e in p.walls.iter() {
                let (a, b) = p.edge_cells(e);
                let (r, c) = (a / w, a % w);
                // Side by side: the wall runs down the right of a; one above the other: along
                // the bottom of a.
                let ends = if b == a + 1 { [(r, c + 1), (r + 1, c + 1)] } else { [(r + 1, c), (r + 1, c + 1)] };
                for (pr, pc) in ends {
                    mark_point(pr, pc);
                }
            }
        }
        Fixed { blocked: p.blocked.clone(), walls: p.walls.clone(), near }
    }
    /// The board before anything is generated.
    pub(crate) fn start(fixed: &Option<Fixed>, w: usize, h: usize) -> Puzzle {
        let mut p = Puzzle::new(w, h);
        if let Some(f) = fixed {
            p.blocked = f.blocked.clone();
            p.walls = f.walls.clone();
        }
        p
    }
    /// Whether a generated black tile may go on `c`.
    pub(crate) fn black_allowed(fixed: &Option<Fixed>, c: usize) -> bool {
        fixed.as_ref().map_or(true, |f| !f.near[c])
    }
}

/// Black tiles put on at random (where allowed, off the ends) to even the colours fixed black
/// tiles leave further off than the ends make up, on a board that still has a path; false if
/// none was found.
pub fn even_colours(p: &mut Puzzle, fixed: &Option<Fixed>, rand: &mut Rng) -> bool {
    let light = |c: usize| (c / p.w + c % p.w) % 2 == 0;
    let ends = p.endpoint_cells();
    let balance: i32 = (0..p.n()).filter(|&c| !p.blocked.has(c)).map(|c| if light(c) { 1 } else { -1 }).sum();
    let need = ends.iter().filter(|&&c| light(c)).count() as i32 - 1;
    if balance == need {
        return true;
    }
    // Tiles of the colour there are too many of.
    let mut spots: Vec<usize> = (0..p.n()).filter(|&c| !p.blocked.has(c) && !ends.contains(&c) && light(c) == (balance > need) && Fixed::black_allowed(fixed, c)).collect();
    let k = (balance - need).unsigned_abs() as usize;
    if spots.len() < k {
        return false;
    }
    for _ in 0..50 {
        rand.shuffle(&mut spots);
        let mut q = p.clone();
        for &c in &spots[..k] {
            q.blocked.insert(c);
        }
        if alive(&q, &LogicState::default()) {
            *p = q;
            return true;
        }
    }
    false
}

/// How many of the two ends must be light for a path through every open tile: (light open tiles
/// - dark ones) + 1, kept to 0..=2 when the open tiles are further off than the ends can make up
/// (generated black tiles must then even them).
pub fn light_ends(p: &Puzzle) -> i32 {
    let light = |c: usize| (c / p.w + c % p.w) % 2 == 0;
    let tilt: i32 = (0..p.n()).filter(|&c| !p.blocked.has(c)).map(|c| if light(c) { 1 } else { -1 }).sum();
    (tilt + 1).clamp(0, 2)
}

#[derive(Clone, Debug)]
pub struct OneOpts {
    pub w: usize,
    pub h: usize,
    pub target: Difficulty,
    /// Points to aim within instead of the target's band.
    pub range: Option<(u32, u32)>,
    pub place: Place,
    /// Aim for the top of the difficulty's points (else a random total within them).
    pub aim_top: bool,
    /// What the target is scaled by at the start of a whole-board build (1: not at all).
    pub overshoot: f64,
    /// Whole, with walls: each step the placement gaining the most points per tile gained,
    /// then walls taken off, put on or moved until the points are in the band.
    pub marginal: bool,
    /// Wall moves tried in a tuning round when no single wall gets closer.
    pub move_budget: usize,
    /// Pairs tried each step (nearest the head first) until this many let the stroke draw further.
    pub pair_budget: usize,
    /// Turn down placements that take the points past the top of the band (otherwise a later
    /// placement may bring them back down, and only the finished board must be in the band).
    pub cap: bool,
    /// Obstacles to start from.
    pub fixed: Option<Fixed>,
    /// Ends to keep (ports, tail first): both, or the tail with the exit picked.
    pub ends: Vec<usize>,
    /// What else each step makes the most of (see `prefer::choose`).
    pub prefer: Option<Prefer>,
    /// No aim: each step the placement making the most of `prefer` (of `prefer::ANY` that draw
    /// further; else the first), whatever its points, and no tuning.
    pub any: bool,
}

pub struct OneResult {
    pub puzzle: Puzzle,
    pub points: u32,
    /// The points the build counted (the final rating may differ, as hints may change).
    pub built: u32,
    /// The difficulty it rates (which may be outside the target's band).
    pub tier: Difficulty,
}

/// A difficulty's points: the fewest and the most.
pub(crate) fn band(d: Difficulty) -> (u32, u32) {
    match d {
        Difficulty::Easy => (0, 1),
        Difficulty::Medium => (2, 11),
        Difficulty::Hard => (12, 39),
        // Very hard has no top; 80 stands in for one (stuck boards don't count).
        Difficulty::VeryHard => (40, 80),
    }
}

/// The points a build aims within: `range`, else the band of `target`.
pub fn aim_band(target: Difficulty, range: Option<(u32, u32)>) -> (u32, u32) {
    range.unwrap_or_else(|| band(target))
}

/// Whether a build aims at the top of its points (else a random total within them): for hard
/// and very hard, or a range starting at hard's points or more.
pub fn aims_top(target: Difficulty, range: Option<(u32, u32)>) -> bool {
    match range {
        Some((lo, _)) => lo >= band(Difficulty::Hard).0,
        None => target >= Difficulty::Hard,
    }
}

/// `LO-HI` as a points range (LO at most HI).
pub fn parse_range(s: &str) -> Option<(u32, u32)> {
    let (lo, hi) = s.split_once('-')?;
    let (lo, hi) = (lo.parse().ok()?, hi.parse().ok()?);
    (lo <= hi).then_some((lo, hi))
}

/// A change to the board.
#[derive(Clone, Copy, Debug)]
enum Change {
    Black(usize),
    Wall(usize),
}

impl Change {
    /// The tile it's on (a wall: its tile nearer `head`).
    fn cell(self, p: &Puzzle, head: usize) -> usize {
        match self {
            Change::Black(x) => x,
            Change::Wall(e) => {
                let (a, b) = p.edge_cells(e);
                let d = |c: usize| (c / p.w).abs_diff(head / p.w) + (c % p.w).abs_diff(head % p.w);
                if d(a) <= d(b) { a } else { b }
            }
        }
    }

    fn apply(self, p: &mut Puzzle) {
        match self {
            Change::Black(c) => {
                p.blocked.insert(c);
            }
            Change::Wall(e) => {
                p.walls.insert(e);
            }
        }
    }
}

/// Where the hints have got to: the lines and X marks, and the points so far.
#[derive(Clone)]
struct Progress {
    st: LogicState,
    points: u32,
    /// Hints by the rules worth points (see `prefer::rule_slot`).
    uses: [u32; 6],
}

/// The next hint along the stroke, as `difficulty_points` takes it (the cheap rules first).
fn next_hint(p: &Puzzle, st: &LogicState) -> (Hint, OSet, usize) {
    let (tiles, lines) = stroke_from(p, &st.segs);
    let head = *tiles.last().unwrap();
    let cheap: Vec<Rule> = STROKE_HINT_ORDER.iter().copied().filter(|&r| r != Rule::Balance && r != Rule::Trial).collect();
    let opts = Opts::default();
    let mut h = find_stroke_hint(p, &lines, head, &opts, &cheap, &st.xs);
    if matches!(h, Hint::None) {
        h = find_stroke_hint(p, &lines, head, &opts, &STROKE_HINT_ORDER, &st.xs);
    }
    (h, lines, head)
}

/// One hint taken: the progress after it and its points, or None if there is no hint.
fn take(p: &Puzzle, at: &Progress) -> Option<(Progress, u32)> {
    let (h, lines, _) = next_hint(p, &at.st);
    let Hint::Deduction(d) = h else { return None };
    let mut segs = lines;
    for &e in &d.segs {
        segs.insert(e);
    }
    let mut xs = at.st.xs.clone();
    for &e in &d.xs {
        xs.insert(e);
    }
    let pts = hint_points(&d);
    let mut uses = at.uses;
    if let Some(i) = prefer::rule_slot(&d) {
        uses[i] += 1;
    }
    Some((Progress { st: LogicState { segs, xs }, points: at.points + pts, uses }, pts))
}

/// Whether the board still has a full stroke through the lines drawn (and not across an X).
/// A search that gives up counts as yes.
pub(crate) fn alive(p: &Puzzle, st: &LogicState) -> bool {
    let mut q = p.clone();
    for e in st.xs.iter() {
        q.walls.insert(e);
    }
    let opts = SolveOpts { max_solutions: 1, node_limit: 200_000, must_use: st.segs.sorted(), seed: None, logic_first: false };
    solve(&q, &opts).status != Status::None
}

/// Whether blacking out `c` leaves every other open tile not yet drawn through two ways on
/// (the ends may have one), and the open tiles in one piece.
pub(crate) fn black_ok(p: &Puzzle, c: usize, drawn: &[bool], ends: &[usize]) -> bool {
    for m in p.neighbors(c).iter() {
        if p.blocked.has(m) || drawn[m] || ends.contains(&m) {
            continue;
        }
        let ways = p.neighbors(m).iter().filter(|&x| x != c && !p.blocked.has(x)).count();
        if ways < 2 {
            return false;
        }
    }
    let open: Vec<usize> = (0..p.n()).filter(|&x| x != c && !p.blocked.has(x)).collect();
    let mut seen = vec![false; p.n()];
    seen[open[0]] = true;
    let mut stack = vec![open[0]];
    let mut count = 1;
    while let Some(x) = stack.pop() {
        for m in p.neighbors(x).iter() {
            if m != c && !p.blocked.has(m) && !seen[m] {
                seen[m] = true;
                count += 1;
                stack.push(m);
            }
        }
    }
    count == open.len()
}

/// Ports on the frame beside tile `c`.
pub fn ports_at(p: &Puzzle, c: usize) -> Vec<usize> {
    let (r, col) = p.rc(c);
    let mut out = vec![];
    if r == 0 {
        out.push(p.port_id(Side::Top, col));
    }
    if r == p.h - 1 {
        out.push(p.port_id(Side::Bottom, col));
    }
    if col == 0 {
        out.push(p.port_id(Side::Left, r));
    }
    if col == p.w - 1 {
        out.push(p.port_id(Side::Right, r));
    }
    out
}

/// How often the exit goes on the side across from the tail's (else anywhere else on the frame).
const ACROSS: f64 = 0.75;

fn why(seed: u64, s: &str) {
    if std::env::var_os("ONESHOT_DEBUG").is_some() {
        eprintln!("{seed}: {s}");
    }
}

pub fn one_shot(o: &OneOpts, seed: u64) -> Option<OneResult> {
    let mut rand = Rng::new(seed);
    let (w, h) = (o.w, o.h);
    let mut p = Fixed::start(&o.fixed, w, h);
    let n = p.n();
    let (lo, hi) = aim_band(o.target, o.range);
    let total = if o.aim_top { hi } else { lo + rand.below((hi - lo + 1) as usize) as u32 };
    // The tail: a random open tile on the frame. With fixed obstacles, the ends' colours are
    // picked as a path through the open tiles needs them (see `light_ends`); without, any (a
    // black tile evens them).
    let light = |c: usize| (c / w + c % w) % 2 == 0;
    let want = light_ends(&p);
    let colour_ok = |c: usize, other: Option<usize>| {
        o.fixed.is_none()
            || match other {
                None => want == 1 || light(c) == (want == 2),
                Some(a) => if want == 1 { light(c) != light(a) } else { light(c) == (want == 2) },
            }
    };
    let frame: Vec<usize> = (0..n).filter(|&c| !p.blocked.has(c) && !ports_at(&p, c).is_empty()).collect();
    let tail_cell = if let Some(&port) = o.ends.first() {
        p.endpoints = vec![port];
        p.port_cell(port)
    } else {
        let firsts: Vec<usize> = frame.iter().copied().filter(|&c| colour_ok(c, None)).collect();
        if firsts.is_empty() {
            why(seed, "no open tile on the frame");
            return None;
        }
        let c = rand.pick(&firsts);
        p.endpoints = vec![port_for(&p, c, &mut rand)];
        c
    };
    if p.blocked.has(tail_cell) {
        why(seed, "the kept tail is on a black tile");
        return None;
    }
    let (side, _) = p.port_side(p.endpoints[0]);
    let across = match side {
        Side::Top => Side::Bottom,
        Side::Bottom => Side::Top,
        Side::Left => Side::Right,
        Side::Right => Side::Left,
    };
    let len = if matches!(across, Side::Top | Side::Bottom) { w } else { h };
    let acrosses: Vec<usize> = (0..len).map(|i| p.port_id(across, i)).filter(|&q| !p.blocked.has(p.port_cell(q)) && colour_ok(p.port_cell(q), Some(tail_cell))).collect();
    let far: Vec<usize> = frame.iter().copied().filter(|&c| c != tail_cell && colour_ok(c, Some(tail_cell))).collect();
    let port = if let Some(&port) = o.ends.get(1) {
        if p.blocked.has(p.port_cell(port)) {
            why(seed, "the kept exit is on a black tile");
            return None;
        }
        port
    } else if !acrosses.is_empty() && (far.is_empty() || rand.next() < ACROSS) {
        rand.pick(&acrosses)
    } else if !far.is_empty() {
        let c = rand.pick(&far);
        port_for(&p, c, &mut rand)
    } else {
        why(seed, "no tile on the frame for the exit");
        return None;
    };
    p.endpoints.push(port);
    p.one_shot = true;
    if o.fixed.is_some() && !even_colours(&mut p, &o.fixed, &mut rand) {
        why(seed, "no black tiles even the colours");
        return None;
    }
    whole(o, seed, rand, p, total)
}

/// The hints from the start until they stop: how far they got and the stroke's tiles.
fn run(p: &Puzzle) -> (Progress, Vec<usize>) {
    let mut at = Progress { st: LogicState::default(), points: 0, uses: [0; 6] };
    for _ in 0..=4 * p.edge_count() {
        match take(p, &at) {
            Some((x, _)) => at = x,
            None => break,
        }
    }
    let (tiles, _) = stroke_from(p, &at.st.segs);
    (at, tiles)
}

/// `one_shot` judging each placement by the whole board: the hints run from the start until
/// they stop, and the placement whose points come nearest the target's share for the stroke
/// drawn by then is taken (the first within half a point, trying them in random order).
fn whole(o: &OneOpts, seed: u64, mut rand: Rng, mut p: Puzzle, total: u32) -> Option<OneResult> {
    let n = p.n();
    let (_, hi) = aim_band(o.target, o.range);
    let (mut at, mut tiles) = run(&p);
    for _ in 0..4 * n {
        let open = n - p.blocked.len();
        if tiles.len() == open {
            break;
        }
        let head = *tiles.last().unwrap();
        let mut drawn = vec![false; n];
        for &t in &tiles {
            drawn[t] = true;
        }
        let ends: Vec<usize> = p.endpoint_cells();
        let mut singles: Vec<Change> = vec![];
        if matches!(o.place, Place::Black | Place::Both) {
            singles.extend((0..n).filter(|&c| !p.blocked.has(c) && !drawn[c] && !ends.contains(&c) && Fixed::black_allowed(&o.fixed, c)).map(Change::Black));
        }
        if matches!(o.place, Place::Walls | Place::Both) {
            for e in 0..p.edge_count() {
                let (a, b) = p.edge_cells(e);
                if p.usable(e) && !at.st.segs.has(e) && !at.st.xs.has(e) && !(drawn[a] && drawn[b]) {
                    singles.push(Change::Wall(e));
                }
            }
        }
        rand.shuffle(&mut singles);
        // Colour balance: a stroke through every open tile alternates checkerboard colours, so
        // (light open tiles - dark ones) must come to [one end light] + [other end light] - 1.
        // Changes that don't bring it there can't be solved; skip them without a solve.
        let light = |c: usize| (c / p.w + c % p.w) % 2 == 0;
        let tilt = |c: usize| if light(c) { 1 } else { -1 };
        let balance: i32 = (0..n).filter(|&c| !p.blocked.has(c)).map(tilt).sum();
        let need: Option<i32> = (ends.len() == 2).then(|| ends.iter().filter(|&&c| light(c)).count() as i32 - 1);
        let balanced = |changes: &[Change]| {
            need.map_or(true, |need| {
                let d: i32 = changes
                    .iter()
                    .map(|&c| match c {
                        Change::Black(x) => -tilt(x),
                        Change::Wall(_) => 0,
                    })
                    .sum();
                balance + d == need
            })
        };
        let singles_ok: Vec<Change> = singles.iter().copied().filter(|&c| balanced(&[c])).collect();
        // Counts for ONESHOT_STATS: placements tried, legal, and rated (single, pair).
        let tried = std::cell::Cell::new([0usize; 6]);
        let bump = |i: usize| {
            let mut t = tried.get();
            t[i] += 1;
            tried.set(t);
        };
        let pair_at = std::cell::Cell::new(false);
        // The changes last tried, and those of the best so far (for ONESHOT_STATS).
        let last = std::cell::RefCell::new(Vec::<Change>::new());
        let chosen = std::cell::RefCell::new(Vec::<Change>::new());
        // How far the last try got: 0 not allowed, 1 unsolvable, 2 rated, 3 rated and drawing
        // further (then how far off the aim).
        let stage = std::cell::Cell::new((0u8, 0.0f64));
        let stats = std::env::var_os("ONESHOT_STATS").is_some();
        // A tile as [row, column], counting from 1.
        let at_rc = |c: usize| format!("[{},{}]", c / p.w + 1, c % p.w + 1);
        let mut log: Vec<String> = vec![];
        let share_at = |drawn: usize, open: usize| {
            let f = drawn as f64 / open as f64;
            total as f64 * (o.overshoot - (o.overshoot - 1.0) * f) * f
        };
        // The board after changes, rated until stuck; None if it draws no further.
        let try_changes = |changes: &[Change]| -> Option<(Puzzle, Progress, Vec<usize>, f64, f64)> {
            let k = if changes.len() == 1 { 0 } else { 3 };
            bump(k);
            *last.borrow_mut() = changes.to_vec();
            stage.set((0, 0.0));
            let mut q = p.clone();
            for &c in changes {
                match c {
                    Change::Black(x) if q.blocked.has(x) || !black_ok(&q, x, &drawn, &ends) => return None,
                    Change::Wall(e) if !q.usable(e) => return None,
                    _ => {}
                }
                c.apply(&mut q);
            }
            bump(k + 1);
            stage.set((1, 0.0));
            if !alive(&q, &at.st) {
                return None;
            }
            bump(k + 2);
            stage.set((2, 0.0));
            let (prog, q_tiles) = run(&q);
            if q_tiles.len() <= tiles.len() || (o.cap && prog.points > hi) {
                return None;
            }
            let q_open = q.n() - q.blocked.len();
            // The target scaled by `overshoot` at the start, easing down to the target itself
            // by the end, then taken in proportion to the stroke drawn.
            let share = share_at(q_tiles.len(), q_open);
            let off = if o.any {
                0.0
            } else if o.marginal {
                -(prog.points as f64 - at.points as f64) / (q_tiles.len() - tiles.len()) as f64
            } else {
                (prog.points as f64 - share).abs()
            };
            stage.set((3, off));
            let prefer = o.prefer.map_or(0.0, |l| prefer::score(l, &q, &prog.uses, &prog.st));
            Some((q, prog, q_tiles, off, prefer))
        };
        // With a preference, every placement rated, until NEAR of them are near the aim.
        type Cand = (Puzzle, Progress, Vec<usize>, f64, f64);
        let mut best: Option<Cand> = None;
        let mut rated: Vec<Cand> = vec![];
        let mut nears = 0;
        let consider = |cand: Option<Cand>, best: &mut Option<Cand>, rated: &mut Vec<Cand>, nears: &mut usize| -> bool {
            let Some(cand) = cand else { return false };
            let near = !o.marginal && cand.3 <= 0.5;
            if o.prefer.is_some() {
                rated.push(cand);
                *nears += near as usize;
                return *nears >= if o.any { prefer::ANY } else { NEAR };
            }
            if best.as_ref().map_or(true, |b| cand.3 < b.3) {
                *best = Some(cand);
                *chosen.borrow_mut() = last.borrow().clone();
            }
            near
        };
        let mut hit = false;
        for &s in &singles_ok {
            if consider(try_changes(&[s]), &mut best, &mut rated, &mut nears) {
                hit = true;
                break;
            }
        }
        if !hit && singles.len() >= 2 {
            // The pairs keeping the colours balanced, nearest the head first, until `pair_budget`
            // of them let the stroke draw further.
            let mut pairs: Vec<(usize, usize)> = vec![];
            for i in 0..singles.len() {
                for j in i + 1..singles.len() {
                    if balanced(&[singles[i], singles[j]]) {
                        pairs.push((i, j));
                    }
                }
            }
            rand.shuffle(&mut pairs);
            // Nearest the head first (by the nearer tile; random among equals): a pair far from
            // it seldom lets the stroke draw further.
            let d = |c: Change| {
                let x = c.cell(&p, head);
                (x / p.w).abs_diff(head / p.w) + (x % p.w).abs_diff(head % p.w)
            };
            pairs.sort_by_key(|&(i, j)| d(singles[i]).min(d(singles[j])));
            let mut left = o.pair_budget;
            for &(i, j) in &pairs {
                if left == 0 {
                    break;
                }
                let had = best.as_ref().map(|b| b.3);
                let near = consider(try_changes(&[singles[i], singles[j]]), &mut best, &mut rated, &mut nears);
                if stats {
                    let (st, off) = stage.get();
                    let (a, b) = (singles[i].cell(&p, head), singles[j].cell(&p, head));
                    log.push(format!("[{},{},{st},{off:.2}]", at_rc(a), at_rc(b)));
                }
                if stage.get().0 == 3 {
                    left -= 1;
                }
                if best.as_ref().map(|b| b.3) != had {
                    pair_at.set(true);
                }
                if near {
                    break;
                }
            }
        }
        if std::env::var_os("ONESHOT_STATS").is_some() {
            let t = tried.get();
            let chose = if best.is_none() { "none" } else if pair_at.get() { "pair" } else { "single" };
            // Each change as the tile it's on (a wall: its tile nearer the head).
            let (hr, hc) = (head / p.w, head % p.w);
            let dist = |c: usize| (c / p.w).abs_diff(hr) + (c % p.w).abs_diff(hc);
            let tile = |c: &Change| match *c {
                Change::Black(x) => x,
                Change::Wall(e) => {
                    let (a, b) = p.edge_cells(e);
                    if dist(a) <= dist(b) { a } else { b }
                }
            };
            let list = |v: &[Change]| v.iter().map(|c| dist(tile(c)).to_string()).collect::<Vec<_>>().join(",");
            let cells = |v: &[Change]| v.iter().map(|c| at_rc(c.cell(&p, head))).collect::<Vec<_>>().join(",");
            eprintln!(
                "{{\"seed\":{seed},\"drawn\":{},\"open\":{open},\"points\":{},\"singles\":{},\"tried\":{},\"legal\":{},\"rated\":{},\"pairs\":{},\"pairs_tried\":{},\"pairs_legal\":{},\"pairs_rated\":{},\"chose\":\"{chose}\",\"chosen_d\":[{}],\"avail_d\":[{}],\"w\":{},\"head\":{},\"stroke\":[{}],\"chosen\":[{}],\"tries\":[{}]}}",
                tiles.len(), at.points, singles.len(), t[0], t[1], t[2], (singles.len() * singles.len().saturating_sub(1)) / 2, t[3], t[4], t[5],
                if best.is_some() { list(&chosen.borrow()) } else { String::new() }, list(&singles),
                p.w, at_rc(head), tiles.iter().map(|&t| at_rc(t)).collect::<Vec<_>>().join(","),
                if best.is_some() { cells(&chosen.borrow()) } else { String::new() }, log.join(",")
            );
        }
        if o.prefer.is_some() {
            let offs: Vec<(f64, f64)> = rated.iter().map(|r| (r.3, r.4)).collect();
            best = prefer::choose(&offs, o.marginal).map(|i| rated.swap_remove(i));
        }
        let Some((q, prog, q_tiles, _, _)) = best else {
            why(seed, &format!("no placement at {} of {} tiles, {} points", tiles.len(), open, at.points));
            return None;
        };
        p = q;
        at = prog;
        tiles = q_tiles;
    }
    if !p.is_one_shot() {
        why(seed, "ran out of steps");
        return None;
    }
    let mut hc = difficulty_points(&p, None, &Opts::default());
    if o.marginal && !o.any && !hc.stuck {
        let (lo, hi) = aim_band(o.target, o.range);
        let (h0, st0) = hint_run(&p, None, &Opts::default());
        let keep = o.fixed.as_ref().map_or_else(OSet::new, |f| f.walls.clone());
        (p, hc) = tune(p, h0, st0, (lo, hi), &keep, o.move_budget, &mut rand, seed);
    }
    if hc.stuck {
        why(seed, &format!("rated {} stuck (built {})", hc.points, at.points));
        return None;
    }
    Some(OneResult { points: hc.points, built: at.points, tier: difficulty_of(&hc), puzzle: p })
}

/// Where a one-shot's points are spent: for each hint that costs points, the tiles the stroke
/// had drawn before it, its rule and its points; and the open tiles.
pub fn spending(p: &Puzzle) -> (Vec<(usize, Rule, u32)>, usize) {
    let mut at = Progress { st: LogicState::default(), points: 0, uses: [0; 6] };
    let mut out = vec![];
    for _ in 0..=4 * p.edge_count() {
        let (tiles, _) = stroke_from(p, &at.st.segs);
        let (h, _, _) = next_hint(p, &at.st);
        let Hint::Deduction(d) = &h else { break };
        let pts = hint_points(d);
        if pts > 0 {
            out.push((tiles.len(), d.rule, pts));
        }
        let Some((x, _)) = take(p, &at) else { break };
        at = x;
    }
    (out, p.n() - p.blocked.len())
}
