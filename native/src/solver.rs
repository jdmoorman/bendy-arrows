//! Backtracking solver, as src/solver.ts.

use crate::logic::{run_logic, LogicState, Opts, ALL_RULES};
use crate::model::{OSet, Puzzle};
use crate::rules::check_solution;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    None,
    Unique,
    Multiple,
    Aborted,
}

impl Status {
    pub fn name(self) -> &'static str {
        match self {
            Status::None => "none",
            Status::Unique => "unique",
            Status::Multiple => "multiple",
            Status::Aborted => "aborted",
        }
    }
}

pub struct SolveResult {
    pub status: Status,
    /// Each a sorted edge list.
    pub solutions: Vec<Vec<usize>>,
    pub nodes: u64,
}

pub struct SolveOpts {
    pub max_solutions: usize,
    pub node_limit: u64,
    pub must_use: Vec<usize>,
    pub seed: Option<i64>,
    pub logic_first: bool,
}

impl Default for SolveOpts {
    fn default() -> Self {
        SolveOpts { max_solutions: 2, node_limit: 20_000_000, must_use: Vec::new(), seed: None, logic_first: true }
    }
}

#[inline]
pub fn color_of(p: &Puzzle, c: usize) -> u8 {
    let (r, col) = p.rc(c);
    ((r + col) & 1) as u8
}

pub struct Parity {
    pub ok: bool,
    pub end_color: Option<u8>,
}

pub fn parity_check(p: &Puzzle) -> Parity {
    let (mut a, mut b) = (0i64, 0i64);
    for c in 0..p.n() {
        if p.blocked.has(c) {
            continue;
        }
        if color_of(p, c) == 0 {
            a += 1
        } else {
            b += 1
        }
    }
    if (a - b).abs() > 1 {
        return Parity { ok: false, end_color: None };
    }
    let end_color = if a == b {
        None
    } else if a > b {
        Some(0)
    } else {
        Some(1)
    };
    let eps = p.endpoint_cells();
    if let Some(ec) = end_color {
        if eps.iter().any(|&c| color_of(p, c) != ec) {
            return Parity { ok: false, end_color };
        }
    } else if eps.len() == 2 && color_of(p, eps[0]) == color_of(p, eps[1]) {
        return Parity { ok: false, end_color };
    }
    Parity { ok: true, end_color }
}

struct Search<'a> {
    p: &'a Puzzle,
    adj: Vec<Vec<usize>>,
    open: Vec<usize>,
    endpoints: Vec<usize>,
    required: Vec<usize>,
    required_at: Vec<Vec<usize>>,
    visited: Vec<bool>,
    mark: Vec<u32>,
    stamp: u32,
    stack: Vec<usize>,
    order: Vec<usize>,
    visited_count: usize,
    nodes: u64,
    node_limit: u64,
    aborted: bool,
    found: Vec<Vec<usize>>,
    max: usize,
    rand: Option<u32>,
}

impl Search<'_> {
    fn done(&self) -> bool {
        self.aborted || self.found.len() >= self.max
    }
    fn next_rand(&mut self) -> f64 {
        let mut s = self.rand.unwrap();
        s ^= s << 13;
        s ^= s >> 17;
        s ^= s << 5;
        self.rand = Some(s);
        s as f64 / 4294967296.0
    }
    fn record(&mut self) {
        let p = self.p;
        let mut edges: Vec<usize> = self.order.windows(2).map(|w| p.edge_between(w[0], w[1]).unwrap()).collect();
        if !self.required.is_empty() {
            let set = OSet::from_iter(edges.iter().copied());
            if !self.required.iter().all(|&e| set.has(e)) {
                return;
            }
        }
        edges.sort_unstable();
        if !self.found.contains(&edges) {
            self.found.push(edges);
        }
    }
    fn feasible(&mut self, cur: usize) -> bool {
        let remaining = self.open.len() - self.visited_count;
        if remaining == 0 {
            return true;
        }
        self.stamp = self.stamp.wrapping_add(1);
        if self.stamp == 0 {
            self.mark.iter_mut().for_each(|m| *m = 0);
            self.stamp = 1;
        }
        let st = self.stamp;
        self.stack.clear();
        self.stack.push(cur);
        self.mark[cur] = st;
        let mut reached = 0;
        while let Some(c) = self.stack.pop() {
            for &nb in &self.adj[c] {
                if !self.visited[nb] && self.mark[nb] != st {
                    self.mark[nb] = st;
                    reached += 1;
                    self.stack.push(nb);
                }
            }
        }
        if reached < remaining {
            return false;
        }
        let mut ends = 0;
        for &u in &self.open {
            if self.visited[u] {
                continue;
            }
            let mut avail = 0;
            for &nb in &self.adj[u] {
                if !self.visited[nb] || nb == cur {
                    avail += 1;
                }
            }
            if avail < 2 {
                if avail == 0 {
                    return false;
                }
                if self.endpoints.len() == 2 && u != self.endpoints[1] {
                    return false;
                }
                ends += 1;
                if ends > 1 {
                    return false;
                }
            }
        }
        true
    }
    fn onward(&self, c: usize) -> usize {
        self.adj[c].iter().filter(|&&nb| !self.visited[nb]).count()
    }
    fn dfs(&mut self, cur: usize, prev: Option<usize>) {
        self.nodes += 1;
        if self.nodes & 0xffff == 0 && self.nodes > self.node_limit {
            self.aborted = true;
        }
        if self.aborted {
            return;
        }
        let open_count = self.open.len();
        if self.visited_count == open_count {
            if self.endpoints.len() < 2 || cur == self.endpoints[1] {
                self.record();
            }
            return;
        }
        let mut forced = None;
        for &g in &self.required_at[cur] {
            if Some(g) == prev {
                continue;
            }
            if self.visited[g] {
                return;
            }
            if forced.is_some() {
                return;
            }
            forced = Some(g);
        }
        let mut cands: Vec<usize> = match forced {
            Some(f) => vec![f],
            None => self.adj[cur].iter().copied().filter(|&nb| !self.visited[nb]).collect(),
        };
        if cands.len() > 1 {
            if self.rand.is_some() {
                for i in (1..cands.len()).rev() {
                    let j = (self.next_rand() * (i + 1) as f64) as usize;
                    cands.swap(i, j);
                }
            }
            let keys: Vec<(usize, usize)> = cands.iter().map(|&c| (self.onward(c), c)).collect();
            let mut idx: Vec<usize> = (0..cands.len()).collect();
            idx.sort_by_key(|&i| keys[i].0);
            cands = idx.into_iter().map(|i| keys[i].1).collect();
        }
        for next in cands {
            if self.visited[next] {
                continue;
            }
            if self.endpoints.len() == 2 && next == self.endpoints[1] && self.visited_count + 1 < open_count {
                continue;
            }
            self.visited[next] = true;
            self.visited_count += 1;
            self.order.push(next);
            if self.feasible(next) {
                self.dfs(next, Some(cur));
            }
            self.order.pop();
            self.visited_count -= 1;
            self.visited[next] = false;
            if self.done() {
                return;
            }
        }
    }
}

pub fn solve(p: &Puzzle, opts: &SolveOpts) -> SolveResult {
    let none = || SolveResult { status: Status::None, solutions: vec![], nodes: 0 };
    let n = p.n();
    let open = p.open_cells();
    let endpoints = p.endpoint_cells();
    if open.is_empty() {
        return none();
    }
    if endpoints.iter().any(|&c| p.blocked.has(c)) {
        return none();
    }
    if endpoints.len() == 2 && endpoints[0] == endpoints[1] && open.len() > 1 {
        return none();
    }
    let mut required_at: Vec<Vec<usize>> = vec![Vec::new(); n];
    for &e in &opts.must_use {
        if !p.usable(e) {
            return none();
        }
        let (a, b) = p.edge_cells(e);
        required_at[a].push(b);
        required_at[b].push(a);
    }
    if open.iter().any(|&c| required_at[c].len() > 2) || endpoints.iter().any(|&c| required_at[c].len() > 1) {
        return none();
    }
    if open.len() == 1 {
        return SolveResult { status: Status::Unique, solutions: vec![vec![]], nodes: 0 };
    }
    let mut adj: Vec<Vec<usize>> = vec![Vec::new(); n];
    for &c in &open {
        for nb in p.neighbors(c).iter() {
            if !p.blocked.has(nb) && !p.walls.has(p.edge_between(c, nb).unwrap()) {
                adj[c].push(nb);
            }
        }
    }
    if open.iter().any(|&c| adj[c].is_empty()) {
        return none();
    }
    let dead: Vec<usize> = open.iter().copied().filter(|&c| adj[c].len() == 1).collect();
    if dead.len() > 2 {
        return none();
    }
    let unfixed = dead.iter().filter(|c| !endpoints.contains(c)).count();
    if unfixed + endpoints.len() > 2 {
        return none();
    }
    let parity = parity_check(p);
    if !parity.ok {
        return none();
    }
    if opts.logic_first && opts.must_use.is_empty() {
        let logic = run_logic(p, &ALL_RULES, &LogicState::default(), &Opts::default());
        if logic.solved && check_solution(p, &logic.state.segs).solved {
            return SolveResult { status: Status::Unique, solutions: vec![logic.state.segs.sorted()], nodes: 0 };
        }
    }
    let starts: Vec<usize> = if !endpoints.is_empty() {
        vec![endpoints[0]]
    } else if !dead.is_empty() {
        vec![dead[0]]
    } else {
        open.iter().copied().filter(|&c| parity.end_color.map_or(true, |ec| color_of(p, c) == ec)).collect()
    };
    let rand = opts.seed.map(|s| {
        let v = s as i32 as u32;
        if v == 0 {
            0x9e3779b9
        } else {
            v
        }
    });
    let mut s = Search {
        p,
        adj,
        open,
        endpoints,
        required: opts.must_use.clone(),
        required_at,
        visited: vec![false; n],
        mark: vec![0; n],
        stamp: 0,
        stack: Vec::new(),
        order: Vec::new(),
        visited_count: 0,
        nodes: 0,
        node_limit: opts.node_limit,
        aborted: false,
        found: Vec::new(),
        max: opts.max_solutions,
        rand,
    };
    for st in starts {
        s.visited[st] = true;
        s.visited_count = 1;
        s.order.push(st);
        if s.required_at[st].len() <= 1 && s.feasible(st) {
            s.dfs(st, None);
        }
        s.order.pop();
        s.visited[st] = false;
        s.visited_count = 0;
        if s.done() {
            break;
        }
    }
    let status = if s.aborted && s.found.len() < s.max {
        Status::Aborted
    } else {
        match s.found.len() {
            0 => Status::None,
            1 => Status::Unique,
            _ => Status::Multiple,
        }
    };
    SolveResult { status, solutions: s.found, nodes: s.nodes }
}
