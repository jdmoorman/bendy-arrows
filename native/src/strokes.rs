//! Single strokes, as research/single-stroke/search.ts (`singleStroke`) and
//! research/stroke-gen/generate.ts (`strokePuzzle`).

use crate::generator::{open_tiles_ok, port_for, random_hamiltonian, Rng};
use crate::logic::{deductions, LogicState, Opts, Rule, Rules, ALL_RULES, EASY_RULES};
use crate::model::{is_symmetric, OSet, Puzzle};

pub struct Stroke {
    /// Steps where the stroke's end had more than one way on, and the rules still picked one.
    pub decisions: usize,
    /// Steps the easy rules couldn't force, so all the rules were needed.
    pub hard: usize,
    /// Which rules forced the decisions, in first-use order.
    pub rules: Vec<(Rule, usize)>,
}

/// The next line the rules force at the stroke's end, if any.
fn forced_at(p: &Puzzle, segs: &OSet, head: usize, rules: Rules) -> Option<(usize, Rule)> {
    let st = LogicState { segs: segs.clone(), xs: OSet::new() };
    for d in deductions(p, &st, rules, &Opts::default()) {
        for &e in &d.segs {
            if segs.has(e) {
                continue;
            }
            let (a, b) = p.edge_cells(e);
            if a == head || b == head {
                return Some((e, d.rule));
            }
        }
    }
    None
}

/// Whether the puzzle draws in one stroke from the tail, each line forced by the easy rules
/// applied to the stroke so far (with `fallback`, a step may use all the rules, counted as hard).
pub fn single_stroke(p: &Puzzle, fallback: bool) -> Option<Stroke> {
    if p.endpoints.len() != 2 {
        return None;
    }
    let easy = Rules::of(&EASY_RULES);
    let all = Rules::of(&ALL_RULES);
    let exit = p.port_cell(p.endpoints[1]);
    let mut head = p.port_cell(p.endpoints[0]);
    let mut segs = OSet::new();
    let mut visited = vec![false; p.n()];
    visited[head] = true;
    let mut seen = 1;
    let total = p.open_cells().len();
    let mut out = Stroke { decisions: 0, hard: 0, rules: vec![] };
    while seen < total {
        let mut f = forced_at(p, &segs, head, easy);
        if f.is_none() && fallback {
            f = forced_at(p, &segs, head, all);
            if f.is_some() {
                out.hard += 1;
            }
        }
        let (next, rule) = f?;
        let ways = p
            .neighbors(head)
            .iter()
            .filter(|&c| !visited[c] && !p.blocked.has(c) && !p.edge_between(head, c).is_some_and(|e| p.walls.has(e)))
            .count();
        if ways > 1 {
            out.decisions += 1;
            match out.rules.iter_mut().find(|r| r.0 == rule) {
                Some(r) => r.1 += 1,
                None => out.rules.push((rule, 1)),
            }
        }
        let (a, b) = p.edge_cells(next);
        head = if a == head { b } else { a };
        if visited[head] {
            return None;
        }
        segs.insert(next);
        visited[head] = true;
        seen += 1;
    }
    (head == exit).then_some(out)
}

/// One forced line out of the stroke's end, if the easy rules give one.
fn next_line(p: &Puzzle, segs: &OSet, head: usize) -> Option<usize> {
    forced_at(p, segs, head, Rules::of(&EASY_RULES)).map(|f| f.0)
}

/// Draw every line the easy rules force out of the stroke's end, in turn.
fn advance(p: &Puzzle, segs: &mut OSet, head: &mut usize) {
    while let Some(e) = next_line(p, segs, *head) {
        let (a, b) = p.edge_cells(e);
        segs.insert(e);
        *head = if a == *head { b } else { a };
    }
}

/// A single-stroke puzzle built up wall by wall (stroke-gen `strokePuzzle`): a random path is
/// the hidden solution; whenever the stroke from the tail is stuck, a wall the path doesn't cross
/// is added that frees it (random: the first; greedy: the one it then runs furthest with).
/// Unneeded walls are then pruned.
pub fn stroke_puzzle(w: usize, h: usize, seed: u64, black_density: f64, greedy: bool) -> Option<Puzzle> {
    let mut rand = Rng::new(seed);
    let mut p = Puzzle::new(w, h);
    let cells = w * h;
    let want = (cells as f64 * black_density).round() as usize;
    let mut tries = 0;
    while p.blocked.len() < want && tries < cells * 4 {
        tries += 1;
        let c = (rand.next() * cells as f64) as usize;
        if p.blocked.has(c) {
            continue;
        }
        p.blocked.insert(c);
        if !open_tiles_ok(&p) {
            p.blocked.remove(c);
        }
    }
    let order = random_hamiltonian(&p, &mut rand)?;
    let a = port_for(&p, order[0], &mut rand);
    let b = port_for(&p, order[order.len() - 1], &mut rand);
    p.endpoints = vec![a, b];
    let mut path = vec![false; p.edge_count()];
    for i in 1..order.len() {
        path[p.edge_between(order[i - 1], order[i]).unwrap()] = true;
    }
    let mut segs = OSet::new();
    let mut head = order[0];
    for _ in 0..cells * 2 {
        advance(&p, &mut segs, &mut head);
        if segs.len() == order.len() - 1 {
            break;
        }
        let mut spare: Vec<usize> = (0..p.edge_count()).filter(|&e| p.usable(e) && !path[e]).collect();
        rand.shuffle(&mut spare);
        let mut wall = None;
        let mut best: isize = -1;
        for &e in &spare {
            p.walls.insert(e);
            if next_line(&p, &segs, head).is_some() {
                if !greedy {
                    p.walls.remove(e);
                    wall = Some(e);
                    break;
                }
                let mut t = segs.clone();
                let mut th = head;
                advance(&p, &mut t, &mut th);
                if t.len() as isize > best {
                    best = t.len() as isize;
                    wall = Some(e);
                }
            }
            p.walls.remove(e);
        }
        p.walls.insert(wall?);
    }
    if segs.len() != order.len() - 1 {
        return None;
    }
    single_stroke(&p, false)?;
    let mut walls: Vec<usize> = p.walls.items().to_vec();
    rand.shuffle(&mut walls);
    for e in walls {
        p.walls.remove(e);
        if single_stroke(&p, false).is_none() {
            p.walls.insert(e);
        }
    }
    if is_symmetric(&p) {
        return None;
    }
    Some(p)
}
