//! Incremental one-shot generators: no hidden path. The tail goes on first, then the stroke is
//! drawn hint by hint from it, as the hints of a one-shot give it (`difficulty_points`). Where
//! the next hint doesn't fit the target, the board is built up one placement (or two) at a time:
//! a black tile, a wall, or (growing) a tile opened. The exit goes on with the tail, mostly on
//! the side across from it. Each placement is picked
//! at random from those whose next hint costs what the points budget asks for.

use crate::classic::tune;
use crate::difficulty::{difficulty_of, difficulty_points, hint_points, hint_run, Difficulty};
use crate::generator::{port_for, Rng};
use crate::logic::{find_stroke_hint, stroke_from, Hint, LogicState, Opts, Rule, STROKE_HINT_ORDER};
use crate::model::{is_symmetric, OSet, Puzzle, Side};
use crate::solver::{solve, SolveOpts, Status};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Place {
    Black,
    Walls,
    Both,
    /// The board starts as the tail's tile alone (the rest black) and placements open tiles.
    Grow,
}

#[derive(Clone, Debug)]
pub struct OneOpts {
    pub w: usize,
    pub h: usize,
    pub target: Difficulty,
    pub place: Place,
    /// Growing: the share of the board to open (picked at random in this range).
    pub fill: (f64, f64),
    /// Aim for the top of the difficulty's points (else a random total within them).
    pub aim_top: bool,
    /// Hints expected per line left, to spread the points over hints rather than lines (1: lines).
    pub hints_per_line: f64,
    /// Ask for 0 or the dearest hint the cap allows (else the two costs either side of the aim).
    pub lumpy: bool,
    /// Judge each placement by rating the board from the start until the hints stop, against
    /// the target's share for the stroke drawn by then (else hint by hint, by `aim_cost`).
    pub whole: bool,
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

/// A change to the board.
#[derive(Clone, Copy, Debug)]
enum Change {
    Black(usize),
    Wall(usize),
    Open(usize),
}

impl Change {
    /// The tile it's on (a wall: its tile nearer `head`).
    fn cell(self, p: &Puzzle, head: usize) -> usize {
        match self {
            Change::Black(x) | Change::Open(x) => x,
            Change::Wall(e) => {
                let (a, b) = p.edge_cells(e);
                let d = |c: usize| (c / p.w).abs_diff(head / p.w) + (c % p.w).abs_diff(head % p.w);
                if d(a) <= d(b) { a } else { b }
            }
        }
    }

    /// Whether the hints so far may no longer hold (anything but adding a clue).
    fn loosens(self) -> bool {
        matches!(self, Change::Open(_))
    }
    fn apply(self, p: &mut Puzzle) {
        match self {
            Change::Black(c) => {
                p.blocked.insert(c);
            }
            Change::Wall(e) => {
                p.walls.insert(e);
            }
            Change::Open(c) => {
                p.blocked.remove(c);
            }
        }
    }
}

/// Where the hints have got to: the lines and X marks, and the points so far.
#[derive(Clone)]
struct Progress {
    st: LogicState,
    points: u32,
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
    Some((Progress { st: LogicState { segs, xs }, points: at.points + pts }, pts))
}

/// The hints from the start again, until the stroke is at least `tiles` long; None if they
/// stop sooner or draw a different stroke.
fn replay(p: &Puzzle, tiles: &[usize]) -> Option<Progress> {
    let mut at = Progress { st: LogicState::default(), points: 0 };
    for _ in 0..=4 * p.edge_count() {
        let (now, _) = stroke_from(p, &at.st.segs);
        let k = now.len().min(tiles.len());
        if now[..k] != tiles[..k] {
            return None;
        }
        if now.len() >= tiles.len() {
            return Some(at);
        }
        at = take(p, &at)?.0;
    }
    None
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
pub(crate) fn ports_at(p: &Puzzle, c: usize) -> Vec<usize> {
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

/// The cost to aim for next: the points left spread over the lines left, as one of the costs
/// a hint can have (the two either side of the aim, at random in proportion), within `cap`.
fn aim_cost(rand: &mut Rng, left: f64, hints_left: f64, cap: u32, lumpy: bool) -> u32 {
    let a = left / hints_left.max(1.0);
    let costs: Vec<u32> = [0, 1, 2, 4].into_iter().filter(|&c| c <= cap).collect();
    if a <= 0.0 {
        return 0;
    }
    if lumpy {
        let big = *costs.last().unwrap();
        return if big > 0 && rand.next() < a / big as f64 { big } else { 0 };
    }
    let lo = costs.iter().copied().filter(|&c| c as f64 <= a).max().unwrap_or(0);
    match costs.iter().copied().find(|&c| c as f64 >= a) {
        None => *costs.last().unwrap(),
        Some(hi) if hi == lo => lo,
        Some(hi) => {
            if rand.next() < (a - lo as f64) / (hi - lo) as f64 {
                hi
            } else {
                lo
            }
        }
    }
}

const PAIR_TRIES: usize = 300;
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
    let mut p = Puzzle::new(w, h);
    let n = p.n();
    let (lo, hi) = band(o.target);
    let total = if o.aim_top { hi } else { lo + rand.below((hi - lo + 1) as usize) as u32 };
    let grow = o.place == Place::Grow;
    // Growing, the exit's tile isn't on the board yet: the exit goes beside where the stroke ends.
    let exit_last = grow;
    // The tail: a random tile on the frame.
    let frame: Vec<usize> = (0..n).filter(|&c| !ports_at(&p, c).is_empty()).collect();
    let tail_cell = rand.pick(&frame);
    p.endpoints = vec![port_for(&p, tail_cell, &mut rand)];
    if !exit_last {
        let (side, _) = p.port_side(p.endpoints[0]);
        let across = match side {
            Side::Top => Side::Bottom,
            Side::Bottom => Side::Top,
            Side::Left => Side::Right,
            Side::Right => Side::Left,
        };
        let len = if matches!(across, Side::Top | Side::Bottom) { w } else { h };
        let port = if rand.next() < ACROSS {
            p.port_id(across, rand.below(len))
        } else {
            let far: Vec<usize> = frame.iter().copied().filter(|&c| c != tail_cell).collect();
            let c = rand.pick(&far);
            port_for(&p, c, &mut rand)
        };
        p.endpoints.push(port);
        p.one_shot = true;
    }
    let want_open = if grow { ((o.fill.0 + rand.next() * (o.fill.1 - o.fill.0)) * n as f64).round() as usize } else { 0 };
    if grow {
        for c in 0..n {
            if c != tail_cell {
                p.blocked.insert(c);
            }
        }
    }
    if o.whole {
        return whole(o, seed, rand, p, total, want_open, exit_last);
    }
    let mut at = Progress { st: LogicState::default(), points: 0 };
    for _ in 0..8 * n {
        let (tiles, _) = stroke_from(&p, &at.st.segs);
        let head = *tiles.last().unwrap();
        let open = n - p.blocked.len();
        // Done: every open tile drawn through.
        if tiles.len() == open && open >= want_open {
            if exit_last {
                let ports = ports_at(&p, head);
                if ports.is_empty() {
                    why(seed, "end off the frame");
                    return None;
                }
                p.endpoints.push(rand.pick(&ports));
                p.one_shot = true;
            }
            break;
        }
        let lines_left = want_open.max(open).saturating_sub(tiles.len());
        let cap = hi - at.points;
        let aim = aim_cost(&mut rand, total as f64 - at.points as f64, lines_left as f64 * o.hints_per_line, cap, o.lumpy);
        let want = at.points + aim;
        // As it is, without a placement (unless the stroke has run out of tiles).
        let here = if tiles.len() < open { take(&p, &at) } else { None };
        if let Some((next, c)) = &here {
            if *c == aim {
                at = next.clone();
                continue;
            }
        }
        // Placements, in random order; the first that brings the points to what's wanted is taken,
        // else the one nearest it within the cap.
        let mut drawn = vec![false; n];
        for &t in &tiles {
            drawn[t] = true;
        }
        let ends: Vec<usize> = p.endpoint_cells();
        let mut singles: Vec<Change> = vec![];
        if matches!(o.place, Place::Black | Place::Both) {
            for c in 0..n {
                if !p.blocked.has(c) && !drawn[c] && !ends.contains(&c) {
                    singles.push(Change::Black(c));
                }
            }
        }
        if matches!(o.place, Place::Walls | Place::Both) {
            for e in 0..p.edge_count() {
                let (a, b) = p.edge_cells(e);
                if p.usable(e) && !at.st.segs.has(e) && !at.st.xs.has(e) && !(drawn[a] && drawn[b]) {
                    singles.push(Change::Wall(e));
                }
            }
        }
        if grow {
            for c in 0..n {
                if p.blocked.has(c) && p.neighbors(c).iter().any(|m| !p.blocked.has(m) && (!drawn[m] || m == head)) {
                    singles.push(Change::Open(c));
                }
            }
        }
        rand.shuffle(&mut singles);
        // The board after changes, and its progress with the hint taken; None if no hint.
        let try_changes = |changes: &[Change]| -> Option<(Puzzle, Progress, u32)> {
            let mut q = p.clone();
            for &c in changes {
                match c {
                    Change::Black(x) if !black_ok(&q, x, &drawn, &ends) || q.blocked.has(x) => return None,
                    Change::Wall(e) if !q.usable(e) => return None,
                    _ => {}
                }
                c.apply(&mut q);
            }
            // Rated again from the start: a clue can make earlier hints cheaper.
            let base = replay(&q, &tiles)?;
            if !alive(&q, &base.st) {
                return None;
            }
            let (q_tiles, _) = stroke_from(&q, &base.st.segs);
            if q_tiles.len() == q.n() - q.blocked.len() {
                // Opened nothing new to draw: no use unless the stroke may stop here.
                return None;
            }
            let (next, c) = take(&q, &base)?;
            Some((q, next, c))
        };
        let mut best: Option<(Puzzle, Progress, u32)> = None;
        let fits = |cand: Option<(Puzzle, Progress, u32)>, best: &mut Option<(Puzzle, Progress, u32)>| -> bool {
            let Some(cand) = cand else { return false };
            if cand.1.points > hi {
                return false;
            }
            // Judged by the points so far with the next hint, against the points wanted by now.
            if cand.1.points == want {
                *best = Some(cand);
                return true;
            }
            let off = |x: &Progress| (x.points as i64 - want as i64).abs();
            if best.as_ref().map_or(true, |b| off(&cand.1) < off(&b.1)) {
                *best = Some(cand);
            }
            false
        };
        if let Some((next, c)) = here.clone() {
            fits(Some((p.clone(), next, c)), &mut best);
        }
        let mut hit = false;
        for &s in &singles {
            if fits(try_changes(&[s]), &mut best) {
                hit = true;
                break;
            }
        }
        // No single placement gives the aim: try pairs.
        if !hit && singles.len() >= 2 {
            for _ in 0..PAIR_TRIES {
                let i = rand.below(singles.len());
                let j = rand.below(singles.len());
                if i == j {
                    continue;
                }
                if fits(try_changes(&[singles[i], singles[j]]), &mut best) {
                    break;
                }
            }
        }
        let Some((q, next, _)) = best else {
            if std::env::var_os("ONESHOT_DEBUG").is_some() {
                let mut tally = std::collections::BTreeMap::<String, usize>::new();
                for &s in &singles {
                    let mut q = p.clone();
                    let k = match s {
                        Change::Black(x) if !black_ok(&q, x, &drawn, &ends) => "black not ok".to_string(),
                        _ => {
                            s.apply(&mut q);
                            let base = if s.loosens() { replay(&q, &tiles) } else { Some(at.clone()) };
                            match base {
                                None => "replay differs".to_string(),
                                Some(b) => match next_hint(&q, &b.st).0 {
                                    Hint::Deduction(d) => format!("{:?} {}", d.rule, hint_points(&d)),
                                    Hint::Mistake(_) => "mistake".to_string(),
                                    Hint::Solved => "solved".to_string(),
                                    Hint::None => "none".to_string(),
                                },
                            }
                        }
                    };
                    *tally.entry(k).or_default() += 1;
                }
                let h = match next_hint(&p, &at.st).0 { Hint::Deduction(d) => format!("{:?} {}", d.rule, hint_points(&d)), Hint::Mistake(_) => "mistake".into(), Hint::Solved => "solved".into(), Hint::None => "none".into() };
                why(seed, &format!("no placement at {} of {} tiles, {} points, aim {aim}, here {h}, singles {tally:?}", tiles.len(), open, at.points));
            }
            return None;
        };
        p = q;
        at = next;
    }
    if !p.is_one_shot() {
        why(seed, "ran out of steps");
        return None;
    }
    let hc = difficulty_points(&p, None, &Opts::default());
    if hc.stuck || is_symmetric(&p) {
        why(seed, &format!("rated {} stuck {} (built {}) symmetric {}", hc.points, hc.stuck, at.points, is_symmetric(&p)));
        return None;
    }
    Some(OneResult { points: hc.points, built: at.points, tier: difficulty_of(&hc), puzzle: p })
}

/// The hints from the start until they stop: how far they got and the stroke's tiles.
fn run(p: &Puzzle) -> (Progress, Vec<usize>) {
    let mut at = Progress { st: LogicState::default(), points: 0 };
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
fn whole(o: &OneOpts, seed: u64, mut rand: Rng, mut p: Puzzle, total: u32, want_open: usize, exit_last: bool) -> Option<OneResult> {
    let n = p.n();
    let (_, hi) = band(o.target);
    let grow = o.place == Place::Grow;
    let (mut at, mut tiles) = run(&p);
    for _ in 0..4 * n {
        let open = n - p.blocked.len();
        if tiles.len() == open && open >= want_open {
            if exit_last {
                let ports = ports_at(&p, *tiles.last().unwrap());
                if ports.is_empty() {
                    why(seed, "end off the frame");
                    return None;
                }
                p.endpoints.push(rand.pick(&ports));
                p.one_shot = true;
            }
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
            singles.extend((0..n).filter(|&c| !p.blocked.has(c) && !drawn[c] && !ends.contains(&c)).map(Change::Black));
        }
        if matches!(o.place, Place::Walls | Place::Both) {
            for e in 0..p.edge_count() {
                let (a, b) = p.edge_cells(e);
                if p.usable(e) && !at.st.segs.has(e) && !at.st.xs.has(e) && !(drawn[a] && drawn[b]) {
                    singles.push(Change::Wall(e));
                }
            }
        }
        if grow {
            for c in 0..n {
                if p.blocked.has(c) && p.neighbors(c).iter().any(|m| !p.blocked.has(m) && (!drawn[m] || m == head)) {
                    singles.push(Change::Open(c));
                }
            }
        }
        rand.shuffle(&mut singles);
        // Colour balance: a stroke through every open tile alternates checkerboard colours, so
        // (light open tiles - dark ones) must come to [one end light] + [other end light] - 1.
        // Changes that don't bring it there can't be solved; skip them without a solve. (Not
        // in grow mode, whose exit goes on at the end.)
        let light = |c: usize| (c / p.w + c % p.w) % 2 == 0;
        let tilt = |c: usize| if light(c) { 1 } else { -1 };
        let balance: i32 = (0..n).filter(|&c| !p.blocked.has(c)).map(tilt).sum();
        let need: Option<i32> = (!exit_last && ends.len() == 2).then(|| ends.iter().filter(|&&c| light(c)).count() as i32 - 1);
        let balanced = |changes: &[Change]| {
            need.map_or(true, |need| {
                let d: i32 = changes
                    .iter()
                    .map(|&c| match c {
                        Change::Black(x) => -tilt(x),
                        Change::Open(x) => tilt(x),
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
            let f = drawn as f64 / open.max(want_open) as f64;
            total as f64 * (o.overshoot - (o.overshoot - 1.0) * f) * f
        };
        // The board after changes, rated until stuck; None if it draws no further.
        let try_changes = |changes: &[Change]| -> Option<(Puzzle, Progress, Vec<usize>, f64)> {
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
            // Opening a tile may undo hints: check it from scratch.
            bump(k + 1);
            stage.set((1, 0.0));
            let fresh = LogicState::default();
            if !alive(&q, if grow { &fresh } else { &at.st }) {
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
            let off = if o.marginal {
                -(prog.points as f64 - at.points as f64) / (q_tiles.len() - tiles.len()) as f64
            } else {
                (prog.points as f64 - share).abs()
            };
            stage.set((3, off));
            Some((q, prog, q_tiles, off))
        };
        let mut best: Option<(Puzzle, Progress, Vec<usize>, f64)> = None;
        let consider = |cand: Option<(Puzzle, Progress, Vec<usize>, f64)>, best: &mut Option<(Puzzle, Progress, Vec<usize>, f64)>| -> bool {
            let Some(cand) = cand else { return false };
            let near = !o.marginal && cand.3 <= 0.5;
            if best.as_ref().map_or(true, |b| cand.3 < b.3) {
                *best = Some(cand);
                *chosen.borrow_mut() = last.borrow().clone();
            }
            near
        };
        let mut hit = false;
        for &s in &singles_ok {
            if consider(try_changes(&[s]), &mut best) {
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
                let near = consider(try_changes(&[singles[i], singles[j]]), &mut best);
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
                Change::Black(x) | Change::Open(x) => x,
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
        let Some((q, prog, q_tiles, _)) = best else {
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
    if o.marginal && !hc.stuck {
        let (lo, hi) = band(o.target);
        let (h0, st0) = hint_run(&p, None, &Opts::default());
        (p, hc) = tune(p, h0, st0, (lo, hi), o.move_budget, &mut rand, seed);
    }
    if hc.stuck || is_symmetric(&p) {
        why(seed, &format!("rated {} stuck {} (built {}) symmetric {}", hc.points, hc.stuck, at.points, is_symmetric(&p)));
        return None;
    }
    Some(OneResult { points: hc.points, built: at.points, tier: difficulty_of(&hc), puzzle: p })
}

/// Where a one-shot's points are spent: for each hint that costs points, the tiles the stroke
/// had drawn before it, its rule and its points; and the open tiles.
pub fn spending(p: &Puzzle) -> (Vec<(usize, Rule, u32)>, usize) {
    let mut at = Progress { st: LogicState::default(), points: 0 };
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
