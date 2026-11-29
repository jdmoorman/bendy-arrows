//! Procedural generation, as src/generator.ts: the same seed gives the same puzzle.

use crate::difficulty::{rate_difficulty, Difficulty, DIFFICULTIES};
use crate::logic::{fast_step, apply, LogicState, Opts, Rule, ALL_RULES, EASY_RULES};
use crate::model::{is_symmetric, orient_ends, Puzzle, Side};
use crate::solver::{solve, SolveOpts, Status};

pub const NODE_LIMIT: u64 = 300_000;

/// mulberry32, as generator.ts `seededRandom`.
#[derive(Clone)]
pub struct Rng(u32);

impl Rng {
    pub fn new(seed: u64) -> Rng {
        Rng(seed as u32)
    }
    pub fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b79f5);
        let mut t = self.0;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        (t ^ (t >> 14)) as f64 / 4294967296.0
    }
    pub fn below(&mut self, n: usize) -> usize {
        (self.next() * n as f64) as usize
    }
    pub fn shuffle<T>(&mut self, xs: &mut [T]) {
        for i in (1..xs.len()).rev() {
            let j = self.below(i + 1);
            xs.swap(i, j);
        }
    }
    pub fn pick<T: Copy>(&mut self, xs: &[T]) -> T {
        xs[self.below(xs.len())]
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Clues {
    Mixed,
    Walls,
    Tiles,
}

#[derive(Clone, Debug)]
pub struct GenOpts {
    pub w: usize,
    pub h: usize,
    pub difficulties: Vec<Difficulty>,
    pub clues: Clues,
    pub minimal: bool,
    pub max_obstacles: Option<usize>,
    pub black_density: Option<(f64, f64)>,
    pub attempts: Option<usize>,
    pub seed: u64,
}

pub struct GenResult {
    pub puzzle: Puzzle,
    pub difficulty: Difficulty,
    pub attempts: usize,
}

pub fn is_unique(p: &Puzzle) -> bool {
    solve(p, &SolveOpts { node_limit: NODE_LIMIT, ..Default::default() }).status == Status::Unique
}

pub fn logic_solves(p: &Puzzle, rules: &[Rule], opts: &Opts) -> bool {
    let mut st = LogicState::default();
    for _ in 0..=p.edge_count() {
        let step = fast_step(p, &st, rules, opts);
        if step.solved {
            return true;
        }
        if step.contra.is_some() || (step.segs.is_empty() && step.xs.is_empty()) {
            return false;
        }
        st = apply(&st, &step.segs, &step.xs);
    }
    false
}

pub const MEDIUM_BALANCE_AREA: usize = 8;

/// Which rules a puzzle needs (test samples), not the difficulty players see.
pub fn rules_needed(p: &Puzzle) -> Difficulty {
    let o = Opts::default();
    if logic_solves(p, &EASY_RULES, &o) {
        return Difficulty::Easy;
    }
    if logic_solves(p, &ALL_RULES, &Opts { balance_max_area: MEDIUM_BALANCE_AREA, ..o.clone() }) {
        return Difficulty::Medium;
    }
    if logic_solves(p, &ALL_RULES, &o) {
        return Difficulty::Hard;
    }
    Difficulty::VeryHard
}

pub fn generate(opts: &GenOpts, cancel: &dyn Fn() -> bool) -> Option<GenResult> {
    let mut rand = Rng::new(opts.seed);
    let wanted: Vec<Difficulty> = if opts.difficulties.is_empty() { DIFFICULTIES.to_vec() } else { opts.difficulties.clone() };
    let mut best: Option<(GenResult, usize)> = None;
    let mut attempt = 0;
    while opts.attempts.map_or(true, |a| attempt < a) {
        attempt += 1;
        if cancel() {
            break;
        }
        let Some(p) = attempt_puzzle(opts, &mut rand) else { continue };
        if opts.max_obstacles.is_some_and(|m| p.obstacle_count() > m) {
            continue;
        }
        let difficulty = rate_difficulty(&p);
        let result = GenResult { puzzle: orient_ends(&p, true), difficulty, attempts: attempt };
        if wanted.contains(&difficulty) {
            return Some(result);
        }
        let off = wanted.iter().map(|&d| (d as i32 - difficulty as i32).unsigned_abs() as usize).min().unwrap();
        if best.as_ref().map_or(true, |b| off < b.1) {
            best = Some((result, off));
        }
    }
    best.map(|b| b.0)
}

fn attempt_puzzle(opts: &GenOpts, rand: &mut Rng) -> Option<Puzzle> {
    let mut p = Puzzle::new(opts.w, opts.h);
    let (lo, hi) = opts.black_density.unwrap_or(if opts.clues == Clues::Tiles { (0.08, 0.2) } else { (0.0, 0.08) });
    let density = if opts.clues == Clues::Walls { 0.0 } else { lo + rand.next() * (hi - lo) };
    add_black_tiles(&mut p, rand, density);
    let mut unique = if opts.clues == Clues::Tiles {
        unique_by_tiles(p, rand)?
    } else {
        let order = random_hamiltonian(&p, rand)?;
        unique_from_solution(p, &order, rand)?
    };
    if opts.minimal || opts.max_obstacles.is_some() {
        minimise(&mut unique, rand, &|q, tile_went| (!tile_went || open_tiles_ok(q)) && is_unique(q));
    }
    if let Some(m) = opts.max_obstacles {
        if unique.obstacle_count() > m && !sparsify(&mut unique, opts, rand) {
            return None;
        }
    }
    if is_symmetric(&unique) {
        return None;
    }
    Some(unique)
}

pub fn add_black_tiles(p: &mut Puzzle, rand: &mut Rng, density: f64) {
    let n = p.n();
    let want = (n as f64 * density).floor() as usize;
    let mut order: Vec<usize> = (0..n).collect();
    rand.shuffle(&mut order);
    for c in order {
        if p.blocked.len() >= want {
            break;
        }
        if p.blocked.has(c) {
            continue;
        }
        p.blocked.insert(c);
        if !open_tiles_ok(p) {
            p.blocked.remove(c);
        }
    }
}

pub fn open_tiles_ok(p: &Puzzle) -> bool {
    let open = p.open_cells();
    if open.len() < 4 {
        return false;
    }
    for &c in &open {
        if p.neighbors(c).iter().filter(|&m| !p.blocked.has(m)).count() < 2 {
            return false;
        }
    }
    let mut seen = vec![false; p.n()];
    seen[open[0]] = true;
    let mut stack = vec![open[0]];
    let mut count = 1;
    while let Some(c) = stack.pop() {
        for m in p.neighbors(c).iter() {
            if !p.blocked.has(m) && !seen[m] {
                seen[m] = true;
                count += 1;
                stack.push(m);
            }
        }
    }
    count == open.len()
}

fn on_frame(p: &Puzzle, c: usize) -> bool {
    let (r, col) = p.rc(c);
    r == 0 || col == 0 || r == p.h - 1 || col == p.w - 1
}

pub fn random_hamiltonian(p: &Puzzle, rand: &mut Rng) -> Option<Vec<usize>> {
    let mut path = starting_path(p)?;
    let n = path.len();
    let mut pos = vec![usize::MAX; p.n()];
    let backbite = |path: &mut Vec<usize>, rand: &mut Rng, pos: &mut Vec<usize>| {
        if rand.next() < 0.5 {
            path.reverse();
        }
        let len = path.len();
        let end = path[len - 1];
        let prev = if len >= 2 { Some(path[len - 2]) } else { None };
        let mut options = [0usize; 4];
        let mut k = 0;
        for m in p.neighbors(end).iter() {
            if !p.blocked.has(m) && Some(m) != prev && !p.walls.has(p.edge_between(end, m).unwrap()) {
                options[k] = m;
                k += 1;
            }
        }
        if k == 0 {
            return;
        }
        let target = rand.pick(&options[..k]);
        let _ = pos;
        let i = path.iter().position(|&x| x == target).unwrap();
        path[i + 1..].reverse();
    };
    for _ in 0..20 * n {
        backbite(&mut path, rand, &mut pos);
    }
    let done = |path: &Vec<usize>| on_frame(p, path[0]) && on_frame(p, path[path.len() - 1]);
    let mut k = 0;
    while k < 200 * n && !done(&path) {
        backbite(&mut path, rand, &mut pos);
        k += 1;
    }
    if done(&path) {
        Some(path)
    } else {
        None
    }
}

fn starting_path(p: &Puzzle) -> Option<Vec<usize>> {
    if p.blocked.is_empty() && p.walls.is_empty() {
        let mut out = Vec::with_capacity(p.n());
        for r in 0..p.h {
            for i in 0..p.w {
                out.push(r * p.w + if r % 2 == 1 { p.w - 1 - i } else { i });
            }
        }
        return Some(out);
    }
    let mut q = p.clone();
    q.endpoints.clear();
    let r = solve(&q, &SolveOpts { max_solutions: 1, node_limit: NODE_LIMIT, ..Default::default() });
    let edges = r.solutions.into_iter().next()?;
    let mut lines = vec![0u32; p.n()];
    let mut seen_order: Vec<usize> = Vec::new();
    for &e in &edges {
        let (a, b) = p.edge_cells(e);
        for c in [a, b] {
            if lines[c] == 0 {
                seen_order.push(c);
            }
            lines[c] += 1;
        }
    }
    let start = if edges.is_empty() { p.open_cells()[0] } else { *seen_order.iter().find(|&&c| lines[c] == 1).unwrap() };
    Some(walk_edges(p, &edges, start))
}

fn walk_edges(p: &Puzzle, edges: &[usize], start: usize) -> Vec<usize> {
    let mut nb: Vec<Vec<usize>> = vec![Vec::new(); p.n()];
    for &e in edges {
        let (a, b) = p.edge_cells(e);
        nb[a].push(b);
        nb[b].push(a);
    }
    let mut out = vec![start];
    let mut prev = usize::MAX;
    let mut cur = start;
    while let Some(&next) = nb[cur].iter().find(|&&m| m != prev) {
        if next == start {
            break;
        }
        prev = cur;
        cur = next;
        out.push(cur);
    }
    out
}

pub fn port_for(p: &Puzzle, c: usize, rand: &mut Rng) -> usize {
    let (r, col) = p.rc(c);
    let mut sides: Vec<(Side, usize)> = Vec::new();
    if r == 0 {
        sides.push((Side::Top, col));
    }
    if r == p.h - 1 {
        sides.push((Side::Bottom, col));
    }
    if col == 0 {
        sides.push((Side::Left, r));
    }
    if col == p.w - 1 {
        sides.push((Side::Right, r));
    }
    let (side, i) = rand.pick(&sides);
    p.port_id(side, i)
}

fn unique_from_solution(mut p: Puzzle, order: &[usize], rand: &mut Rng) -> Option<Puzzle> {
    let mut solution = vec![false; p.edge_count()];
    for i in 1..order.len() {
        solution[p.edge_between(order[i - 1], order[i]).unwrap()] = true;
    }
    p.endpoints = vec![port_for(&p, order[0], rand), port_for(&p, order[order.len() - 1], rand)];
    for _ in 0..4 * order.len() {
        let r = solve(&p, &SolveOpts { node_limit: NODE_LIMIT, ..Default::default() });
        match r.status {
            Status::Unique => return Some(p),
            Status::None => return None,
            _ => {}
        }
        let other = r.solutions.iter().find(|s| s.iter().any(|&e| !solution[e]));
        let mut cands: Vec<usize> = other.map(|s| s.iter().copied().filter(|&e| !solution[e]).collect()).unwrap_or_default();
        if cands.is_empty() {
            for &c in order {
                for m in p.neighbors(c).iter() {
                    if c < m && !p.blocked.has(m) {
                        let e = p.edge_between(c, m).unwrap();
                        if !solution[e] {
                            cands.push(e);
                        }
                    }
                }
            }
            cands.retain(|&e| !p.walls.has(e));
        }
        if cands.is_empty() {
            return None;
        }
        let e = rand.pick(&cands);
        p.walls.insert(e);
    }
    None
}

fn solution_count(p: &Puzzle, cap: usize) -> usize {
    let r = solve(p, &SolveOpts { max_solutions: cap, node_limit: NODE_LIMIT, ..Default::default() });
    if r.status == Status::Aborted && r.solutions.len() < cap {
        return cap;
    }
    r.solutions.len()
}

fn unique_by_tiles(mut p: Puzzle, rand: &mut Rng) -> Option<Puzzle> {
    const CAP: usize = 40;
    let order = random_hamiltonian(&p, rand)?;
    p.endpoints = vec![port_for(&p, order[0], rand), port_for(&p, order[order.len() - 1], rand)];
    let mut count = solution_count(&p, CAP);
    if count == 0 {
        return None;
    }
    let mut tries = 0;
    while tries < 6 * p.n() && count > 1 {
        tries += 1;
        let cands = p.open_cells();
        let c = rand.pick(&cands);
        p.blocked.insert(c);
        if p.endpoints.iter().any(|&e| p.blocked.has(p.port_cell(e))) || !open_tiles_ok(&p) {
            p.blocked.remove(c);
            continue;
        }
        let next = solution_count(&p, CAP);
        if next == 0 || next > count {
            p.blocked.remove(c);
            continue;
        }
        count = next;
    }
    if count == 1 {
        Some(p)
    } else {
        None
    }
}

/// Remove each clue the puzzle doesn't need, in random order.
pub fn minimise(p: &mut Puzzle, rand: &mut Rng, keep: &dyn Fn(&Puzzle, bool) -> bool) {
    let mut clues: Vec<(bool, usize)> = p.walls.iter().map(|id| (true, id)).chain(p.blocked.iter().map(|id| (false, id))).collect();
    rand.shuffle(&mut clues);
    for (wall, id) in clues {
        if wall {
            p.walls.remove(id);
        } else {
            p.blocked.remove(id);
        }
        if !keep(p, !wall) {
            if wall {
                p.walls.insert(id);
            } else {
                p.blocked.insert(id);
            }
        }
    }
}

const SPARSIFY_TRIES: usize = 40;

fn sparsify(p: &mut Puzzle, opts: &GenOpts, rand: &mut Rng) -> bool {
    let max = opts.max_obstacles.unwrap_or(usize::MAX);
    let put = |p: &mut Puzzle, o: (bool, usize), on: bool| {
        let set = if o.0 { &mut p.walls } else { &mut p.blocked };
        if on {
            set.insert(o.1);
        } else {
            set.remove(o.1);
        }
    };
    let keep: Vec<usize> = p.endpoints.iter().map(|&e| p.port_cell(e)).collect();
    let mut tries = 0;
    while tries < SPARSIFY_TRIES && p.obstacle_count() > max {
        tries += 1;
        let mut obstacles: Vec<(bool, usize)> = p.walls.iter().map(|id| (true, id)).chain(p.blocked.iter().map(|id| (false, id))).collect();
        rand.shuffle(&mut obstacles);
        if obstacles.len() < 2 {
            return false;
        }
        let (a, b) = (obstacles[0], obstacles[1]);
        put(p, a, false);
        put(p, b, false);
        if is_unique(p) {
            continue;
        }
        let r = solve(p, &SolveOpts { node_limit: NODE_LIMIT, ..Default::default() });
        let mut used = crate::model::OSet::new();
        for s in &r.solutions {
            for &e in s {
                used.insert(e);
            }
        }
        let mut cands: Vec<(bool, usize)> = Vec::new();
        if opts.clues != Clues::Tiles {
            for e in used.iter() {
                if !p.walls.has(e) {
                    cands.push((true, e));
                }
            }
        }
        if opts.clues != Clues::Walls {
            let mut open = p.open_cells();
            rand.shuffle(&mut open);
            for &c in open.iter().take(40) {
                if !keep.contains(&c) {
                    cands.push((false, c));
                }
            }
        }
        rand.shuffle(&mut cands);
        let mut found = false;
        for &c in cands.iter().take(60) {
            put(p, c, true);
            if (c.0 || open_tiles_ok(p)) && is_unique(p) {
                found = true;
                break;
            }
            put(p, c, false);
        }
        if !found {
            put(p, a, true);
            put(p, b, true);
        }
    }
    p.obstacle_count() <= max
}
