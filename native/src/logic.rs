//! The deduction rules, hints and journeys, as src/logic.ts. Orders (of deductions, of sets)
//! follow the TS exactly, since hints and ratings pick the first of equals.

use crate::model::{FxMap, FxSet, OSet, Puzzle};
use crate::rules::check_solution;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[repr(u8)]
pub enum Rule {
    Continue,
    Corners,
    Passages,
    NoLoops,
    NoFinish,
    NoSeal,
    Bottlenecks,
    LoopDodge,
    Balance,
    Trial,
}

impl Rule {
    pub fn name(self) -> &'static str {
        match self {
            Rule::Continue => "continue",
            Rule::Corners => "corners",
            Rule::Passages => "passages",
            Rule::NoLoops => "noLoops",
            Rule::NoFinish => "noFinish",
            Rule::NoSeal => "noSeal",
            Rule::Bottlenecks => "bottlenecks",
            Rule::LoopDodge => "loopDodge",
            Rule::Balance => "balance",
            Rule::Trial => "trial",
        }
    }
    pub fn parse(s: &str) -> Option<Rule> {
        ALL_RULES.iter().chain([Rule::Trial].iter()).copied().find(|r| r.name() == s)
    }
}

use Rule::*;

pub const ALL_RULES: [Rule; 9] = [Continue, Corners, Passages, NoLoops, NoFinish, NoSeal, Bottlenecks, LoopDodge, Balance];
pub const ADVANCED_RULES: [Rule; 3] = [LoopDodge, Balance, Trial];
pub const EASY_RULES: [Rule; 7] = [Continue, Corners, Passages, NoLoops, NoFinish, NoSeal, Bottlenecks];
pub const HINT_ORDER: [Rule; 9] = [Continue, Corners, Passages, NoLoops, NoFinish, Bottlenecks, NoSeal, LoopDodge, Balance];
pub const STROKE_HINT_ORDER: [Rule; 10] = [Continue, Corners, Passages, NoLoops, NoFinish, Bottlenecks, NoSeal, LoopDodge, Trial, Balance];
const HINT_ORDER_ALL: [Rule; 10] = [Continue, Corners, Passages, NoLoops, NoFinish, Bottlenecks, NoSeal, LoopDodge, Balance, Trial];
const TRIAL_RULES: [Rule; 7] = [Corners, Passages, Continue, NoLoops, NoFinish, NoSeal, Bottlenecks];

/// A set of rules, as bits.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default, Hash)]
pub struct Rules(pub u16);

impl Rules {
    pub fn of(rs: &[Rule]) -> Rules {
        Rules(rs.iter().fold(0, |m, &r| m | 1 << r as u16))
    }
    #[inline]
    pub fn has(self, r: Rule) -> bool {
        self.0 & (1 << r as u16) != 0
    }
    pub fn with(self, r: Rule) -> Rules {
        Rules(self.0 | 1 << r as u16)
    }
}

/// Area sources for Checkerboard balance, as bits: mincut 1, mincut2 2.
pub const ALL_SOURCES: u8 = 3;

#[derive(Clone, Debug)]
pub struct Opts {
    pub balance_max_area: usize,
    pub sources: u8,
    pub focus: Option<usize>,
    pub lines_only: bool,
    /// Tiles joined to a stroke: contradictions that touch none of them are passed over
    /// (Trial's second look, for a break at the stroke behind one away from it).
    pub near: Option<Vec<bool>>,
}

impl Default for Opts {
    fn default() -> Self {
        Opts { balance_max_area: usize::MAX, sources: ALL_SOURCES, focus: None, lines_only: false, near: None }
    }
}

#[derive(Clone, Debug, Default)]
pub struct LogicState {
    pub segs: OSet,
    pub xs: OSet,
}

impl LogicState {
    pub fn marks(&self) -> usize {
        self.segs.len() + self.xs.len()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reason {
    TooMany,
    TooFew,
    CutOffLoop,
    Parity,
    Disagree,
    CutOff,
    Balance,
    OneBorder,
    TwoBorders,
    Stroke,
}

#[derive(Clone, Debug)]
pub struct Contra {
    pub cell: usize,
    pub cells: Option<Vec<usize>>,
    pub reason: Reason,
}

#[derive(Clone, Debug)]
pub struct Ded {
    pub rule: Rule,
    pub cell: usize,
    pub segs: Vec<usize>,
    pub xs: Vec<usize>,
    pub cells: Option<Vec<usize>>,
    pub size: Option<usize>,
    pub exit_tiles: Option<usize>,
}

impl Ded {
    fn new(rule: Rule, cell: usize, segs: Vec<usize>, xs: Vec<usize>) -> Ded {
        Ded { rule, cell, segs, xs, cells: None, size: None, exit_tiles: None }
    }
    fn size_key(&self) -> usize {
        self.cells.as_ref().map(|c| c.len()).or(self.size).unwrap_or(1)
    }
}

pub enum Analysis {
    Contra(Contra),
    Solved,
    Open(Vec<Ded>),
}

const OBVIOUS_LOOP: usize = 6;
const TRIAL_MAX_TILES: usize = 150;
const MAX_CUTS: usize = 4000;
const TWO_EXIT_AREA: usize = 30;

#[inline]
fn other(p: &Puzzle, e: usize, c: usize) -> usize {
    let (a, b) = p.edge_cells(e);
    if a == c {
        b
    } else {
        a
    }
}

#[inline]
fn shaded(p: &Puzzle, c: usize) -> bool {
    (c / p.w + c % p.w) % 2 == 1
}

pub fn needs(p: &Puzzle) -> Vec<i32> {
    let mut need = vec![0; p.n()];
    for c in 0..p.n() {
        if !p.blocked.has(c) {
            need[c] = 2;
        }
    }
    for c in p.endpoint_cells() {
        need[c] = 1;
    }
    need
}

fn parity_problem(p: &Puzzle, blocked: &dyn Fn(usize) -> bool) -> Option<Vec<usize>> {
    let (mut s, mut w) = (0i64, 0i64);
    for c in 0..p.n() {
        if blocked(c) {
            continue;
        }
        if shaded(p, c) {
            s += 1
        } else {
            w += 1
        }
    }
    let ends = p.endpoint_cells();
    if (s - w).abs() > 1 {
        return Some(vec![]);
    }
    if s != w {
        let wrong: Vec<usize> = ends.iter().copied().filter(|&c| shaded(p, c) != (s > w)).collect();
        if !wrong.is_empty() {
            return Some(wrong);
        }
    } else if ends.len() == 2 && shaded(p, ends[0]) == shaded(p, ends[1]) {
        return Some(ends);
    }
    None
}

pub fn board_parity(p: &Puzzle) -> Option<Contra> {
    let wrong = parity_problem(p, &|c| p.blocked.has(c))?;
    let open0 = (0..p.n()).find(|&c| !p.blocked.has(c)).unwrap_or(0);
    Some(Contra { cell: wrong.first().copied().unwrap_or(open0), cells: Some(wrong), reason: Reason::Parity })
}

fn closed_borders(p: &Puzzle, st: &LogicState, need: &[i32]) -> Vec<bool> {
    let mut closed = vec![false; p.edge_count()];
    for c in 0..p.n() {
        if p.blocked.has(c) {
            continue;
        }
        let es = p.cell_edges(c);
        if es.iter().filter(|&e| st.segs.has(e)).count() as i32 != need[c] {
            continue;
        }
        for e in es.iter() {
            if !st.segs.has(e) {
                closed[e] = true;
            }
        }
    }
    for (e, size) in early_loop_edges(p, st, need) {
        if size <= OBVIOUS_LOOP {
            closed[e] = true;
        }
    }
    closed
}

fn early_loop_edges(p: &Puzzle, st: &LogicState, need: &[i32]) -> Vec<(usize, usize)> {
    let n = p.n();
    let mut parent: Vec<usize> = (0..n).collect();
    let mut size = vec![1usize; n];
    fn find(parent: &mut [usize], mut x: usize) -> usize {
        while parent[x] != x {
            parent[x] = parent[parent[x]];
            x = parent[x];
        }
        x
    }
    let mut degree = vec![0i32; n];
    for e in st.segs.iter() {
        let (a, b) = p.edge_cells(e);
        degree[a] += 1;
        degree[b] += 1;
        let ra = find(&mut parent, a);
        let rb = find(&mut parent, b);
        if ra != rb {
            parent[ra] = rb;
            size[rb] += size[ra];
        }
    }
    let mut out = Vec::new();
    for c in 0..n {
        if p.blocked.has(c) {
            continue;
        }
        for e in p.cell_edges(c).iter() {
            let (a, b) = p.edge_cells(e);
            if a != c {
                continue;
            }
            if !p.usable(e) || st.segs.has(e) || st.xs.has(e) {
                continue;
            }
            if degree[a] != 1 || degree[b] != 1 || need[a] != 2 || need[b] != 2 {
                continue;
            }
            let r = find(&mut parent, a);
            if r != find(&mut parent, b) {
                continue;
            }
            out.push((e, size[r]));
        }
    }
    out
}

struct Pieces {
    of: Vec<isize>,
    order: Vec<Option<Vec<usize>>>,
}

fn drawn_pieces(p: &Puzzle, st: &LogicState) -> Pieces {
    let n = p.n();
    let mut nb: Vec<Vec<usize>> = vec![Vec::new(); n];
    for e in st.segs.iter() {
        let (a, b) = p.edge_cells(e);
        nb[a].push(b);
        nb[b].push(a);
    }
    let mut of = vec![-1isize; n];
    let mut order = Vec::new();
    for start in 0..n {
        if p.blocked.has(start) || of[start] >= 0 {
            continue;
        }
        let id = order.len() as isize;
        let mut tiles = vec![start];
        of[start] = id;
        let mut i = 0;
        while i < tiles.len() {
            let t = tiles[i];
            for &m in &nb[t] {
                if of[m] < 0 {
                    of[m] = id;
                    tiles.push(m);
                }
            }
            i += 1;
        }
        let end = tiles.iter().copied().find(|&c| nb[c].len() <= 1);
        let end = match end {
            Some(e) if !tiles.iter().any(|&c| nb[c].len() > 2) => e,
            _ => {
                order.push(None);
                continue;
            }
        };
        let mut walk = vec![end];
        let mut prev = usize::MAX;
        let mut cur = end;
        while let Some(&next) = nb[cur].iter().find(|&&m| m != prev) {
            prev = cur;
            cur = next;
            walk.push(cur);
        }
        order.push(if walk.len() == tiles.len() { Some(walk) } else { None });
    }
    Pieces { of, order }
}

fn loop_dodge(p: &Puzzle, c: usize, ways: &[usize], pieces: &Pieces) -> Option<Ded> {
    let beyond: Vec<usize> = ways.iter().map(|&e| other(p, e, c)).collect();
    for i in 0..3 {
        let jk: Vec<usize> = (0..3).filter(|&x| x != i).collect();
        let (j, k) = (jk[0], jk[1]);
        if pieces.of[beyond[j]] < 0 || pieces.of[beyond[j]] != pieces.of[beyond[k]] {
            continue;
        }
        let order = &pieces.order[pieces.of[beyond[j]] as usize];
        let mut d = Ded::new(LoopDodge, c, vec![ways[i]], vec![]);
        d.size = Some(order.as_ref().map_or(1, |o| o.len()));
        return Some(d);
    }
    None
}

fn early_finish_edges(p: &Puzzle, st: &LogicState, need: &[i32], closed: &[bool], open_count: usize) -> Vec<Ded> {
    let mut out = Vec::new();
    let ends = p.endpoint_cells();
    if ends.len() != 2 || ends[0] == ends[1] {
        return out;
    }
    let Pieces { of, order } = drawn_pieces(p, st);
    for e in 0..p.edge_count() {
        if !p.usable(e) || st.xs.has(e) || st.segs.has(e) || closed[e] {
            continue;
        }
        let (a, b) = p.edge_cells(e);
        if of[a] < 0 || of[b] < 0 || of[a] == of[b] {
            continue;
        }
        let (Some(aa), Some(bb)) = (&order[of[a] as usize], &order[of[b] as usize]) else { continue };
        let ends = aa.iter().chain(bb.iter()).filter(|&&c| need[c] == 1).count();
        if ends >= 2 && aa.len() + bb.len() < open_count {
            out.push(Ded::new(NoFinish, a, vec![], vec![e]));
        }
    }
    out
}

fn open_borders(p: &Puzzle, st: &LogicState, closed: &[bool]) -> Vec<usize> {
    (0..p.edge_count()).filter(|&e| p.usable(e) && !st.xs.has(e) && !st.segs.has(e) && !closed[e]).collect()
}

fn sealing_edges(p: &Puzzle, st: &LogicState, need: &[i32], closed: &[bool]) -> Vec<Ded> {
    let n = p.n();
    let cells = p.open_cells();
    let mut degree = vec![0i32; n];
    for e in st.segs.iter() {
        let (a, b) = p.edge_cells(e);
        degree[a] += 1;
        degree[b] += 1;
    }
    let mut usable: Vec<Vec<usize>> = vec![Vec::new(); n];
    for e in 0..p.edge_count() {
        if !p.usable(e) || st.xs.has(e) {
            continue;
        }
        let (a, b) = p.edge_cells(e);
        usable[a].push(e);
        usable[b].push(e);
    }
    let mut out = Vec::new();
    let mut seen = vec![false; n];
    let mut queue = Vec::with_capacity(n);
    for e in open_borders(p, st, closed) {
        let (a, b) = p.edge_cells(e);
        let fills_a = degree[a] + 1 == need[a];
        let fills_b = degree[b] + 1 == need[b];
        if !fills_a && !fills_b {
            continue;
        }
        let passable = |f: usize| {
            if f == e || st.segs.has(f) {
                return true;
            }
            if closed[f] {
                return false;
            }
            let (x, y) = p.edge_cells(f);
            !((fills_a && (x == a || y == a)) || (fills_b && (x == b || y == b)))
        };
        seen.iter_mut().for_each(|s| *s = false);
        seen[cells[0]] = true;
        queue.clear();
        queue.push(cells[0]);
        let mut i = 0;
        while i < queue.len() {
            let c = queue[i];
            for &f in &usable[c] {
                if !passable(f) {
                    continue;
                }
                let m = other(p, f, c);
                if !seen[m] {
                    seen[m] = true;
                    queue.push(m);
                }
            }
            i += 1;
        }
        if queue.len() == cells.len() {
            continue;
        }
        let rest: Vec<usize> = cells.iter().copied().filter(|&c| !seen[c]).collect();
        let sealed = if rest.len() <= queue.len() { rest } else { queue.clone() };
        let mut d = Ded::new(NoSeal, a, vec![], vec![e]);
        d.cells = Some(sealed);
        out.push(d);
    }
    out
}

/// Bridge finding (logic.ts `bridges`) over a flat adjacency, reusing its buffers between calls.
struct Bridges {
    start: Vec<u32>,
    edge: Vec<u32>,
    to: Vec<u32>,
    disc: Vec<i32>,
    low: Vec<i32>,
    stack: Vec<(u32, u32, u32)>,
    out: Vec<usize>,
}

impl Bridges {
    fn new(p: &Puzzle, adj: &[Vec<usize>]) -> Bridges {
        let n = adj.len();
        let mut start = Vec::with_capacity(n + 1);
        let mut edge = Vec::new();
        let mut to = Vec::new();
        for (c, es) in adj.iter().enumerate() {
            start.push(edge.len() as u32);
            for &e in es {
                edge.push(e as u32);
                to.push(other(p, e, c) as u32);
            }
        }
        start.push(edge.len() as u32);
        Bridges { start, edge, to, disc: vec![-1; n], low: vec![0; n], stack: Vec::with_capacity(n), out: Vec::new() }
    }
    /// The bridges with border `skip` (u32::MAX for none) taken away, into `self.out`.
    fn find(&mut self, cells: &[usize], skip: u32) {
        const NONE: u32 = u32::MAX;
        self.disc.iter_mut().for_each(|d| *d = -1);
        self.out.clear();
        let mut t = 0i32;
        for &s in cells {
            if self.disc[s] >= 0 {
                continue;
            }
            self.disc[s] = t;
            self.low[s] = t;
            t += 1;
            self.stack.push((s as u32, NONE, self.start[s]));
            while let Some(top) = self.stack.last_mut() {
                let (v, via, i) = *top;
                let v = v as usize;
                if i < self.start[v + 1] {
                    top.2 += 1;
                    let e = self.edge[i as usize];
                    if e == skip || e == via {
                        continue;
                    }
                    let w = self.to[i as usize] as usize;
                    if self.disc[w] < 0 {
                        self.disc[w] = t;
                        self.low[w] = t;
                        t += 1;
                        self.stack.push((w as u32, e, self.start[w]));
                    } else if self.disc[w] < self.low[v] {
                        self.low[v] = self.disc[w];
                    }
                } else {
                    self.stack.pop();
                    if let Some(&(u, _, _)) = self.stack.last() {
                        let u = u as usize;
                        if self.low[v] < self.low[u] {
                            self.low[u] = self.low[v];
                        }
                        if self.low[v] > self.disc[u] {
                            self.out.push(via as usize);
                        }
                    }
                }
            }
        }
    }
}

/// A label per border (indexed by edge) from the cycles through it: each border off a spanning
/// tree gets a random label, and a tree border the XOR of the labels of the borders whose cycle
/// runs through it. Bridges get 0, and two other borders form a cut exactly when their labels
/// are the same (and two that don't may share a label only by a rare accident).
fn cycle_labels(p: &Puzzle, cells: &[usize], adj: &[Vec<usize>], edges: &[usize]) -> Vec<u64> {
    let n = adj.len();
    let mut label = vec![0u64; p.edge_count()];
    let mut up = vec![usize::MAX; n];
    let mut seen = vec![false; n];
    let mut order: Vec<usize> = Vec::with_capacity(cells.len());
    for &s in cells {
        if seen[s] {
            continue;
        }
        seen[s] = true;
        let from = order.len();
        order.push(s);
        let mut i = from;
        while i < order.len() {
            let c = order[i];
            for &e in &adj[c] {
                let m = other(p, e, c);
                if !seen[m] {
                    seen[m] = true;
                    up[m] = e;
                    order.push(m);
                }
            }
            i += 1;
        }
    }
    let mut acc = vec![0u64; n];
    for &e in edges {
        let (a, b) = p.edge_cells(e);
        if up[a] == e || up[b] == e {
            continue;
        }
        // splitmix64 of the border, never 0.
        let mut z = (e as u64 + 1).wrapping_mul(0x9e37_79b9_7f4a_7c15);
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        let r = (z ^ (z >> 31)) | 1;
        label[e] = r;
        acc[a] ^= r;
        acc[b] ^= r;
    }
    for &c in order.iter().rev() {
        let e = up[c];
        if e != usize::MAX {
            label[e] = acc[c];
            acc[other(p, e, c)] ^= acc[c];
        }
    }
    label
}

/// The matching search of logic.ts `oneExitAreas`.
/// Most neighbours a node of the matching graph has: 4 tiles and a link to an end node.
const STRIDE: usize = 6;

#[derive(Clone, Copy, Default)]
struct Link {
    to: u32,
    via: u32,
}

struct Matcher<'a> {
    /// Neighbours of node t at t * STRIDE .. t * STRIDE + deg[t], with the border each goes through.
    links: Vec<Link>,
    deg: Vec<u8>,
    /// The last area `grow` made, and how many of its nodes it looked out from.
    area: Vec<usize>,
    stop: usize,
    shaded: Vec<u8>,
    partner: Vec<isize>,
    undo: Vec<(usize, isize)>,
    tried: Vec<u32>,
    stamp: u32,
    skip: isize,
    skip2: isize,
    within: Option<(&'a [u32], u32)>,
    in_area: Vec<u32>,
    mark: u32,
    n: usize,
}

impl<'a> Matcher<'a> {
    fn pair(&mut self, a: usize, b: isize) {
        self.undo.push((a, self.partner[a]));
        self.partner[a] = b;
    }
    fn augment(&mut self, t: usize, within: Option<(&[u32], u32)>) -> bool {
        let (skip, skip2) = (self.skip, self.skip2);
        for i in t * STRIDE..t * STRIDE + self.deg[t] as usize {
            let l = self.links[i];
            let v = l.via as isize;
            if v == skip || v == skip2 {
                continue;
            }
            let m = l.to as usize;
            if let Some((w, mk)) = within {
                if w[m] != mk {
                    continue;
                }
            }
            if self.tried[m] == self.stamp {
                continue;
            }
            self.tried[m] = self.stamp;
            let pm = self.partner[m];
            if pm < 0 || self.augment(pm as usize, within) {
                self.pair(t, m as isize);
                self.pair(m, t as isize);
                return true;
            }
        }
        false
    }
    fn rollback(&mut self, to: usize) {
        while self.undo.len() > to {
            let (t, old) = self.undo.pop().unwrap();
            self.partner[t] = old;
        }
    }
    /// The area grown from x (into `self.area`), or false if there is none.
    #[allow(clippy::too_many_arguments)]
    fn grow(&mut self, x: usize, y: isize, e: isize, e2: isize, max: usize, partial: bool) -> bool {
        self.mark += 1;
        let mark = self.mark;
        self.in_area[x] = mark;
        let mut area = std::mem::take(&mut self.area);
        area.clear();
        area.push(x);
        let n = self.n;
        let mut real = if x < n { 1 } else { 0 };
        let mut i = 0;
        let mut ok = true;
        let sx = self.shaded[x];
        'grow: while i < area.len() {
            let t = area[i];
            if self.shaded[t] == sx {
                for j in t * STRIDE..t * STRIDE + self.deg[t] as usize {
                    let l = self.links[j];
                    let v = l.via as isize;
                    if v == e || v == e2 {
                        continue;
                    }
                    let m = l.to as usize;
                    if m as isize == y {
                        ok = false;
                        break 'grow;
                    }
                    if self.in_area[m] != mark {
                        self.in_area[m] = mark;
                        area.push(m);
                        if m < n {
                            real += 1;
                        }
                    }
                }
            } else if self.partner[t] >= 0 {
                let m = self.partner[t] as usize;
                if self.in_area[m] != mark {
                    self.in_area[m] = mark;
                    area.push(m);
                    if m < n {
                        real += 1;
                    }
                }
            } else if !partial {
                ok = false;
                break;
            }
            if real > max {
                ok = partial;
                break;
            }
            i += 1;
        }
        self.stop = (i + 1).min(area.len());
        self.area = area;
        ok
    }
}

/// The area `one_exit_areas` grows with one border fewer taken away (see its shortcut).
#[derive(Default)]
struct Same {
    made: bool,
    ok: bool,
    tried: bool,
    area: Vec<usize>,
    looked: Vec<u32>,
    stamp: u32,
}

impl Same {
    fn reset(&mut self, total: usize) {
        self.made = false;
        self.tried = false;
        if self.looked.len() < total {
            self.looked = vec![0; total];
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn one_exit_areas(
    p: &Puzzle,
    cells: &[usize],
    edges: &[usize],
    adj: &[Vec<usize>],
    limit: usize,
    visit: &mut dyn FnMut(Vec<usize>) -> Option<Contra>,
    two_ways: bool,
) -> Option<Contra> {
    let n = p.n();
    let total = n + 2;
    let mut shade = vec![0u8; total];
    for c in 0..n {
        shade[c] = ((c / p.w + c % p.w) % 2) as u8;
    }
    let mut links = vec![Link::default(); total * STRIDE];
    let mut deg = vec![0u8; total];
    let mut add = |a: usize, b: usize, e: usize, links: &mut Vec<Link>| {
        let k = a * STRIDE + deg[a] as usize;
        links[k] = Link { to: b as u32, via: e as u32 };
        deg[a] += 1;
    };
    for &c in cells {
        for &e in &adj[c] {
            add(c, other(p, e, c), e, &mut links);
        }
    }
    let mut borders: Vec<(usize, usize, usize)> = edges
        .iter()
        .map(|&e| {
            let (a, b) = p.edge_cells(e);
            (e, a, b)
        })
        .collect();
    let mut made = p.edge_count();
    let mut link = |a: usize, b: usize, links: &mut Vec<Link>, borders: &mut Vec<(usize, usize, usize)>| {
        add(a, b, made, links);
        add(b, a, made, links);
        borders.push((made, a, b));
        made += 1;
    };
    let mut in_play = vec![false; n];
    for &c in cells {
        in_play[c] = true;
    }
    let ends: Vec<usize> = p.endpoint_cells().into_iter().filter(|&c| in_play[c]).take(2).collect();
    if ends.len() == 1 || (ends.len() == 2 && shade[ends[0]] == shade[ends[1]]) {
        shade[n] = 1 - shade[ends[0]];
        for &c in &ends {
            link(c, n, &mut links, &mut borders);
        }
    } else if ends.len() == 2 {
        shade[n] = 1 - shade[ends[0]];
        shade[n + 1] = 1 - shade[ends[1]];
        link(ends[0], n, &mut links, &mut borders);
        link(ends[1], n + 1, &mut links, &mut borders);
        link(n, n + 1, &mut links, &mut borders);
    }
    let mut m = Matcher {
        links,
        deg,
        area: Vec::with_capacity(total),
        stop: 0,
        shaded: shade,
        partner: vec![-1; total],
        undo: Vec::new(),
        tried: vec![0; total],
        stamp: 0,
        skip: -1,
        skip2: -1,
        within: None,
        in_area: vec![0; total],
        mark: 0,
        n,
    };
    let _ = m.within;
    for c in 0..total {
        if m.shaded[c] == 0 || m.partner[c] >= 0 || m.deg[c] == 0 {
            continue;
        }
        m.stamp += 1;
        m.augment(c, None);
    }
    m.undo.clear();
    let mut in_reach = vec![0u32; total];
    let mut reach_mark = 0u32;
    let mut checked: FxSet<Vec<usize>> = FxSet::default();
    let mut try_area = |area: &[usize], visit: &mut dyn FnMut(Vec<usize>) -> Option<Contra>| -> Option<Contra> {
        let mut tiles: Vec<usize> = area.iter().copied().filter(|&t| t < n).collect();
        if tiles.len() < 2 {
            return None;
        }
        tiles.sort_unstable();
        if !checked.insert(tiles.clone()) {
            return None;
        }
        visit(tiles)
    };
    let mut more: Vec<(usize, usize, usize)> = Vec::new();
    let mut same = Same::default();
    for bi in 0..borders.len() {
        let (e, a, b) = borders[bi];
        m.skip = e as isize;
        if m.partner[a] == b as isize {
            m.pair(a, -1);
            m.pair(b, -1);
            m.stamp += 1;
            if !m.augment(a, None) {
                m.stamp += 1;
                m.augment(b, None);
            }
        }
        for (x, y) in [(a, b), (b, a)] {
            if !two_ways {
                if m.partner[x] < 0 {
                    continue;
                }
                if m.grow(x, y as isize, e as isize, -1, limit, false) {
                    if let Some(bad) = try_area(&m.area, visit) {
                        return Some(bad);
                    }
                }
                continue;
            }
            if !m.grow(x, -1, e as isize, -1, 2 * limit, true) {
                continue;
            }
            reach_mark += 1;
            for &t in &m.area {
                in_reach[t] = reach_mark;
            }
            more.clear();
            for &u in &m.area {
                if m.shaded[u] != m.shaded[x] {
                    continue;
                }
                for j in u * STRIDE..u * STRIDE + m.deg[u] as usize {
                    let (z, v) = (m.links[j].to as usize, m.links[j].via as usize);
                    if v != e && in_reach[z] == reach_mark {
                        more.push((u, z, v));
                    }
                }
            }
            let within = Some((&in_reach[..], reach_mark));
            let mend = |m: &mut Matcher, u: usize, z: usize| {
                if m.partner[u] == z as isize {
                    m.pair(u, -1);
                    m.pair(z, -1);
                    m.stamp += 1;
                    if !m.augment(u, within) {
                        m.stamp += 1;
                        m.augment(z, within);
                    }
                }
                if m.partner[x] < 0 {
                    m.stamp += 1;
                    m.augment(x, within);
                }
            };
            // A shortcut that changes nothing: when taking a border away leaves the matching as it
            // is (it wasn't a matched pair, and x stays matched), and the area grown without taking
            // it away never looked out from its tile, growing again gives the very same area. So
            // that area (`same`) is grown once and tried once.
            same.reset(total);
            for &(u, z, v) in &more {
                if m.partner[u] != z as isize && m.partner[x] >= 0 {
                    if !same.made {
                        same.made = true;
                        same.ok = m.grow(x, y as isize, e as isize, -1, limit, false);
                        same.stamp += 1;
                        for &t in &m.area[..m.stop] {
                            same.looked[t] = same.stamp;
                        }
                        same.area.clear();
                        same.area.extend_from_slice(&m.area);
                    }
                    if same.looked[u] != same.stamp {
                        if same.ok && !same.tried {
                            same.tried = true;
                            if let Some(bad) = try_area(&same.area, visit) {
                                return Some(bad);
                            }
                        }
                        continue;
                    }
                }
                let base = m.undo.len();
                m.skip2 = v as isize;
                mend(&mut m, u, z);
                let mut bad = None;
                if m.partner[x] >= 0 && m.grow(x, y as isize, e as isize, v as isize, limit, false) {
                    bad = try_area(&m.area, visit);
                }
                m.skip2 = -1;
                m.rollback(base);
                if bad.is_some() {
                    return bad;
                }
            }
        }
        m.rollback(0);
    }
    None
}

/// Whether `near` is given and none of `cells` is in it.
fn far(near: Option<&[bool]>, cells: &[usize]) -> bool {
    near.is_some_and(|on| !cells.iter().any(|&c| on[c]))
}

#[allow(clippy::too_many_arguments)]
fn area_rules(p: &Puzzle, st: &LogicState, need: &[i32], closed: &[bool], enabled: Rules, max_area: usize, sources: u8, focus: Option<usize>, near: Option<&[bool]>) -> Result<Vec<Ded>, Contra> {
    let n = p.n();
    let cells = p.open_cells();
    if cells.len() < 2 {
        return Ok(vec![]);
    }
    let mut edges = Vec::new();
    let mut adj: Vec<Vec<usize>> = vec![Vec::new(); n];
    for e in 0..p.edge_count() {
        if !p.usable(e) || st.xs.has(e) {
            continue;
        }
        if !st.segs.has(e) && closed[e] {
            continue;
        }
        edges.push(e);
        let (a, b) = p.edge_cells(e);
        adj[a].push(e);
        adj[b].push(e);
    }
    let reach = |start: usize, avoid: &[usize]| -> Vec<usize> {
        let mut seen = vec![false; n];
        seen[start] = true;
        let mut out = vec![start];
        let mut i = 0;
        while i < out.len() {
            let c = out[i];
            for &e in &adj[c] {
                if avoid.contains(&e) {
                    continue;
                }
                let m = other(p, e, c);
                if seen[m] {
                    continue;
                }
                seen[m] = true;
                out.push(m);
            }
            i += 1;
        }
        out
    };
    let all = reach(cells[0], &[]);
    if all.len() < cells.len() {
        let mut in_all = vec![false; n];
        for &c in &all {
            in_all[c] = true;
        }
        let rest: Vec<usize> = cells.iter().copied().filter(|&c| !in_all[c]).collect();
        let cut = if all.len() < rest.len() { all } else { rest };
        if far(near, &cut) {
            // The board is split away from the stroke: no areas to reason about.
            return Ok(vec![]);
        }
        return Err(Contra { cell: *cut.iter().min().unwrap(), cells: Some(cut), reason: Reason::CutOff });
    }
    let mut out: Vec<Ded> = Vec::new();
    let side_of = |cut: &[usize]| -> Option<Vec<usize>> {
        let side = reach(p.edge_cells(cut[0]).0, cut);
        let rest = cells.len() - side.len();
        if side.len() < 2 || rest < 2 {
            return None;
        }
        if side.len() <= rest {
            return Some(side);
        }
        let mut in_side = vec![false; n];
        for &c in &side {
            in_side[c] = true;
        }
        Some(cells.iter().copied().filter(|&c| !in_side[c]).collect())
    };
    let checker = enabled.has(Balance);
    if checker {
        let limit = max_area.min(cells.len() - 1).min((p.w * p.h - 1) / 2);
        let kinds = [(1u8, limit), (2u8, limit.min(TWO_EXIT_AREA))];
        let mut with_closed = Vec::new();
        let mut adj_closed: Vec<Vec<usize>> = vec![Vec::new(); n];
        for e in 0..p.edge_count() {
            if !p.usable(e) || st.xs.has(e) {
                continue;
            }
            with_closed.push(e);
            let (a, b) = p.edge_cells(e);
            adj_closed[a].push(e);
            adj_closed[b].push(e);
        }
        let two = with_closed.len() > edges.len();
        let counts = |d: &Ded| match focus {
            None => true,
            Some(f) => d.segs.iter().any(|&e| {
                let (a, b) = p.edge_cells(e);
                !st.segs.has(e) && (a == f || b == f)
            }),
        };
        let mut best = usize::MAX;
        for (k, &(kind, most)) in kinds.iter().enumerate() {
            let cost = 1usize << k;
            let cap = most.min(if best == usize::MAX { usize::MAX } else { best / cost });
            if sources & kind == 0 || cap < 2 {
                continue;
            }
            let before = out.len();
            for g in 0..(if two { 2 } else { 1 }) {
                let (es, ad) = if g == 0 { (&edges, &adj) } else { (&with_closed, &adj_closed) };
                let mut visit = |area: Vec<usize>| balance(p, st, need, &cells, &adj, max_area, area, &mut out).filter(|c| !far(near, c.cells.as_deref().unwrap_or(&[])));
                if let Some(bad) = one_exit_areas(p, &cells, es, ad, cap, &mut visit, k == 1) {
                    return Err(bad);
                }
            }
            for d in &out[before..] {
                if counts(d) {
                    best = best.min(d.cells.as_ref().unwrap().len() * cost);
                }
            }
        }
    }
    let mut br = Bridges::new(p, &adj);
    br.find(&cells, u32::MAX);
    let bridges0 = br.out.clone();
    let mut is_bridge = vec![false; p.edge_count()];
    for &g in &bridges0 {
        is_bridge[g] = true;
    }
    let mut cuts: Vec<Vec<usize>> = bridges0.iter().map(|&g| vec![g]).collect();
    let mut seen: FxSet<(usize, usize)> = FxSet::default();
    // Taking f away only makes new bridges of the borders g with {f, g} a cut, and those have
    // f's cycle label: with no other border sharing it, the search below would add nothing.
    let label = cycle_labels(p, &cells, &adj, &edges);
    let mut shared: FxMap<u64, u32> = FxMap::default();
    for &e in &edges {
        if label[e] != 0 {
            *shared.entry(label[e]).or_default() += 1;
        }
    }
    for &f in &edges {
        if cuts.len() > MAX_CUTS {
            break;
        }
        if st.segs.has(f) || is_bridge[f] {
            continue;
        }
        if shared.get(&label[f]).is_none_or(|&k| k < 2) {
            continue;
        }
        br.find(&cells, f as u32);
        for &g in &br.out {
            if is_bridge[g] {
                continue;
            }
            let key = if f < g { (f, g) } else { (g, f) };
            if !seen.insert(key) {
                continue;
            }
            cuts.push(vec![f, g]);
        }
    }
    // Pairs of drawn borders (the search above starts from undrawn ones): Bottlenecks only
    // asks whether such an area holds a path end. Needs both ends placed, or the free one
    // could be inside.
    let drawn_pairs = enabled.has(Bottlenecks) && p.endpoints.len() >= 2;
    if drawn_pairs {
        for &f in &edges {
            if cuts.len() > MAX_CUTS {
                break;
            }
            if !st.segs.has(f) || is_bridge[f] {
                continue;
            }
            if shared.get(&label[f]).is_none_or(|&k| k < 2) {
                continue;
            }
            br.find(&cells, f as u32);
            for &g in &br.out {
                if is_bridge[g] || !st.segs.has(g) {
                    continue;
                }
                let key = if f < g { (f, g) } else { (g, f) };
                if !seen.insert(key) {
                    continue;
                }
                cuts.push(vec![f, g]);
            }
        }
    }
    for cut in &cuts {
        let open: Vec<usize> = cut.iter().copied().filter(|&e| !st.segs.has(e)).collect();
        // Both borders drawn is only wrong when the area holds one path end (crossed once).
        if open.is_empty() && !(cut.len() == 2 && drawn_pairs) {
            continue;
        }
        let Some(side) = side_of(cut) else { continue };
        let odd = side.iter().map(|&c| need[c]).sum::<i32>() % 2 == 1;
        if enabled.has(Bottlenecks) {
            let cell = *side.iter().min().unwrap();
            if (open.is_empty() && odd || cut.len() == 1 && !odd) && far(near, &side) {
                continue;
            }
            if open.is_empty() {
                if odd {
                    return Err(Contra { cell, cells: Some(side), reason: Reason::TwoBorders });
                }
                continue;
            }
            if cut.len() == 1 && !odd {
                return Err(Contra { cell, cells: Some(side), reason: Reason::OneBorder });
            }
            let mk = |segs: Vec<usize>, xs: Vec<usize>| {
                let mut d = Ded::new(Bottlenecks, cell, segs, xs);
                d.cells = Some(side.clone());
                d
            };
            if cut.len() == 1 || !odd {
                out.push(mk(open, vec![]));
            } else if open.len() == 1 {
                out.push(mk(vec![], open));
            }
        }
    }
    Ok(out)
}

#[allow(clippy::too_many_arguments)]
fn balance(p: &Puzzle, st: &LogicState, need: &[i32], cells: &[usize], adj: &[Vec<usize>], max_area: usize, area: Vec<usize>, out: &mut Vec<Ded>) -> Option<Contra> {
    if area.len() < 2 || area.len() >= cells.len() || area.len() > max_area || 2 * area.len() >= p.w * p.h {
        return None;
    }
    let diff: i64 = area.iter().map(|&c| if shaded(p, c) { 1 } else { -1 }).sum();
    if diff != 0 {
        return None;
    }
    let mut in_area = vec![false; p.n()];
    for &c in &area {
        in_area[c] = true;
    }
    let (mut end_s, mut end_w, mut need_sum) = (0i64, 0i64, 0i64);
    for &c in &area {
        need_sum += need[c] as i64;
        if need[c] == 1 {
            if shaded(p, c) {
                end_s += 1
            } else {
                end_w += 1
            }
        }
    }
    let (mut s_drawn, mut w_drawn) = (0i64, 0i64);
    let mut s_open = Vec::new();
    let mut w_open = Vec::new();
    let mut exit_tiles = 0;
    for &t in &area {
        let mut exits = false;
        for &e in &adj[t] {
            if in_area[other(p, e, t)] {
                continue;
            }
            exits = true;
            if st.segs.has(e) {
                if shaded(p, t) {
                    s_drawn += 1
                } else {
                    w_drawn += 1
                }
            } else if shaded(p, t) {
                s_open.push(e)
            } else {
                w_open.push(e)
            }
        }
        if exits {
            exit_tiles += 1;
        }
    }
    let target = end_w - end_s;
    let min_cross = if need_sum % 2 != 0 { 1 } else { 2 };
    let s_min_bal = s_drawn.max(w_drawn + target);
    let s_min = s_min_bal.max(ceil_div2(min_cross + target));
    let s_max = (s_drawn + s_open.len() as i64).min(w_drawn + w_open.len() as i64 + target);
    if s_open.is_empty() && w_open.is_empty() {
        return None;
    }
    let cell = *area.iter().min().unwrap();
    if s_min > s_max {
        return Some(Contra { cell, cells: Some(area), reason: Reason::Balance });
    }
    let w_min = s_min - target;
    let w_max = s_max - target;
    let mut lines = Vec::new();
    let mut xs = Vec::new();
    let mut doing = false;
    if !s_open.is_empty() && s_min == s_drawn + s_open.len() as i64 {
        lines.extend(&s_open);
        doing = true;
    } else if !s_open.is_empty() && s_max == s_drawn {
        xs.extend(&s_open);
        doing = true;
    }
    if !w_open.is_empty() && w_min == w_drawn + w_open.len() as i64 {
        lines.extend(&w_open);
        doing = true;
    } else if !w_open.is_empty() && w_max == w_drawn {
        xs.extend(&w_open);
        doing = true;
    }
    if !doing {
        return None;
    }
    let mut d = Ded::new(Balance, cell, lines, xs);
    d.cells = Some(area);
    d.exit_tiles = Some(exit_tiles);
    out.push(d);
    None
}

/// Math.ceil(x / 2) for integers.
fn ceil_div2(x: i64) -> i64 {
    if x >= 0 {
        (x + 1) / 2
    } else {
        -((-x) / 2)
    }
}

// ---- Area cache (areaRules is a pure function of the board, the marks and the options) ----

#[derive(Hash, PartialEq, Eq)]
struct AreaKey {
    board: Vec<u32>,
    enabled: u16,
    sources: u8,
    max_area: usize,
    focus: Option<usize>,
    segs: Vec<u32>,
    xs: Vec<u32>,
}

type AreaVal = Result<Vec<Ded>, Contra>;

thread_local! {
    static AREA_CACHE: std::cell::RefCell<FxMap<AreaKey, AreaVal>> = std::cell::RefCell::new(FxMap::default());
}
const AREA_CACHE_SIZE: usize = 4000;

#[allow(clippy::too_many_arguments)]
fn area_rules_cached(p: &Puzzle, st: &LogicState, need: &[i32], closed: &[bool], enabled: Rules, max_area: usize, sources: u8, focus: Option<usize>, near: Option<&[bool]>) -> AreaVal {
    if near.is_some() {
        return area_rules(p, st, need, closed, enabled, max_area, sources, focus, near);
    }
    let mut board = vec![p.w as u32, p.h as u32, u32::MAX];
    board.extend(p.blocked.sorted().iter().map(|&x| x as u32));
    board.push(u32::MAX);
    board.extend(p.walls.sorted().iter().map(|&x| x as u32));
    board.push(u32::MAX);
    board.extend(p.endpoints.iter().map(|&x| x as u32));
    let area_bits = enabled.0 & (Rules::of(&[Bottlenecks, Balance]).0);
    let key = AreaKey {
        board,
        enabled: area_bits,
        sources,
        max_area,
        focus,
        segs: st.segs.sorted().iter().map(|&x| x as u32).collect(),
        xs: st.xs.sorted().iter().map(|&x| x as u32).collect(),
    };
    if let Some(hit) = AREA_CACHE.with(|c| c.borrow().get(&key).cloned()) {
        return hit;
    }
    let found = area_rules(p, st, need, closed, enabled, max_area, sources, focus, None);
    AREA_CACHE.with(|c| {
        let mut c = c.borrow_mut();
        if c.len() >= AREA_CACHE_SIZE {
            c.clear();
        }
        c.insert(key, found.clone());
    });
    found
}

pub fn analyse(p: &Puzzle, st: &LogicState, enabled: Rules, opts: &Opts) -> Analysis {
    let need = needs(p);
    let open = p.open_cells();
    let closed = closed_borders(p, st, &need);
    let mut ds: Vec<Ded> = Vec::new();
    let pieces = if enabled.has(LoopDodge) { Some(drawn_pieces(p, st)) } else { None };
    let mut all_done = true;
    for &c in &open {
        let mut a = [0usize; 4];
        let mut al = 0;
        let mut drawn = 0;
        for e in p.cell_edges(c).iter() {
            if p.usable(e) && !st.xs.has(e) && (st.segs.has(e) || !closed[e]) {
                a[al] = e;
                al += 1;
                if st.segs.has(e) {
                    drawn += 1;
                }
            }
        }
        let a = &a[..al];
        if (drawn > need[c] || (al as i32) < need[c]) && far(opts.near.as_deref(), &[c]) {
            all_done = false;
            continue;
        }
        if drawn > need[c] {
            return Analysis::Contra(Contra { cell: c, cells: None, reason: Reason::TooMany });
        }
        if (al as i32) < need[c] {
            return Analysis::Contra(Contra { cell: c, cells: None, reason: Reason::TooFew });
        }
        if drawn < need[c] {
            all_done = false;
        }
        if drawn < need[c] && al as i32 == need[c] {
            let free: Vec<usize> = a.iter().copied().filter(|&e| !st.segs.has(e)).collect();
            let rule = if drawn > 0 || need[c] == 1 {
                Continue
            } else if p.is_horizontal(free[0]) == p.is_horizontal(free[1]) {
                Passages
            } else {
                Corners
            };
            if enabled.has(rule) {
                ds.push(Ded::new(rule, c, free, vec![]));
            }
        }
        if let Some(pc) = &pieces {
            if drawn == 0 && need[c] == 2 && al == 3 {
                if let Some(d) = loop_dodge(p, c, a, pc) {
                    ds.push(d);
                }
            }
        }
    }
    if all_done {
        let check = check_solution(p, &st.segs);
        if check.solved {
            return Analysis::Solved;
        }
        let mut cells = OSet::new();
        for e in check.loop_edges.iter() {
            let (a, b) = p.edge_cells(e);
            cells.insert(a);
            cells.insert(b);
        }
        let cells: Vec<usize> = cells.items().to_vec();
        if far(opts.near.as_deref(), &cells) {
            return Analysis::Open(vec![]);
        }
        return Analysis::Contra(Contra { cell: cells.first().copied().unwrap_or(open[0]), cells: if cells.is_empty() { None } else { Some(cells) }, reason: Reason::CutOffLoop });
    }
    if enabled.has(NoLoops) {
        for (e, size) in early_loop_edges(p, st, &need) {
            if size <= OBVIOUS_LOOP {
                continue;
            }
            let mut d = Ded::new(NoLoops, p.edge_cells(e).0, vec![], vec![e]);
            d.size = Some(size);
            ds.push(d);
        }
    }
    if enabled.has(NoFinish) {
        ds.extend(early_finish_edges(p, st, &need, &closed, open.len()));
    }
    if enabled.has(NoSeal) {
        ds.extend(sealing_edges(p, st, &need, &closed));
    }
    if enabled.has(Bottlenecks) || enabled.has(Balance) {
        match area_rules_cached(p, st, &need, &closed, enabled, opts.balance_max_area, opts.sources, opts.focus, opts.near.as_deref()) {
            Err(c) => return Analysis::Contra(c),
            Ok(found) => ds.extend(found),
        }
    }
    if opts.lines_only || p.is_one_shot() {
        let mut i = ds.len();
        while i > 0 {
            i -= 1;
            if ds[i].rule != Balance {
                continue;
            }
            if ds[i].segs.iter().any(|&e| !st.segs.has(e)) {
                ds[i].xs.clear();
            } else {
                ds.remove(i);
            }
        }
    }
    if ds.is_empty() {
        if let Some(c) = board_parity(p) {
            return Analysis::Contra(c);
        }
    }
    if enabled.has(Trial) && p.is_one_shot() && open.len() <= TRIAL_MAX_TILES {
        if let Some(f) = opts.focus {
            let at_focus = |d: &Ded| {
                d.segs.iter().any(|&e| {
                    let (a, b) = p.edge_cells(e);
                    !st.segs.has(e) && (a == f || b == f)
                })
            };
            if !ds.iter().any(at_focus) {
                if let Some(d) = trial_unless_broken(p, st, &closed, f) {
                    ds.push(d);
                }
            }
        }
    }
    Analysis::Open(ds)
}

// ---- One-step trial ----

struct Break {
    cells: Vec<usize>,
}

fn joined_tiles(p: &Puzzle, segs: &OSet, tip: usize) -> OSet {
    let mut joined = OSet::with_capacity(p.n());
    joined.insert(tip);
    loop {
        let mut grew = false;
        for e in segs.iter() {
            let (x, y) = p.edge_cells(e);
            if joined.has(x) == joined.has(y) {
                continue;
            }
            joined.insert(x);
            joined.insert(y);
            grew = true;
        }
        if !grew {
            return joined;
        }
    }
}

fn branch_tile(p: &Puzzle, segs: &OSet, tip: usize) -> Option<usize> {
    let need = needs(p);
    let mut degree = vec![0i32; p.n()];
    for e in segs.iter() {
        let (a, b) = p.edge_cells(e);
        degree[a] += 1;
        degree[b] += 1;
    }
    joined_tiles(p, segs, tip).iter().find(|&c| degree[c] > need[c])
}

fn early_loop(p: &Puzzle, st: &LogicState) -> Option<Vec<usize>> {
    let n = p.n();
    let mut parent: Vec<usize> = (0..n).collect();
    fn find(parent: &mut [usize], mut x: usize) -> usize {
        while parent[x] != x {
            parent[x] = parent[parent[x]];
            x = parent[x];
        }
        x
    }
    for e in st.segs.iter() {
        let (a, b) = p.edge_cells(e);
        let ra = find(&mut parent, a);
        let rb = find(&mut parent, b);
        if ra != rb {
            parent[ra] = rb;
            continue;
        }
        return Some((0..n).filter(|&c| !p.blocked.has(c) && find(&mut parent, c) == ra).collect());
    }
    None
}

fn early_finish(p: &Puzzle, st: &LogicState) -> Option<Vec<usize>> {
    let ends = p.endpoint_cells();
    if ends.len() < 2 {
        return None;
    }
    let (s, t) = (ends[0], ends[1]);
    let mut on = OSet::with_capacity(p.n());
    on.insert(s);
    loop {
        let mut grew = false;
        for e in st.segs.iter() {
            let (a, b) = p.edge_cells(e);
            if on.has(a) == on.has(b) {
                continue;
            }
            on.insert(a);
            on.insert(b);
            grew = true;
        }
        if !grew {
            break;
        }
    }
    if on.has(t) && on.len() < p.n() - p.blocked.len() {
        Some(on.items().to_vec())
    } else {
        None
    }
}

fn sealed_area(p: &Puzzle, st: &LogicState) -> Option<Vec<usize>> {
    let ends = p.endpoint_cells();
    if ends.len() < 2 {
        return None;
    }
    let need = needs(p);
    let cells = p.open_cells();
    let n = p.n();
    let mut degree = vec![0i32; n];
    for e in st.segs.iter() {
        let (a, b) = p.edge_cells(e);
        degree[a] += 1;
        degree[b] += 1;
    }
    let mut ways: Vec<Vec<usize>> = vec![Vec::new(); n];
    for e in 0..p.edge_count() {
        if !p.usable(e) || st.xs.has(e) {
            continue;
        }
        let (a, b) = p.edge_cells(e);
        if !st.segs.has(e) && (degree[a] >= need[a] || degree[b] >= need[b]) {
            continue;
        }
        ways[a].push(e);
        ways[b].push(e);
    }
    let spread = |from: usize, within: &dyn Fn(usize) -> bool| -> Vec<usize> {
        let mut seen = vec![false; n];
        seen[from] = true;
        let mut queue = vec![from];
        let mut i = 0;
        while i < queue.len() {
            let c = queue[i];
            for &e in &ways[c] {
                let m = other(p, e, c);
                if seen[m] || !within(m) {
                    continue;
                }
                seen[m] = true;
                queue.push(m);
            }
            i += 1;
        }
        queue
    };
    let all = spread(cells[0], &|_| true);
    if all.len() < cells.len() {
        let mut in_all = vec![false; n];
        for &c in &all {
            in_all[c] = true;
        }
        let rest: Vec<usize> = cells.iter().copied().filter(|&c| !in_all[c]).collect();
        return Some(if all.len() < rest.len() { all } else { rest });
    }
    let is_end = |c: usize| ends.contains(&c);
    let mut order = vec![-1i64; n];
    let mut low = vec![0i64; n];
    let mut ends_under = vec![0i64; n];
    let mut under: Vec<Vec<usize>> = vec![Vec::new(); n];
    struct Fr {
        c: usize,
        via: Option<usize>,
        i: usize,
    }
    let mut stack = vec![Fr { c: cells[0], via: None, i: 0 }];
    let mut time = 0i64;
    order[cells[0]] = time;
    low[cells[0]] = time;
    time += 1;
    ends_under[cells[0]] = is_end(cells[0]) as i64;
    while let Some(top) = stack.last_mut() {
        let tc = top.c;
        if top.i < ways[tc].len() {
            let e = ways[tc][top.i];
            top.i += 1;
            if Some(e) == top.via {
                continue;
            }
            let m = other(p, e, tc);
            if order[m] >= 0 {
                low[tc] = low[tc].min(order[m]);
                continue;
            }
            order[m] = time;
            low[m] = time;
            time += 1;
            ends_under[m] = is_end(m) as i64;
            stack.push(Fr { c: m, via: Some(e), i: 0 });
            continue;
        }
        stack.pop();
        let Some(up) = stack.last() else { break };
        let uc = up.c;
        low[uc] = low[uc].min(low[tc]);
        ends_under[uc] += ends_under[tc];
        under[uc].push(tc);
        if low[tc] > order[uc] && ends_under[tc] != 1 {
            let mut side = Vec::new();
            let mut todo = vec![tc];
            while let Some(c) = todo.pop() {
                side.push(c);
                todo.extend(&under[c]);
            }
            if ends_under[tc] == 0 {
                return Some(side);
            }
            let mut in_side = vec![false; n];
            for &c in &side {
                in_side[c] = true;
            }
            return Some(cells.iter().copied().filter(|&c| !in_side[c]).collect());
        }
    }
    let mut done = vec![false; n];
    for &c in &cells {
        if degree[c] != 0 || done[c] {
            continue;
        }
        let area = spread(c, &|m| degree[m] == 0);
        for &m in &area {
            done[m] = true;
        }
        if area.len() == cells.len() {
            continue;
        }
        let mut in_area = vec![false; n];
        for &m in &area {
            in_area[m] = true;
        }
        let ends_in = area.iter().filter(|&&m| is_end(m)).count();
        let wanted = if ends_in == 1 { 1 } else { 2 };
        let mut into: Vec<(usize, i32)> = Vec::new();
        for &m in &area {
            for &e in &ways[m] {
                let t = other(p, e, m);
                if in_area[t] {
                    continue;
                }
                match into.iter_mut().find(|x| x.0 == t) {
                    Some(x) => x.1 += 1,
                    None => into.push((t, 1)),
                }
            }
        }
        let out: i32 = into.iter().map(|&(t, k)| k.min(need[t] - degree[t])).sum();
        if out < wanted {
            return Some(area);
        }
    }
    None
}

fn clashing_border(st: &LogicState, ds: &[Ded]) -> Option<usize> {
    let in_xs = |e: usize| st.xs.has(e) || ds.iter().any(|d| d.xs.contains(&e));
    ds.iter().flat_map(|d| d.segs.iter().copied()).find(|&e| in_xs(e))
}

// Applying every mark of a round at once reaches the same end when nothing breaks, in fewer
// rounds; when something does, one mark at a time finds the break hints point at.
//
// With `near_only` (and a tip), breaks away from the tiles joined to the tip are passed over.
fn quick_run(p: &Puzzle, start: &LogicState, max_rounds: usize, tip: Option<usize>, near_only: bool) -> (LogicState, Option<Break>) {
    if near_only {
        return quick_run_marks(p, start, max_rounds, tip, false, true);
    }
    let bulk = quick_run_marks(p, start, max_rounds, tip, true, false);
    if bulk.1.is_none() {
        return bulk;
    }
    quick_run_marks(p, start, max_rounds, tip, false, false)
}

fn quick_run_marks(p: &Puzzle, start: &LogicState, max_rounds: usize, tip: Option<usize>, all_at_once: bool, near_only: bool) -> (LogicState, Option<Break>) {
    let mut st = start.clone();
    let trial_set = Rules::of(&TRIAL_RULES);
    let def = Opts::default();
    for i in 0..max_rounds {
        if let Some(t) = tip {
            if let Some(fork) = branch_tile(p, &st.segs, t) {
                return (st, Some(Break { cells: vec![fork] }));
            }
        }
        let on = tip.map(|t| joined_tiles(p, &st.segs, t));
        let near: Option<Vec<bool>> = on.as_ref().filter(|_| near_only).map(|on| (0..p.n()).map(|c| on.has(c)).collect());
        let counts = |cells: &Vec<usize>| !far(near.as_deref(), cells);
        if let Some(cells) = early_loop(p, &st).filter(counts) {
            return (st, Some(Break { cells }));
        }
        if let Some(cells) = early_finish(p, &st).filter(counts) {
            return (st, Some(Break { cells }));
        }
        if let Some(cells) = sealed_area(p, &st).filter(counts) {
            return (st, Some(Break { cells }));
        }
        let near_opts;
        let opts = if near.is_some() {
            near_opts = Opts { near: near.clone(), ..Opts::default() };
            &near_opts
        } else {
            &def
        };
        let mut an = analyse(p, &st, trial_set, opts);
        let beside = |e: usize| match &on {
            Some(on) => {
                let (a, b) = p.edge_cells(e);
                on.has(a) || on.has(b)
            }
            None => false,
        };
        let fresh = |d: &Ded, st: &LogicState| -> Vec<usize> { d.segs.iter().copied().filter(|&e| !st.segs.has(e)).chain(d.xs.iter().copied().filter(|&e| !st.xs.has(e))).collect() };
        if on.is_some() {
            if let Analysis::Open(ds) = &mut an {
                let at_path: Vec<Ded> = ds.iter().filter(|d| fresh(d, &st).into_iter().any(beside)).cloned().collect();
                if !at_path.is_empty() {
                    *ds = at_path;
                }
            }
        }
        let mut step = step_from(p, &st, &an);
        // Deductions that clash away from the stroke are dropped (near only).
        while near.is_some() && step.contra.as_ref().is_some_and(|c| c.reason == Reason::Disagree) {
            let Analysis::Open(ds) = &mut an else { break };
            let Some(e) = clashing_border(&st, ds) else { break };
            let (a, b) = p.edge_cells(e);
            if !far(near.as_deref(), &[a, b]) {
                break;
            }
            ds.retain(|d| !d.segs.contains(&e) && !d.xs.contains(&e));
            step = step_from(p, &st, &an);
        }
        if let Some(c) = step.contra {
            let clash = match &an {
                Analysis::Open(ds) if c.reason == Reason::Disagree => clashing_border(&st, ds),
                _ => None,
            };
            if let Some(e) = clash {
                let (a, b) = p.edge_cells(e);
                return (st, Some(Break { cells: vec![a, b] }));
            }
            let _ = i;
            let cells = c.cells.unwrap_or_else(|| vec![c.cell]);
            return (st, Some(Break { cells }));
        }
        let Analysis::Open(ds) = &an else { break };
        if step.solved || (step.segs.is_empty() && step.xs.is_empty()) {
            break;
        }
        if all_at_once {
            for &e in &step.segs {
                st.segs.insert(e);
            }
            for &e in &step.xs {
                st.xs.insert(e);
            }
            continue;
        }
        let cands: Vec<&Ded> = ds.iter().filter(|x| !fresh(x, &st).is_empty()).collect();
        let d = cands[simplest(&cands, &HINT_ORDER).unwrap()];
        let lines: Vec<usize> = d.segs.iter().copied().filter(|&e| !st.segs.has(e)).collect();
        let xs: Vec<usize> = d.xs.iter().copied().filter(|&e| !st.xs.has(e)).collect();
        let mark = lines.iter().copied().find(|&e| beside(e)).or(lines.first().copied()).or(xs.iter().copied().find(|&e| beside(e))).or(xs.first().copied()).unwrap();
        if lines.contains(&mark) {
            st.segs.insert(mark);
        } else {
            st.xs.insert(mark);
        }
    }
    (st, None)
}

fn breaks(p: &Puzzle, st: &LogicState) -> Option<Break> {
    quick_run(p, st, 2 * p.edge_count() + 1, None, false).1
}

fn stroke_breaks(p: &Puzzle, start: &LogicState, head: usize) -> Option<Break> {
    // A break away from the stroke stops a run before it may reach one at the stroke, so
    // when one did, look again passing over those.
    let (broke, far_break) = stroke_runs(p, start, head, false);
    if broke.is_none() && far_break {
        return stroke_runs(p, start, head, true).0;
    }
    broke
}

/// The break `stroke_breaks` looks for, and whether a run broke away from the stroke.
fn stroke_runs(p: &Puzzle, start: &LogicState, head: usize, near_only: bool) -> (Option<Break>, bool) {
    let mut st = start.clone();
    let mut far_break = false;
    loop {
        let (run_state, run_broke) = quick_run(p, &st, 2 * p.edge_count() + 1, Some(head), near_only);
        let mut joined = vec![false; p.n()];
        joined[head] = true;
        let mut kept = st.segs.clone();
        for e in kept.iter() {
            let (a, b) = p.edge_cells(e);
            joined[a] = true;
            joined[b] = true;
        }
        loop {
            let mut grew = false;
            for e in run_state.segs.iter() {
                if kept.has(e) {
                    continue;
                }
                let (x, y) = p.edge_cells(e);
                if !joined[x] && !joined[y] {
                    continue;
                }
                kept.insert(e);
                joined[x] = true;
                joined[y] = true;
                grew = true;
            }
            if !grew {
                break;
            }
        }
        let kept_len = kept.len();
        let next = LogicState { segs: kept, xs: start.xs.clone() };
        let broke_any = run_broke.is_some();
        let at_path = run_broke.filter(|b| b.cells.iter().any(|&c| joined[c]));
        far_break |= broke_any && at_path.is_none();
        let broke = at_path.or_else(|| quick_run(p, &next, 1, Some(head), near_only).1);
        if broke.is_some() {
            return (broke, far_break);
        }
        if kept_len == st.segs.len() {
            return (None, far_break);
        }
        st = next;
    }
}

type TrialKey = (Vec<usize>, Vec<usize>, Vec<bool>, Option<usize>);

thread_local! {
    /// Trial's answers (None too when the lines already break) within one
    /// `find_stroke_hint` (one board), which asks the same question in its first pass
    /// over all rules and again in its Trial stage.
    static TRIAL_MEMO: std::cell::RefCell<Option<FxMap<TrialKey, Option<Ded>>>> = const { std::cell::RefCell::new(None) };
}

/// Keeps Trial's answers while it lives (they hold for one board only).
struct TrialMemo(Option<FxMap<TrialKey, Option<Ded>>>);

impl TrialMemo {
    fn start() -> Self {
        TrialMemo(TRIAL_MEMO.with(|m| m.replace(Some(FxMap::default()))))
    }
}

impl Drop for TrialMemo {
    fn drop(&mut self) {
        TRIAL_MEMO.with(|m| *m.borrow_mut() = self.0.take());
    }
}

/// Trial at `focus`, or None when the lines already break without it.
fn trial_unless_broken(p: &Puzzle, st: &LogicState, closed: &[bool], focus: usize) -> Option<Ded> {
    let work = || if breaks(p, st).is_some() { None } else { trial_deduction(p, st, closed, Some(focus)) };
    if TRIAL_MEMO.with(|m| m.borrow().is_none()) {
        return work();
    }
    let key = (st.segs.sorted(), st.xs.sorted(), closed.to_vec(), Some(focus));
    if let Some(d) = TRIAL_MEMO.with(|m| m.borrow().as_ref().unwrap().get(&key).cloned()) {
        return d;
    }
    let d = work();
    TRIAL_MEMO.with(|m| m.borrow_mut().as_mut().unwrap().insert(key, d.clone()));
    d
}

fn trial_deduction(p: &Puzzle, st: &LogicState, closed: &[bool], focus: Option<usize>) -> Option<Ded> {
    let mut borders = open_borders(p, st, closed);
    if let Some(f) = focus {
        borders.retain(|&e| {
            let (a, b) = p.edge_cells(e);
            a == f || b == f
        });
    }
    let order: Vec<(usize, bool)> = match focus {
        None => borders.iter().flat_map(|&e| [(e, true), (e, false)]).collect(),
        Some(_) => borders.iter().map(|&e| (e, true)).chain(borders.iter().map(|&e| (e, false))).collect(),
    };
    let test = |s: &LogicState, e: usize, line: bool| -> Option<Break> {
        match focus {
            None => breaks(p, s),
            Some(f) => {
                let tip = if line { other(p, e, f) } else { f };
                stroke_breaks(p, s, tip)
            }
        }
    };
    for (e, line) in order {
        let a = p.edge_cells(e).0;
        let mut s = st.clone();
        if line {
            s.segs.insert(e);
        } else {
            s.xs.insert(e);
        }
        if let Some(b) = test(&s, e, line) {
            let mut d = if line { Ded::new(Trial, a, vec![], vec![e]) } else { Ded::new(Trial, a, vec![e], vec![]) };
            d.cells = Some(b.cells);
            return Some(d);
        }
    }
    None
}

// ---- Steps and runs ----

pub struct Step {
    pub segs: Vec<usize>,
    pub xs: Vec<usize>,
    pub contra: Option<Contra>,
    pub solved: bool,
}

fn step_from(p: &Puzzle, st: &LogicState, an: &Analysis) -> Step {
    let mut r = Step { segs: vec![], xs: vec![], contra: None, solved: false };
    let ds = match an {
        Analysis::Contra(c) => {
            r.contra = Some(c.clone());
            return r;
        }
        Analysis::Solved => {
            r.solved = true;
            return r;
        }
        Analysis::Open(ds) => ds,
    };
    let mut add_seg = OSet::new();
    let mut add_x = OSet::new();
    for d in ds {
        for &e in &d.segs {
            add_seg.insert(e);
        }
        for &e in &d.xs {
            add_x.insert(e);
        }
    }
    for e in add_seg.iter() {
        if add_x.has(e) || st.xs.has(e) {
            r.contra = Some(Contra { cell: p.edge_cells(e).0, cells: None, reason: Reason::Disagree });
            return r;
        }
        if st.segs.has(e) {
            continue;
        }
        r.segs.push(e);
    }
    for e in add_x.iter() {
        if st.xs.has(e) || st.segs.has(e) {
            continue;
        }
        r.xs.push(e);
    }
    r
}

pub fn deductions(p: &Puzzle, st: &LogicState, rules: Rules, opts: &Opts) -> Vec<Ded> {
    match analyse(p, st, rules, opts) {
        Analysis::Open(ds) => ds,
        _ => vec![],
    }
}

pub fn logic_step(p: &Puzzle, st: &LogicState, rules: Rules, opts: &Opts) -> Step {
    step_from(p, st, &analyse(p, st, rules, opts))
}

pub fn fast_step(p: &Puzzle, st: &LogicState, rules: &[Rule], opts: &Opts) -> Step {
    let chosen = Rules::of(rules);
    let tiers: [&[Rule]; 4] = [&[Continue, Corners, Passages, NoLoops, NoFinish, LoopDodge], &[NoSeal], &[Bottlenecks, Balance], &[Trial]];
    let mut last = Step { segs: vec![], xs: vec![], contra: None, solved: false };
    for tier in tiers {
        let use_: Vec<Rule> = tier.iter().copied().filter(|&r| chosen.has(r)).collect();
        if use_.is_empty() {
            continue;
        }
        last = logic_step(p, st, Rules::of(&use_), opts);
        if last.contra.is_some() || last.solved || !last.segs.is_empty() || !last.xs.is_empty() {
            return last;
        }
    }
    last
}

pub fn apply(st: &LogicState, segs: &[usize], xs: &[usize]) -> LogicState {
    let mut s = st.clone();
    for &e in segs {
        s.segs.insert(e);
    }
    for &e in xs {
        s.xs.insert(e);
    }
    s
}

pub struct LogicRun {
    pub state: LogicState,
    pub solved: bool,
    pub contra: Option<Contra>,
}

pub fn run_logic(p: &Puzzle, rules: &[Rule], start: &LogicState, opts: &Opts) -> LogicRun {
    let mut st = start.clone();
    let limit = p.edge_count() + 1;
    for _ in 0..limit {
        let step = fast_step(p, &st, rules, opts);
        if step.contra.is_some() {
            return LogicRun { state: st, solved: false, contra: step.contra };
        }
        if step.solved {
            return LogicRun { state: st, solved: true, contra: None };
        }
        if step.segs.is_empty() && step.xs.is_empty() {
            return LogicRun { state: st, solved: false, contra: None };
        }
        st = apply(&st, &step.segs, &step.xs);
    }
    LogicRun { state: st, solved: false, contra: None }
}

/// Index (into `ds`) of the deduction a hint would show.
pub fn simplest(ds: &[&Ded], order: &[Rule]) -> Option<usize> {
    for &rule in order {
        let mut idx: Vec<usize> = (0..ds.len()).filter(|&i| ds[i].rule == rule).collect();
        if idx.is_empty() {
            continue;
        }
        idx.sort_by(|&a, &b| {
            let (x, y) = (ds[a], ds[b]);
            x.size_key()
                .cmp(&y.size_key())
                .then(x.exit_tiles.unwrap_or(0).cmp(&y.exit_tiles.unwrap_or(0)))
                .then((x.segs.len() + x.xs.len()).cmp(&(y.segs.len() + y.xs.len())))
                .then(x.cell.cmp(&y.cell))
        });
        let d = ds[idx[0]];
        if rule == Balance && !d.xs.is_empty() {
            if let Some(&l) = idx.iter().find(|&&i| ds[i].xs.is_empty() && !ds[i].segs.is_empty() && ds[i].size_key() <= d.size_key() + 2) {
                return Some(l);
            }
        }
        return Some(idx[0]);
    }
    None
}

pub fn small_balance(d: &Ded) -> bool {
    d.rule == Balance && d.cells.as_ref().map_or(0, |c| c.len()) <= 7 && d.segs.len() <= 1
}

pub enum Hint {
    Deduction(Ded),
    Mistake(Contra),
    Solved,
    None,
}

pub fn find_hint(p: &Puzzle, st: &LogicState, rules: &[Rule], opts: &Opts) -> Hint {
    let allowed = Rules::of(rules);
    let order: Vec<Rule> = HINT_ORDER_ALL.iter().copied().filter(|&r| allowed.has(r)).collect();
    match analyse(p, st, Rules::of(&order), opts) {
        Analysis::Contra(c) => Hint::Mistake(c),
        Analysis::Solved => Hint::Solved,
        Analysis::Open(ds) => {
            let refs: Vec<&Ded> = ds.iter().collect();
            match simplest(&refs, &order) {
                Some(i) => Hint::Deduction(ds[i].clone()),
                None => Hint::None,
            }
        }
    }
}

/// A one-shot's stroke from the entrance: its tiles in order and its lines.
pub fn stroke_from(p: &Puzzle, segs: &OSet) -> (Vec<usize>, OSet) {
    let mut cur = p.port_cell(p.endpoints[0]);
    let mut tiles = vec![cur];
    let mut on = vec![false; p.n()];
    on[cur] = true;
    let mut lines = OSet::new();
    loop {
        let e = p.cell_edges(cur).iter().find(|&x| segs.has(x) && !lines.has(x) && !on[other(p, x, cur)]);
        let Some(e) = e else { return (tiles, lines) };
        cur = other(p, e, cur);
        tiles.push(cur);
        on[cur] = true;
        lines.insert(e);
    }
}

pub fn find_stroke_hint(p: &Puzzle, stroke: &OSet, head: usize, opts: &Opts, rules: &[Rule], xs: &OSet) -> Hint {
    let base = LogicState { segs: stroke.clone(), xs: xs.clone() };
    let opts = Opts { focus: Some(head), ..opts.clone() };
    let allowed = Rules::of(rules);
    let order: Vec<Rule> = STROKE_HINT_ORDER.iter().copied().filter(|&r| allowed.has(r)).collect();
    let _memo = TrialMemo::start();
    let all = match analyse(p, &base, Rules::of(&order), &opts) {
        Analysis::Contra(c) => return Hint::Mistake(c),
        Analysis::Solved => return Hint::Solved,
        Analysis::Open(ds) => ds,
    };
    let touches_head = |e: usize| {
        let (a, b) = p.edge_cells(e);
        a == head || b == head
    };
    let next = |d: &Ded| d.segs.iter().copied().find(|&e| !stroke.has(e) && touches_head(e));
    let at_head = p.cell_edges(head);
    let mut stages: Vec<(Rules, bool)> = Vec::new();
    for k in 1..=order.len() {
        if order[k - 1] == Trial && allowed.has(Balance) {
            stages.push((Rules::of(&order[..k - 1]).with(Balance), true));
        }
        stages.push((Rules::of(&order[..k]), false));
    }
    let mut found: Option<Ded> = None;
    let mut crossed: Vec<Vec<Ded>> = Vec::new();
    let mut all = Some(all);
    let nst = stages.len();
    for (k, &(use_, small)) in stages.iter().enumerate() {
        if found.is_some() {
            break;
        }
        let ok = |x: &Ded| !small || x.rule != Balance || small_balance(x);
        let mut state = base.clone();
        crossed = Vec::new();
        for round in 0..=p.edge_count() {
            let an_ds = if round == 0 && k == nst - 1 {
                all.take().unwrap()
            } else {
                match analyse(p, &state, use_, &opts) {
                    Analysis::Open(ds) => ds,
                    _ => break,
                }
            };
            let ds: Vec<&Ded> = an_ds.iter().filter(|x| ok(x)).collect();
            let with_next: Vec<&Ded> = ds.iter().copied().filter(|x| next(x).is_some()).collect();
            if let Some(i) = simplest(&with_next, &order) {
                found = Some(with_next[i].clone());
                break;
            }
            let fresh: Vec<Ded> = ds
                .iter()
                .map(|x| {
                    let mut y = (*x).clone();
                    y.xs.retain(|&e| at_head.contains(e));
                    y
                })
                .filter(|y| y.xs.iter().any(|&e| !state.xs.has(e)))
                .collect();
            if fresh.is_empty() {
                break;
            }
            for y in &fresh {
                for &e in &y.xs {
                    state.xs.insert(e);
                }
            }
            crossed.push(fresh);
        }
    }
    let Some(d) = found else { return Hint::None };
    if !crossed.is_empty() {
        let mut round_of: FxMap<usize, usize> = FxMap::default();
        for (i, ds) in crossed.iter().enumerate() {
            for x in ds {
                for &e in &x.xs {
                    round_of.entry(e).or_insert(i);
                }
            }
        }
        let touching = |x: &Ded, is_d: bool| -> Vec<usize> {
            let mut cs: Vec<usize> = x.cells.clone().unwrap_or_else(|| vec![x.cell]);
            cs.push(if is_d { head } else { x.cell });
            cs.iter().flat_map(|&c| p.cell_edges(c).as_slice().to_vec()).collect()
        };
        let mut used: Vec<(usize, usize)> = Vec::new();
        let mut todo = touching(&d, true);
        let mut seen: FxSet<usize> = FxSet::default();
        while let Some(e) = todo.pop() {
            if seen.contains(&e) || !round_of.contains_key(&e) {
                continue;
            }
            seen.insert(e);
            let r = round_of[&e];
            let cands: Vec<usize> = (0..crossed[r].len()).filter(|&i| crossed[r][i].xs.contains(&e)).collect();
            let refs: Vec<&Ded> = cands.iter().map(|&i| &crossed[r][i]).collect();
            let by = cands[simplest(&refs, &order).unwrap()];
            if used.contains(&(r, by)) {
                continue;
            }
            used.push((r, by));
            let byd = &crossed[r][by];
            for f in touching(byd, false) {
                if !byd.xs.contains(&f) {
                    todo.push(f);
                }
            }
        }
        let c0: Vec<usize> = (0..crossed[0].len()).filter(|&i| used.contains(&(0, i))).collect();
        let refs: Vec<&Ded> = c0.iter().map(|&i| &crossed[0][i]).collect();
        let first = match simplest(&refs, &order) {
            Some(i) => crossed[0][c0[i]].clone(),
            None => {
                let refs: Vec<&Ded> = crossed[0].iter().collect();
                crossed[0][simplest(&refs, &order).unwrap()].clone()
            }
        };
        let mut h = first;
        h.segs = vec![];
        h.xs.retain(|&e| !xs.has(e));
        return Hint::Deduction(h);
    }
    let mut chain = vec![next(&d).unwrap()];
    let mut tip = other(p, chain[0], head);
    loop {
        let e = d.segs.iter().copied().find(|&x| {
            let (a, b) = p.edge_cells(x);
            !stroke.has(x) && !chain.contains(&x) && (a == tip || b == tip)
        });
        let Some(e) = e else { break };
        chain.push(e);
        tip = other(p, e, tip);
    }
    let mut h = d;
    h.segs = chain;
    h.xs = vec![];
    Hint::Deduction(h)
}

pub fn run_stroke(p: &Puzzle, rules: &[Rule], start: &LogicState, opts: &Opts) -> LogicRun {
    let (mut tiles, mut lines) = stroke_from(p, &start.segs);
    let mut xs = start.xs.clone();
    for _ in 0..=2 * p.edge_count() {
        let h = find_stroke_hint(p, &lines, *tiles.last().unwrap(), opts, rules, &xs);
        let state = || LogicState { segs: lines.clone(), xs: xs.clone() };
        match h {
            Hint::Solved => return LogicRun { state: state(), solved: true, contra: None },
            Hint::Mistake(c) => return LogicRun { state: state(), solved: false, contra: Some(c) },
            Hint::None => return LogicRun { state: state(), solved: false, contra: None },
            Hint::Deduction(d) => {
                for &e in &d.xs {
                    xs.insert(e);
                }
                let mut all = lines.clone();
                for &e in &d.segs {
                    all.insert(e);
                }
                (tiles, lines) = stroke_from(p, &all);
            }
        }
    }
    LogicRun { state: LogicState { segs: lines, xs: OSet::new() }, solved: false, contra: None }
}

#[derive(Clone, Debug)]
pub struct HintStep {
    pub rule: Rule,
    pub area: Option<usize>,
}

pub struct Journey {
    pub steps: Vec<HintStep>,
    pub solved: bool,
}

fn step_of(d: &Ded) -> HintStep {
    let area_rule = d.rule == Balance || d.rule == Bottlenecks;
    HintStep { rule: d.rule, area: if area_rule { d.cells.as_ref().map(|c| c.len()) } else { None } }
}

fn easy_of(rules: Option<&[Rule]>) -> Vec<Rule> {
    rules.unwrap_or(&ALL_RULES).iter().copied().filter(|r| !ADVANCED_RULES.contains(r)).collect()
}

pub fn hint_journey(p: &Puzzle, opts: &Opts, rules: Option<&[Rule]>) -> Journey {
    let easy = easy_of(rules);
    let hint_rules: Vec<Rule> = rules.map(|r| r.to_vec()).unwrap_or(HINT_ORDER.to_vec());
    let mut steps = Vec::new();
    let mut st = LogicState::default();
    for _ in 0..=p.edge_count() {
        let run = run_logic(p, &easy, &st, opts);
        st = run.state;
        if run.solved {
            return Journey { steps, solved: true };
        }
        if run.contra.is_some() {
            return Journey { steps, solved: false };
        }
        match find_hint(p, &st, &hint_rules, opts) {
            Hint::Solved => return Journey { steps, solved: true },
            Hint::Deduction(d) => {
                steps.push(step_of(&d));
                st = apply(&st, &d.segs, &d.xs);
            }
            _ => return Journey { steps, solved: false },
        }
    }
    Journey { steps, solved: false }
}

pub fn stroke_journey(p: &Puzzle, opts: &Opts, rules: Option<&[Rule]>) -> Journey {
    let easy = easy_of(rules);
    let hint_rules: Vec<Rule> = rules.map(|r| r.to_vec()).unwrap_or(STROKE_HINT_ORDER.to_vec());
    let mut steps = Vec::new();
    let mut st = LogicState::default();
    for _ in 0..=2 * p.edge_count() {
        let run = run_stroke(p, &easy, &st, opts);
        st = run.state;
        if run.solved {
            return Journey { steps, solved: true };
        }
        if run.contra.is_some() {
            return Journey { steps, solved: false };
        }
        let (tiles, lines) = stroke_from(p, &st.segs);
        match find_stroke_hint(p, &lines, *tiles.last().unwrap(), opts, &hint_rules, &st.xs) {
            Hint::Solved => return Journey { steps, solved: true },
            Hint::Deduction(d) => {
                steps.push(step_of(&d));
                let mut segs = lines;
                for &e in &d.segs {
                    segs.insert(e);
                }
                let mut xs = st.xs.clone();
                for &e in &d.xs {
                    xs.insert(e);
                }
                st = LogicState { segs, xs };
            }
            _ => return Journey { steps, solved: false },
        }
    }
    Journey { steps, solved: false }
}

/// A one-shot's journey if it is one, else the classic one.
pub fn journey(p: &Puzzle) -> Journey {
    if p.is_one_shot() {
        stroke_journey(p, &Opts::default(), None)
    } else {
        hint_journey(p, &Opts::default(), None)
    }
}

#[derive(Clone, Debug, Default)]
pub struct Metrics {
    pub tightest: f64,
    pub effort: f64,
    pub hard_rounds: usize,
    pub stuck: bool,
}

fn move_places(ds: &[Ded], st: &LogicState) -> usize {
    let mut parent: Vec<usize> = (0..ds.len()).collect();
    fn find(parent: &mut [usize], i: usize) -> usize {
        if parent[i] == i {
            return i;
        }
        let r = find(parent, parent[i]);
        parent[i] = r;
        r
    }
    let mut by_edge: FxMap<usize, usize> = FxMap::default();
    let mut fresh = OSet::new();
    for (i, d) in ds.iter().enumerate() {
        for &e in d.segs.iter().chain(d.xs.iter()) {
            if st.segs.has(e) || st.xs.has(e) {
                continue;
            }
            fresh.insert(i);
            match by_edge.get(&e) {
                None => {
                    by_edge.insert(e, i);
                }
                Some(&j) => {
                    let ri = find(&mut parent, i);
                    let rj = find(&mut parent, j);
                    parent[ri] = rj;
                }
            }
        }
    }
    let mut roots = OSet::new();
    for i in fresh.iter() {
        roots.insert(find(&mut parent, i));
    }
    roots.len()
}

pub fn search_metrics(p: &Puzzle, opts: &Opts) -> Metrics {
    let easy = Rules::of(&EASY_RULES);
    let all = Rules::of(&ALL_RULES);
    let need = needs(p);
    let mut out = Metrics::default();
    let mut st = LogicState::default();
    for _ in 0..=p.edge_count() {
        let mut an = analyse(p, &st, easy, opts);
        let mut hard = false;
        if matches!(&an, Analysis::Open(ds) if ds.is_empty()) {
            an = analyse(p, &st, all, opts);
            hard = true;
        }
        let ds = match an {
            Analysis::Solved => return out,
            Analysis::Contra(_) => {
                out.stuck = true;
                return out;
            }
            Analysis::Open(ds) => ds,
        };
        if ds.is_empty() {
            out.stuck = true;
            return out;
        }
        if hard {
            out.hard_rounds += 1;
        }
        let places = move_places(&ds, &st);
        let closed = closed_borders(p, &st, &need);
        let undecided = (0..p.edge_count()).filter(|&e| p.usable(e) && !st.segs.has(e) && !st.xs.has(e) && !closed[e]).count();
        let score = undecided as f64 / places.max(1) as f64;
        out.tightest = out.tightest.max(score);
        out.effort += score;
        let step = if hard {
            let refs: Vec<&Ded> = ds.iter().collect();
            let pick = simplest(&refs, &HINT_ORDER).map(|i| ds[i].clone());
            match pick {
                Some(d) => step_from(p, &st, &Analysis::Open(vec![d])),
                None => step_from(p, &st, &Analysis::Open(ds)),
            }
        } else {
            step_from(p, &st, &Analysis::Open(ds))
        };
        if step.contra.is_some() || (step.segs.is_empty() && step.xs.is_empty()) {
            out.stuck = true;
            return out;
        }
        st = apply(&st, &step.segs, &step.xs);
    }
    out.stuck = true;
    out
}
