//! Classic puzzles built up hint by hint, as `oneshot` builds one-shots (no hidden path): both
//! ends go on the frame of an empty board, the hints run from the start until they stop, and a
//! clue (a black tile or a wall) goes on where it lets them draw further, picked from those whose
//! points come nearest the target's share for the lines drawn by then. Done when the hints solve
//! the board, so it has one solution.

use crate::elements::{board_points, open_ok, placements, Element, Piece};
use crate::difficulty::{difficulty_of, hint_run, Difficulty, HintCount};
use crate::generator::{port_for, Rng};
use crate::prefer::{self, Prefer, NEAR};
use crate::logic::{LogicState, Opts};
use crate::model::{OSet, Puzzle};
use crate::oneshot::{aim_band, alive, black_ok, even_colours, light_ends, ports_at, Fixed, Place};

#[derive(Clone, Debug)]
pub struct ClassicOpts {
    pub w: usize,
    pub h: usize,
    pub target: Difficulty,
    /// Points to aim within instead of the target's band.
    pub range: Option<(u32, u32)>,
    pub place: Place,
    /// Aim for the top of the difficulty's points (else a random total within them).
    pub aim_top: bool,
    /// What the target is scaled by at the start (easing to 1 by the end).
    pub overshoot: f64,
    /// Pairs tried each step until this many let the hints draw further.
    pub pair_budget: usize,
    /// Build at full strength (each step the clue giving the most points, of `sample` that
    /// draw further), then move walls until the points are in the target's band.
    pub max: bool,
    pub sample: usize,
    /// What the max build takes the most of.
    pub score: Score,
    /// Wall moves (one off, one on) tried in a tuning round when no single wall gets closer.
    pub move_budget: usize,
    /// Obstacles to start from.
    pub fixed: Option<Fixed>,
    /// Ends to keep (ports): both, or the first with the other picked.
    pub ends: Vec<usize>,
    /// What else each step makes the most of (see `prefer::choose`).
    pub prefer: Option<Prefer>,
    /// No aim: each step the placement making the most of `prefer` (of `prefer::ANY` that draw
    /// further; else the first), whatever its points, and no tuning.
    pub any: bool,
    /// Put these on whole instead of single black tiles and walls (`place` is then not used),
    /// and no tuning after.
    pub elements: Option<Elements>,
}

/// The shapes a build puts on whole (see `crate::elements`).
#[derive(Clone, Debug)]
pub struct Elements {
    /// Each shape in every way it may be turned or mirrored.
    pub shapes: Vec<Element>,
    /// Whether an element may touch (share a grid corner with) another or a fixed obstacle; the
    /// frame it may touch anyway.
    pub touch: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Score {
    /// The board's points from the start.
    Total,
    /// Points per line drawn.
    Density,
    /// Points gained per line gained over the board before the clue.
    Marginal,
    /// The board's points plus K for each line drawn: placements that draw further finish the
    /// board in fewer clues, so it comes out sparser.
    Progress(f64),
}

pub struct ClassicResult {
    pub puzzle: Puzzle,
    pub points: u32,
    pub tier: Difficulty,
}

#[derive(Clone, Copy, Debug)]
enum Change {
    Black(usize),
    Wall(usize),
    /// An element at one of its spots (an index into the build's pieces).
    Piece(usize),
}

impl Change {
    /// The change made (walls in `keep` stay).
    fn apply(self, p: &mut Puzzle, keep: &OSet, pieces: &[Piece]) {
        match self {
            Change::Piece(i) => {
                for &c in &pieces[i].tiles {
                    Change::Black(c).apply(p, keep, pieces);
                }
                for &e in &pieces[i].walls {
                    p.walls.insert(e);
                }
            }
            Change::Black(c) => {
                // Walls beside a black tile do nothing: they go with it.
                p.blocked.insert(c);
                for e in p.cell_edges(c).iter() {
                    if !keep.has(e) {
                        p.walls.remove(e);
                    }
                }
            }
            Change::Wall(e) => {
                p.walls.insert(e);
            }
        }
    }
}

fn why(seed: u64, s: &str) {
    if std::env::var_os("CLASSIC_DEBUG").is_some() {
        eprintln!("{seed}: {s}");
    }
}

/// The hints from the start until they stop.
fn run(p: &Puzzle) -> (HintCount, LogicState) {
    hint_run(p, None, &Opts::default())
}

pub fn classic(o: &ClassicOpts, seed: u64) -> Option<ClassicResult> {
    let mut rand = Rng::new(seed);
    let mut p = Fixed::start(&o.fixed, o.w, o.h);
    let keep = o.fixed.as_ref().map_or_else(OSet::new, |f| f.walls.clone());
    let n = p.n();
    let (lo, hi) = aim_band(o.target, o.range);
    let pieces: Vec<Piece> = o.elements.as_ref().map_or_else(Vec::new, |el| placements(&p, &el.shapes));
    let total = if o.aim_top { hi } else { lo + rand.below((hi - lo + 1) as usize) as u32 };
    // The ends: two open tiles on the frame, on a board that still has a path between them. A
    // path through every open tile alternates checkerboard colours, so (light open tiles - dark
    // ones) + 1 of the ends are light: both on an empty odd board (light corners), one on an
    // even one.
    let light = |c: usize| (c / o.w + c % o.w) % 2 == 0;
    let want = light_ends(&p);
    let frame: Vec<usize> = (0..n).filter(|&c| !p.blocked.has(c) && !ports_at(&p, c).is_empty()).collect();
    // Kept ends stay as they are; the rest are picked.
    let (ga, gb) = (o.ends.first().copied(), o.ends.get(1).copied());
    let a = match ga {
        Some(port) => p.port_cell(port),
        None => {
            let firsts: Vec<usize> = frame.iter().copied().filter(|&c| want == 1 || light(c) == (want == 2)).collect();
            if firsts.is_empty() {
                why(seed, "no open tile on the frame");
                return None;
            }
            rand.pick(&firsts)
        }
    };
    let b = match gb {
        Some(port) => p.port_cell(port),
        None => {
            let others: Vec<usize> = frame.iter().copied().filter(|&c| c != a && if want == 1 { light(c) != light(a) } else { light(c) == (want == 2) }).collect();
            if others.is_empty() {
                why(seed, "no tile on the frame for the other end");
                return None;
            }
            rand.pick(&others)
        }
    };
    if p.blocked.has(a) || p.blocked.has(b) {
        why(seed, "a kept end is on a black tile");
        return None;
    }
    let ea = match ga {
        Some(port) => port,
        None => port_for(&p, a, &mut rand),
    };
    let eb = match gb {
        Some(port) => port,
        None => port_for(&p, b, &mut rand),
    };
    p.endpoints = vec![ea, eb];
    if o.fixed.is_some() && !even_colours(&mut p, &o.fixed, &mut rand) {
        why(seed, "no black tiles even the colours");
        return None;
    }
    if !alive(&p, &LogicState::default()) {
        why(seed, "no path between the ends");
        return None;
    }
    let ends = p.endpoint_cells();
    let fresh = LogicState::default();
    let (mut hc, mut st) = run(&p);
    why(seed, &format!("start: {} lines, {} points, stuck {} {}", st.segs.len(), hc.points, hc.stuck, crate::codec::encode(&p, 0)));
    for _ in 0..2 * p.edge_count() {
        if !hc.stuck {
            break;
        }
        // Tiles with both their lines drawn (the ends: their one).
        let mut deg = vec![0usize; n];
        for e in st.segs.iter() {
            let (x, y) = p.edge_cells(e);
            deg[x] += 1;
            deg[y] += 1;
        }
        let done: Vec<bool> = (0..n).map(|c| deg[c] >= if ends.contains(&c) { 1 } else { 2 }).collect();
        let mut singles: Vec<Change> = vec![];
        if let Some(el) = &o.elements {
            // The spots clear of the board's obstacles (and, unless they may touch, of their
            // corners), off the ends. Lines drawn don't count: each try rates the board afresh
            // (with few tiles left undrawn late in a build, a whole element seldom fits between
            // them).
            let taken = board_points(&p);
            singles.extend(
                (0..pieces.len())
                    .filter(|&i| {
                        let pc = &pieces[i];
                        pc.tiles.iter().all(|&c| !p.blocked.has(c) && !ends.contains(&c))
                            && pc.walls.iter().all(|&e| p.usable(e))
                            && (el.touch || pc.points.iter().all(|&x| !taken[x]))
                    })
                    .map(Change::Piece),
            );
        } else if matches!(o.place, Place::Black | Place::Both) {
            singles.extend((0..n).filter(|&c| !p.blocked.has(c) && deg[c] == 0 && !ends.contains(&c) && Fixed::black_allowed(&o.fixed, c)).map(Change::Black));
        }
        if o.elements.is_none() && matches!(o.place, Place::Walls | Place::Both) {
            singles.extend((0..p.edge_count()).filter(|&e| p.usable(e) && !st.segs.has(e) && !st.xs.has(e)).map(Change::Wall));
        }
        rand.shuffle(&mut singles);
        // Colour balance: a path through every open tile alternates checkerboard colours, so
        // (light open tiles - dark ones) must come to [one end light] + [other end light] - 1.
        let light = |c: usize| (c / p.w + c % p.w) % 2 == 0;
        let tilt = |c: usize| if light(c) { 1 } else { -1 };
        let balance: i32 = (0..n).filter(|&c| !p.blocked.has(c)).map(tilt).sum();
        let need = ends.iter().filter(|&&c| light(c)).count() as i32 - 1;
        let shift = |c: Change| match c {
            Change::Black(x) => -tilt(x),
            Change::Wall(_) => 0,
            Change::Piece(i) => -pieces[i].tiles.iter().map(|&x| tilt(x)).sum::<i32>(),
        };
        let balanced = |changes: &[Change]| balance + changes.iter().map(|&c| shift(c)).sum::<i32>() == need;
        // The board after changes, rated until the hints stop, and how far its points are off
        // the target's share; None if the hints draw no further.
        let try_changes = |changes: &[Change]| -> Option<(Puzzle, HintCount, LogicState, f64, f64)> {
            let mut q = p.clone();
            for &c in changes {
                match c {
                    Change::Black(x) if q.blocked.has(x) || !black_ok(&q, x, &done, &ends) => return None,
                    Change::Wall(e) if !q.usable(e) => return None,
                    Change::Piece(i) if pieces[i].tiles.iter().any(|&x| q.blocked.has(x)) || pieces[i].walls.iter().any(|&e| !q.usable(e)) => return None,
                    _ => {}
                }
                c.apply(&mut q, &keep, &pieces);
            }
            if o.elements.is_some() && !open_ok(&q, &vec![false; n], &ends) {
                return None;
            }
            if !alive(&q, if o.elements.is_some() { &fresh } else { &st }) {
                return None;
            }
            let (q_hc, q_st) = run(&q);
            if q_hc.stuck && q_st.segs.len() <= st.segs.len() {
                return None;
            }
            // The target scaled by `overshoot` at the start, easing down to the target itself
            // by the end, then taken in proportion to the lines drawn.
            let full = q.n() - q.blocked.len() - 1;
            let f = if q_hc.stuck { q_st.segs.len() as f64 / full as f64 } else { 1.0 };
            let share = total as f64 * (o.overshoot - (o.overshoot - 1.0) * f) * f;
            let lines = q_st.segs.len() as f64;
            let off = if o.any {
                0.0
            } else if !o.max {
                (q_hc.points as f64 - share).abs()
            } else {
                -match o.score {
                    Score::Total => q_hc.points as f64,
                    Score::Density => q_hc.points as f64 / lines,
                    Score::Marginal => (q_hc.points as f64 - hc.points as f64) / (lines - st.segs.len() as f64),
                    Score::Progress(k) => q_hc.points as f64 + k * lines,
                }
            };
            let prefer = o.prefer.map_or(0.0, |l| prefer::score(l, &q, &q_hc.uses, &q_st));
            Some((q, q_hc, q_st, off, prefer))
        };
        // With a preference, every placement rated, until NEAR of them are near the aim.
        type Cand = (Puzzle, HintCount, LogicState, f64, f64);
        let mut best: Option<Cand> = None;
        let mut rated: Vec<Cand> = vec![];
        let mut nears = 0;
        let consider = |cand: Option<Cand>, best: &mut Option<Cand>, rated: &mut Vec<Cand>, nears: &mut usize| -> bool {
            let Some(cand) = cand else { return false };
            let near = !o.max && cand.3 <= 0.5;
            if o.prefer.is_some() {
                rated.push(cand);
                *nears += near as usize;
                return *nears >= if o.any { prefer::ANY } else { NEAR };
            }
            if best.as_ref().map_or(true, |b| cand.3 < b.3) {
                *best = Some(cand);
            }
            near
        };
        let mut hit = false;
        let mut found = 0;
        for &s in singles.iter().filter(|&&s| balanced(&[s])) {
            let cand = try_changes(&[s]);
            found += cand.is_some() as usize;
            if consider(cand, &mut best, &mut rated, &mut nears) {
                hit = true;
                break;
            }
            if o.max && found >= o.sample {
                break;
            }
        }
        // Pairs: a black tile only goes on with another (or a wall) to keep the colours
        // balanced, so those compete with the single clues; any pair when no single one draws
        // further.
        if !hit && o.elements.is_some() {
            // Pairs of elements that only together keep the colours balanced (one with an odd
            // count of black tiles needs another), not touching each other unless allowed:
            // picked at random until `pair_budget` of them let the hints draw further.
            let touch = o.elements.as_ref().unwrap().touch;
            let odd: Vec<Change> = singles.iter().copied().filter(|&c| shift(c) != 0).collect();
            let mut left = o.pair_budget;
            for _ in 0..if odd.is_empty() { 0 } else { 40 * o.pair_budget } {
                if left == 0 {
                    break;
                }
                let a = rand.pick(&odd);
                let mates: Vec<Change> = odd.iter().copied().filter(|&b| shift(a) + shift(b) == 0).collect();
                if mates.is_empty() {
                    continue;
                }
                let b = rand.pick(&mates);
                let (Change::Piece(i), Change::Piece(j)) = (a, b) else { unreachable!() };
                if i == j || pieces[i].touches(&pieces[j]) && !touch {
                    continue;
                }
                let cand = try_changes(&[a, b]);
                if cand.is_some() {
                    left -= 1;
                }
                if consider(cand, &mut best, &mut rated, &mut nears) {
                    break;
                }
            }
        } else if !hit && singles.len() >= 2 {
            let any = best.is_none() && rated.is_empty();
            let mut pairs: Vec<(usize, usize)> = vec![];
            for i in 0..singles.len() {
                for j in i + 1..singles.len() {
                    let black = matches!(singles[i], Change::Black(_)) || matches!(singles[j], Change::Black(_));
                    if (any || black) && balanced(&[singles[i], singles[j]]) {
                        pairs.push((i, j));
                    }
                }
            }
            rand.shuffle(&mut pairs);
            let mut left = o.pair_budget;
            for &(i, j) in &pairs {
                if left == 0 {
                    break;
                }
                let cand = try_changes(&[singles[i], singles[j]]);
                if cand.is_some() {
                    left -= 1;
                }
                if consider(cand, &mut best, &mut rated, &mut nears) {
                    break;
                }
            }
        }
        if o.prefer.is_some() {
            let offs: Vec<(f64, f64)> = rated.iter().map(|r| (r.3, r.4)).collect();
            best = prefer::choose(&offs, o.max).map(|i| rated.swap_remove(i));
        }
        let Some((q, q_hc, q_st, _, _)) = best else {
            why(seed, &format!("no placement at {} lines, {} points {}", st.segs.len(), hc.points, crate::codec::encode(&p, 0)));
            return None;
        };
        why(seed, &format!("step: {} lines, {} points {}", q_st.segs.len(), q_hc.points, crate::codec::encode(&q, 0)));
        p = q;
        hc = q_hc;
        st = q_st;
    }
    if hc.stuck {
        why(seed, "ran out of steps");
        return None;
    }
    why(seed, &format!("built {} ends {:?}", crate::codec::encode(&p, 0), p.endpoints));
    if !o.any && o.elements.is_none() && matches!(o.place, Place::Walls | Place::Both) {
        (p, hc) = tune(p, hc, st, (lo, hi), &keep, o.move_budget, &mut rand, seed);
    }
    Some(ClassicResult { points: hc.points, tier: difficulty_of(&hc), puzzle: p })
}

/// Walls taken off, put on or moved, a round at a time, while it brings a solved board's points
/// nearer the band (lo, hi): each round the best single wall on or off, else the first of up to
/// `budget` moves that gets nearer. Black tiles and the walls in `keep` stay as they are.
pub(crate) fn tune(mut p: Puzzle, mut hc: HintCount, mut st: LogicState, (lo, hi): (u32, u32), keep: &OSet, budget: usize, rand: &mut Rng, seed: u64) -> (Puzzle, HintCount) {
    let dist = |pts: u32| if pts < lo { lo - pts } else { pts.saturating_sub(hi) };
    for round in 0.. {
        let d = dist(hc.points);
        if d == 0 {
            why(seed, &format!("tuned in {round} rounds"));
            break;
        }
        // Walls off, and walls on edges the solution doesn't use (one there would cut it).
        let off: Vec<usize> = p.walls.iter().filter(|&e| !keep.has(e)).collect();
        let mut on: Vec<usize> = (0..p.edge_count()).filter(|&e| p.usable(e) && !st.segs.has(e)).collect();
        rand.shuffle(&mut on);
        let rate = |q: Puzzle| -> Option<(Puzzle, HintCount, LogicState)> {
            let (q_hc, q_st) = run(&q);
            (!q_hc.stuck).then_some((q, q_hc, q_st))
        };
        let mut best: Option<(Puzzle, HintCount, LogicState)> = None;
        let keep = |cand: Option<(Puzzle, HintCount, LogicState)>, best: &mut Option<(Puzzle, HintCount, LogicState)>| {
            if let Some(c) = cand {
                if dist(c.1.points) < best.as_ref().map_or(d, |b| dist(b.1.points)) {
                    *best = Some(c);
                }
            }
        };
        for &w in &off {
            let mut q = p.clone();
            q.walls.remove(w);
            keep(rate(q), &mut best);
        }
        for &e in &on {
            let mut q = p.clone();
            q.walls.insert(e);
            keep(rate(q), &mut best);
        }
        if best.is_none() {
            let mut moves: Vec<(usize, usize)> = off.iter().flat_map(|&w| on.iter().map(move |&e| (w, e))).collect();
            rand.shuffle(&mut moves);
            for &(w, e) in moves.iter().take(budget) {
                let mut q = p.clone();
                q.walls.remove(w);
                q.walls.insert(e);
                keep(rate(q), &mut best);
                if best.is_some() {
                    break;
                }
            }
        }
        let Some((q, q_hc, q_st)) = best else {
            why(seed, &format!("tuning stopped {d} points off, round {round}"));
            break;
        };
        p = q;
        hc = q_hc;
        st = q_st;
    }
    (p, hc)
}
