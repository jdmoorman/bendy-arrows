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

/// Tiles as bits, `W` words of 64 (tile `c` is bit `c % 64` of word `c / 64`).
#[derive(Clone, Copy, PartialEq, Eq)]
struct Bits<const W: usize>([u64; W]);

impl<const W: usize> Bits<W> {
    const ZERO: Self = Bits([0; W]);
    fn has(&self, c: usize) -> bool {
        self.0[c >> 6] >> (c & 63) & 1 != 0
    }
    fn set(&mut self, c: usize) {
        self.0[c >> 6] |= 1 << (c & 63);
    }
    fn clear(&mut self, c: usize) {
        self.0[c >> 6] &= !(1 << (c & 63));
    }
    fn and(self, o: Self) -> Self {
        Bits(std::array::from_fn(|i| self.0[i] & o.0[i]))
    }
    fn or(self, o: Self) -> Self {
        Bits(std::array::from_fn(|i| self.0[i] | o.0[i]))
    }
    fn and_not(self, o: Self) -> Self {
        Bits(std::array::from_fn(|i| self.0[i] & !o.0[i]))
    }
    fn is_zero(&self) -> bool {
        self.0.iter().all(|&x| x == 0)
    }
    fn count(&self) -> u32 {
        self.0.iter().map(|x| x.count_ones()).sum()
    }
    fn add(self, o: Self) -> Self {
        let mut out = [0; W];
        let mut carry = false;
        for i in 0..W {
            let (a, c1) = self.0[i].overflowing_add(o.0[i]);
            let (b, c2) = a.overflowing_add(carry as u64);
            out[i] = b;
            carry = c1 || c2;
        }
        Bits(out)
    }
    /// The bits back to front (bit `i` to bit `64 W - 1 - i`).
    fn rev(self) -> Self {
        Bits(std::array::from_fn(|i| self.0[W - 1 - i].reverse_bits()))
    }
    /// From each tile of `self`, on up through `links` (tiles joined to the next one up): each
    /// run of links a tile is on fills, through the run's last tile.
    fn fill_up(self, links: Self) -> Self {
        let mut x = self.and(links).add(links);
        for i in 0..W {
            x.0[i] ^= links.0[i];
        }
        self.or(x)
    }
    /// Every tile moved `k` places up (0 < k < 64).
    fn up(self, k: u32) -> Self {
        Bits(std::array::from_fn(|i| self.0[i] << k | if i > 0 { self.0[i - 1] >> (64 - k) } else { 0 }))
    }
    /// Every tile moved `k` places down (0 < k < 64).
    fn down(self, k: u32) -> Self {
        Bits(std::array::from_fn(|i| self.0[i] >> k | if i + 1 < W { self.0[i + 1] << (64 - k) } else { 0 }))
    }
}

struct Search<'a, const W: usize> {
    p: &'a Puzzle,
    adj: Vec<Vec<usize>>,
    open: Vec<usize>,
    endpoints: Vec<usize>,
    required: Vec<usize>,
    required_at: Vec<Vec<usize>>,
    visited: Vec<bool>,
    /// Open tiles not yet visited.
    free: Bits<W>,
    /// Tiles with a line to the east, west, south and north.
    go: [Bits<W>; 4],
    /// Each tile's unvisited neighbours (through an open border).
    free_deg: Vec<u8>,
    /// Unvisited tiles with no unvisited neighbour, and with one.
    deg0: Bits<W>,
    deg1: Bits<W>,
    /// Each tile's neighbours.
    nbr: Vec<Bits<W>>,
    order: Vec<usize>,
    visited_count: usize,
    nodes: u64,
    node_limit: u64,
    aborted: bool,
    found: Vec<Vec<usize>>,
    max: usize,
    rand: Option<u32>,
}

impl<const W: usize> Search<'_, W> {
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
    fn mark_deg(&mut self, u: usize) {
        self.deg0.clear(u);
        self.deg1.clear(u);
        if !self.visited[u] {
            match self.free_deg[u] {
                0 => self.deg0.set(u),
                1 => self.deg1.set(u),
                _ => {}
            }
        }
    }
    fn visit(&mut self, c: usize) {
        self.visited[c] = true;
        self.visited_count += 1;
        self.free.clear(c);
        self.mark_deg(c);
        for i in 0..self.adj[c].len() {
            let m = self.adj[c][i];
            self.free_deg[m] -= 1;
            self.mark_deg(m);
        }
    }
    fn unvisit(&mut self, c: usize) {
        self.visited[c] = false;
        self.visited_count -= 1;
        self.free.set(c);
        self.mark_deg(c);
        for i in 0..self.adj[c].len() {
            let m = self.adj[c][i];
            self.free_deg[m] += 1;
            self.mark_deg(m);
        }
    }
    /// Whether the unvisited tiles can still be drawn from `cur`: each has two ways in (counting
    /// `cur`), except at most one end (the exit, if fixed), and all are reachable from `cur`.
    fn feasible(&self, cur: usize) -> bool {
        if self.visited_count == self.open.len() {
            return true;
        }
        let near = self.nbr[cur];
        if !self.deg0.and_not(near).is_zero() {
            return false;
        }
        let ends = self.deg1.and_not(near).or(self.deg0.and(near));
        match ends.count() {
            0 => {}
            1 => {
                if self.endpoints.len() == 2 && !ends.has(self.endpoints[1]) {
                    return false;
                }
            }
            _ => return false,
        }
        let w = self.p.w as u32;
        let free = self.free;
        let [e, wst, s, n] = self.go;
        // Free tiles with a line east to a free tile, and (back to front) west.
        let east = e.and(free).and(free.down(1));
        let west = wst.and(free).and(free.up(1)).rev();
        let mut reach = near.and(free);
        loop {
            // Whole rows at a time: east, then west, then a step north and south.
            let row = reach.fill_up(east);
            let row = row.or(row.rev().fill_up(west).rev());
            let grown = row.or(row.and(s).up(w)).or(row.and(n).down(w)).and(free);
            if grown == reach {
                return reach == free;
            }
            reach = grown;
        }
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
        let mut cands = [0usize; 4];
        let mut k = 0;
        match forced {
            Some(f) => {
                cands[0] = f;
                k = 1;
            }
            None => {
                for &nb in &self.adj[cur] {
                    if !self.visited[nb] {
                        cands[k] = nb;
                        k += 1;
                    }
                }
            }
        }
        if k > 1 {
            if self.rand.is_some() {
                for i in (1..k).rev() {
                    let j = (self.next_rand() * (i + 1) as f64) as usize;
                    cands.swap(i, j);
                }
            }
            // Fewest ways on first, ties kept in order.
            for i in 1..k {
                let mut j = i;
                while j > 0 && self.free_deg[cands[j - 1]] > self.free_deg[cands[j]] {
                    cands.swap(j - 1, j);
                    j -= 1;
                }
            }
        }
        for &next in &cands[..k] {
            if self.visited[next] {
                continue;
            }
            if self.endpoints.len() == 2 && next == self.endpoints[1] && self.visited_count + 1 < open_count {
                continue;
            }
            self.visit(next);
            self.order.push(next);
            if self.feasible(next) {
                self.dfs(next, Some(cur));
            }
            self.order.pop();
            self.unvisit(next);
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
    // Words of 64 tiles each, enough for the board.
    assert!(p.w < 64, "boards 64 or more tiles wide are not supported");
    macro_rules! by_words {
        ($($w:literal)*) => {
            match n.div_ceil(64) {
                $($w => search::<$w>(p, opts, adj, open, endpoints, required_at, starts, rand),)*
                _ => panic!("boards over {} tiles are not supported", 64 * 16),
            }
        };
    }
    by_words!(1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16)
}

#[allow(clippy::too_many_arguments)]
fn search<const W: usize>(
    p: &Puzzle,
    opts: &SolveOpts,
    adj: Vec<Vec<usize>>,
    open: Vec<usize>,
    endpoints: Vec<usize>,
    required_at: Vec<Vec<usize>>,
    starts: Vec<usize>,
    rand: Option<u32>,
) -> SolveResult {
    let n = p.n();
    let mut free = Bits::<W>::ZERO;
    for &c in &open {
        free.set(c);
    }
    let mut go = [Bits::<W>::ZERO; 4];
    let mut nbr = vec![Bits::<W>::ZERO; n];
    for &c in &open {
        for &m in &adj[c] {
            nbr[c].set(m);
            let d = if m == c + 1 { 0 } else if m + 1 == c { 1 } else if m > c { 2 } else { 3 };
            go[d].set(c);
        }
    }
    let free_deg: Vec<u8> = adj.iter().map(|a| a.len() as u8).collect();
    let mut s = Search::<W> {
        p,
        adj,
        open,
        endpoints,
        required: opts.must_use.clone(),
        required_at,
        visited: vec![false; n],
        free,
        go,
        free_deg,
        deg0: Bits::ZERO,
        deg1: Bits::ZERO,
        nbr,
        order: Vec::new(),
        visited_count: 0,
        nodes: 0,
        node_limit: opts.node_limit,
        aborted: false,
        found: Vec::new(),
        max: opts.max_solutions,
        rand,
    };
    for i in 0..s.open.len() {
        let c = s.open[i];
        s.mark_deg(c);
    }
    for st in starts {
        s.visit(st);
        s.order.push(st);
        if s.required_at[st].len() <= 1 && s.feasible(st) {
            s.dfs(st, None);
        }
        s.order.pop();
        s.unvisit(st);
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
