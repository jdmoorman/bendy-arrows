//! Core puzzle data model, as src/model.ts.
//!
//! Cells are `r * w + c`. Horizontal edges (r, c)–(r, c + 1) come first (`r * (w - 1) + c`),
//! then vertical ones (r, c)–(r + 1, c) (`h * (w - 1) + r * w + c`). Ports run top, right,
//! bottom, left.

/// An insertion-ordered set of small numbers, iterating as a JS `Set` does.
#[derive(Clone, Debug, Default)]
pub struct OSet {
    items: Vec<usize>,
    mem: Vec<bool>,
}

impl OSet {
    pub fn new() -> Self {
        OSet { items: Vec::new(), mem: Vec::new() }
    }
    pub fn with_capacity(n: usize) -> Self {
        OSet { items: Vec::new(), mem: vec![false; n] }
    }
    pub fn from_iter<I: IntoIterator<Item = usize>>(it: I) -> Self {
        let mut s = OSet::new();
        for x in it {
            s.insert(x);
        }
        s
    }
    #[inline]
    pub fn has(&self, x: usize) -> bool {
        x < self.mem.len() && self.mem[x]
    }
    #[inline]
    pub fn insert(&mut self, x: usize) -> bool {
        if x >= self.mem.len() {
            self.mem.resize(x + 1, false);
        }
        if self.mem[x] {
            return false;
        }
        self.mem[x] = true;
        self.items.push(x);
        true
    }
    pub fn remove(&mut self, x: usize) -> bool {
        if !self.has(x) {
            return false;
        }
        self.mem[x] = false;
        let i = self.items.iter().position(|&y| y == x).unwrap();
        self.items.remove(i);
        true
    }
    #[inline]
    pub fn len(&self) -> usize {
        self.items.len()
    }
    #[inline]
    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }
    #[inline]
    pub fn iter(&self) -> std::iter::Copied<std::slice::Iter<'_, usize>> {
        self.items.iter().copied()
    }
    pub fn items(&self) -> &[usize] {
        &self.items
    }
    pub fn sorted(&self) -> Vec<usize> {
        let mut v = self.items.clone();
        v.sort_unstable();
        v
    }
    pub fn clear(&mut self) {
        for &x in &self.items {
            self.mem[x] = false;
        }
        self.items.clear();
    }
    /// Same members, any order.
    pub fn same(&self, o: &OSet) -> bool {
        self.len() == o.len() && self.iter().all(|x| o.has(x))
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Side {
    Top,
    Right,
    Bottom,
    Left,
}

impl Side {
    pub fn opposite(self) -> Side {
        match self {
            Side::Top => Side::Bottom,
            Side::Bottom => Side::Top,
            Side::Left => Side::Right,
            Side::Right => Side::Left,
        }
    }
    fn dir(self) -> (i32, i32) {
        match self {
            Side::Top => (-1, 0),
            Side::Right => (0, 1),
            Side::Bottom => (1, 0),
            Side::Left => (0, -1),
        }
    }
    fn vertical(self) -> bool {
        matches!(self, Side::Top | Side::Bottom)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Transform {
    RotateLeft,
    RotateRight,
    FlipH,
    FlipV,
}

pub const MAX_SIZE: usize = 30;

#[derive(Clone, Debug)]
pub struct Puzzle {
    pub w: usize,
    pub h: usize,
    pub blocked: OSet,
    pub walls: OSet,
    /// Ports; the first is the entrance.
    pub endpoints: Vec<usize>,
    pub one_shot: bool,
}

impl Puzzle {
    pub fn new(w: usize, h: usize) -> Self {
        Puzzle { w, h, blocked: OSet::new(), walls: OSet::new(), endpoints: Vec::new(), one_shot: false }
    }
    #[inline]
    pub fn n(&self) -> usize {
        self.w * self.h
    }
    #[inline]
    pub fn hcount(&self) -> usize {
        self.h * (self.w - 1)
    }
    #[inline]
    pub fn edge_count(&self) -> usize {
        self.hcount() + (self.h - 1) * self.w
    }
    #[inline]
    pub fn rc(&self, c: usize) -> (usize, usize) {
        (c / self.w, c % self.w)
    }
    #[inline]
    pub fn edge_cells(&self, e: usize) -> (usize, usize) {
        let hc = self.hcount();
        if e < hc {
            let r = e / (self.w - 1);
            let c = e % (self.w - 1);
            let a = r * self.w + c;
            (a, a + 1)
        } else {
            let v = e - hc;
            (v, v + self.w)
        }
    }
    #[inline]
    pub fn is_horizontal(&self, e: usize) -> bool {
        e < self.hcount()
    }
    /// Edge joining two cells, or None.
    pub fn edge_between(&self, a: usize, b: usize) -> Option<usize> {
        let (a, b) = if a > b { (b, a) } else { (a, b) };
        let (ra, ca) = self.rc(a);
        let (rb, cb) = self.rc(b);
        if ra == rb && cb == ca + 1 {
            return Some(ra * (self.w - 1) + ca);
        }
        if ca == cb && rb == ra + 1 {
            return Some(self.hcount() + a);
        }
        None
    }
    /// Neighbours: up, left, right, down.
    #[inline]
    pub fn neighbors(&self, cell: usize) -> Nbrs {
        let (r, c) = self.rc(cell);
        let mut out = Nbrs { n: [0; 4], len: 0 };
        if r > 0 {
            out.push(cell - self.w);
        }
        if c > 0 {
            out.push(cell - 1);
        }
        if c + 1 < self.w {
            out.push(cell + 1);
        }
        if r + 1 < self.h {
            out.push(cell + self.w);
        }
        out
    }
    /// Edges at a cell, in neighbour order.
    #[inline]
    pub fn cell_edges(&self, cell: usize) -> Nbrs {
        let (r, c) = self.rc(cell);
        let hc = self.hcount();
        let mut out = Nbrs { n: [0; 4], len: 0 };
        if r > 0 {
            out.push(hc + cell - self.w);
        }
        if c > 0 {
            out.push(r * (self.w - 1) + c - 1);
        }
        if c + 1 < self.w {
            out.push(r * (self.w - 1) + c);
        }
        if r + 1 < self.h {
            out.push(hc + cell);
        }
        out
    }
    pub fn port_count(&self) -> usize {
        2 * (self.w + self.h)
    }
    pub fn port_id(&self, side: Side, i: usize) -> usize {
        match side {
            Side::Top => i,
            Side::Right => self.w + i,
            Side::Bottom => self.w + self.h + i,
            Side::Left => 2 * self.w + self.h + i,
        }
    }
    pub fn port_side(&self, port: usize) -> (Side, usize) {
        let (w, h) = (self.w, self.h);
        if port < w {
            (Side::Top, port)
        } else if port < w + h {
            (Side::Right, port - w)
        } else if port < 2 * w + h {
            (Side::Bottom, port - w - h)
        } else {
            (Side::Left, port - 2 * w - h)
        }
    }
    pub fn port_cell(&self, port: usize) -> usize {
        let (side, i) = self.port_side(port);
        match side {
            Side::Top => i,
            Side::Right => i * self.w + self.w - 1,
            Side::Bottom => (self.h - 1) * self.w + i,
            Side::Left => i * self.w,
        }
    }
    pub fn endpoint_cells(&self) -> Vec<usize> {
        self.endpoints.iter().take(2).map(|&p| self.port_cell(p)).collect()
    }
    pub fn is_one_shot(&self) -> bool {
        self.one_shot && self.endpoints.len() == 2
    }
    pub fn open_cells(&self) -> Vec<usize> {
        (0..self.n()).filter(|&c| !self.blocked.has(c)).collect()
    }
    #[inline]
    pub fn usable(&self, e: usize) -> bool {
        if self.walls.has(e) {
            return false;
        }
        let (a, b) = self.edge_cells(e);
        !self.blocked.has(a) && !self.blocked.has(b)
    }
    pub fn obstacle_count(&self) -> usize {
        self.blocked.len() + self.walls.len()
    }
}

/// Up to four cells or edges, without allocating.
#[derive(Clone, Copy)]
pub struct Nbrs {
    n: [usize; 4],
    len: usize,
}

impl Nbrs {
    #[inline]
    fn push(&mut self, x: usize) {
        self.n[self.len] = x;
        self.len += 1;
    }
    #[inline]
    pub fn len(&self) -> usize {
        self.len
    }
    #[inline]
    pub fn as_slice(&self) -> &[usize] {
        &self.n[..self.len]
    }
    #[inline]
    pub fn iter(&self) -> std::iter::Copied<std::slice::Iter<'_, usize>> {
        self.n[..self.len].iter().copied()
    }
    pub fn contains(&self, x: usize) -> bool {
        self.as_slice().contains(&x)
    }
}

pub fn transform(p: &Puzzle, t: Transform) -> Puzzle {
    let rotates = matches!(t, Transform::RotateLeft | Transform::RotateRight);
    let mut out = Puzzle::new(if rotates { p.h } else { p.w }, if rotates { p.w } else { p.h });
    let map_rc = |r: usize, c: usize| -> (usize, usize) {
        match t {
            Transform::RotateRight => (c, p.h - 1 - r),
            Transform::RotateLeft => (p.w - 1 - c, r),
            Transform::FlipH => (r, p.w - 1 - c),
            Transform::FlipV => (p.h - 1 - r, c),
        }
    };
    let ow = out.w;
    let map_cell = |cell: usize| -> usize {
        let (r, c) = map_rc(cell / p.w, cell % p.w);
        r * ow + c
    };
    for c in p.blocked.iter() {
        out.blocked.insert(map_cell(c));
    }
    for e in p.walls.iter() {
        let (a, b) = p.edge_cells(e);
        let ne = out.edge_between(map_cell(a), map_cell(b)).unwrap();
        out.walls.insert(ne);
    }
    let ends: Vec<usize> = p
        .endpoints
        .iter()
        .map(|&port| {
            let (side, _) = p.port_side(port);
            let (dr, dc) = side.dir();
            let (ndr, ndc) = match t {
                Transform::RotateRight => (dc, -dr),
                Transform::RotateLeft => (-dc, dr),
                Transform::FlipH => (dr, -dc),
                Transform::FlipV => (-dr, dc),
            };
            let ns = [Side::Top, Side::Right, Side::Bottom, Side::Left].into_iter().find(|s| s.dir() == (ndr, ndc)).unwrap();
            let (r, c) = out.rc(map_cell(p.port_cell(port)));
            out.port_id(ns, if ns.vertical() { c } else { r })
        })
        .collect();
    out.endpoints = ends;
    out.one_shot = p.one_shot;
    out
}

pub fn transforms(p: &Puzzle, ts: &[Transform]) -> Puzzle {
    let mut q = p.clone();
    for &t in ts {
        q = transform(&q, t);
    }
    q
}

/// Turned tall (phones are held upright).
pub fn tall(p: &Puzzle) -> Puzzle {
    if p.w > p.h {
        transform(p, Transform::RotateRight)
    } else {
        p.clone()
    }
}

pub fn orient_ends(p: &Puzzle, keep_size: bool) -> Puzzle {
    if p.endpoints.len() != 2 {
        return p.clone();
    }
    let a = p.port_side(p.endpoints[0]).0;
    let b = p.port_side(p.endpoints[1]).0;
    if a.opposite() != b {
        return p.clone();
    }
    let can_turn = !keep_size || p.w == p.h;
    let t = match a {
        Side::Left => None,
        Side::Right => Some(Transform::FlipH),
        Side::Top => {
            if can_turn {
                Some(Transform::RotateLeft)
            } else {
                None
            }
        }
        Side::Bottom => Some(if can_turn { Transform::RotateRight } else { Transform::FlipV }),
    };
    match t {
        Some(t) => transform(p, t),
        None => p.clone(),
    }
}

pub fn orientations(p: &Puzzle) -> Vec<Puzzle> {
    let mut out = Vec::with_capacity(8);
    let mut q = p.clone();
    for _ in 0..4 {
        let f = transform(&q, Transform::FlipH);
        let next = transform(&q, Transform::RotateRight);
        out.push(q);
        out.push(f);
        q = next;
    }
    out
}

fn level_turns(p: &Puzzle) -> Vec<Puzzle> {
    if p.w == p.h {
        return orientations(p);
    }
    let f = transform(p, Transform::FlipH);
    let v = transform(p, Transform::FlipV);
    let fv = transform(&f, Transform::FlipV);
    vec![p.clone(), f, v, fv]
}

fn corner_choices(p: &Puzzle) -> Vec<Vec<(Side, usize)>> {
    p.endpoints
        .iter()
        .map(|&port| {
            let (side, _) = p.port_side(port);
            let (r, c) = p.rc(p.port_cell(port));
            let mut sides = vec![side];
            for (s, on) in [(Side::Top, r == 0), (Side::Bottom, r == p.h - 1), (Side::Left, c == 0), (Side::Right, c == p.w - 1)] {
                if on && s != side {
                    sides.push(s);
                }
            }
            sides.into_iter().map(|s| (s, p.port_id(s, if s.vertical() { c } else { r }))).collect()
        })
        .collect()
}

pub fn end_variants(p: &Puzzle) -> Vec<Puzzle> {
    let mut out = vec![p.clone()];
    for (i, options) in corner_choices(p).into_iter().enumerate() {
        out = out
            .into_iter()
            .flat_map(|q| {
                options
                    .iter()
                    .map(|&(_, port)| {
                        let mut x = q.clone();
                        x.endpoints[i] = port;
                        x
                    })
                    .collect::<Vec<_>>()
            })
            .collect();
    }
    out.iter().flat_map(orientations).collect()
}

/// Ends moved round their corner tiles where that helps; None if unchanged.
fn corner_ends_moved(p: &Puzzle) -> Option<Puzzle> {
    if p.endpoints.len() != 2 {
        return None;
    }
    let ch = corner_choices(p);
    let fit = |a: Side, b: Side| if a.opposite() == b { 2 } else if a == b { 1 } else { 0 };
    let mut best: (i32, i32, [usize; 2]) = (-1, 0, [0, 0]);
    for (i, a) in ch[0].iter().enumerate() {
        for (j, b) in ch[1].iter().enumerate() {
            let score = fit(a.0, b.0);
            let moves = (i > 0) as i32 + (j > 0) as i32;
            if score > best.0 || (score == best.0 && moves < best.1) {
                best = (score, moves, [a.1, b.1]);
            }
        }
    }
    if best.1 == 0 {
        return None;
    }
    let mut q = p.clone();
    q.endpoints = best.2.to_vec();
    Some(q)
}

pub fn corner_ends(p: &Puzzle) -> Puzzle {
    corner_ends_moved(p).unwrap_or_else(|| p.clone())
}

fn tail_score(p: &Puzzle) -> i32 {
    let (side, _) = p.port_side(p.endpoints[0]);
    let head = p.endpoints.get(1).map(|&e| p.port_side(e).0);
    let (r, c) = p.rc(p.port_cell(p.endpoints[0]));
    (if side == Side::Left { 8 } else { 0 })
        + (if head == Some(side.opposite()) { 4 } else { 0 })
        + (if 2 * r + 1 >= p.h { 2 } else { 0 })
        + (if 2 * c <= p.w - 1 { 1 } else { 0 })
}

pub fn tail_left_low(p: &Puzzle) -> bool {
    if p.endpoints.is_empty() {
        return true;
    }
    if corner_ends_moved(p).is_some() {
        return false;
    }
    tail_score(p) == level_turns(p).iter().map(tail_score).max().unwrap()
}

pub fn orient_tail(p: &Puzzle) -> Puzzle {
    if tail_left_low(p) {
        return p.clone();
    }
    let q = corner_ends(p);
    if tail_left_low(&q) {
        return q;
    }
    let head_at = |x: &Puzzle| -> (usize, usize) {
        match x.endpoints.get(1) {
            Some(&e) => x.rc(x.port_cell(e)),
            None => (0, 0),
        }
    };
    let mut fits: Vec<Puzzle> = level_turns(&q).into_iter().filter(tail_left_low).collect();
    fits.sort_by(|a, b| {
        let (ha, hb) = (head_at(a), head_at(b));
        hb.0.cmp(&ha.0).then(hb.1.cmp(&ha.1))
    });
    fits.into_iter().next().unwrap_or(q)
}

pub fn level_key(p: &Puzzle) -> String {
    let one = |q: &Puzzle| -> String {
        let num = |v: Vec<usize>| v.iter().map(|x| x.to_string()).collect::<Vec<_>>().join(",");
        let mut walls: Vec<String> = q
            .walls
            .iter()
            .map(|e| {
                let (a, b) = q.edge_cells(e);
                format!("{a}-{b}")
            })
            .collect();
        walls.sort();
        let mut ports = q.endpoints.clone();
        ports.sort_unstable();
        format!("{}x{}|{}|{}|{}", q.w, q.h, num(q.blocked.sorted()), walls.join(","), num(ports))
    };
    end_variants(p).iter().map(one).min().unwrap()
}

fn same_board(a: &Puzzle, b: &Puzzle) -> bool {
    a.w == b.w && a.h == b.h && a.walls.same(&b.walls) && a.blocked.same(&b.blocked)
}

/// How the puzzle is symmetric (as src/symmetry.ts), or None.
pub fn symmetry_of(p: &Puzzle) -> Option<&'static str> {
    use Transform::*;
    let checks: [(&str, &[Transform], bool); 6] = [
        ("mirrored left–right", &[FlipH], false),
        ("mirrored top–bottom", &[FlipV], false),
        ("the same after a half turn", &[RotateRight, RotateRight], false),
        ("the same after a quarter turn", &[RotateRight], true),
        ("mirrored along a diagonal", &[RotateRight, FlipH], true),
        ("mirrored along a diagonal", &[RotateLeft, FlipH], true),
    ];
    for (name, steps, square) in checks {
        if square && p.w != p.h {
            continue;
        }
        let q = transforms(p, steps);
        if !same_board(p, &q) {
            continue;
        }
        let tiles = |x: &Puzzle| {
            let mut v: Vec<usize> = x.endpoints.iter().map(|&e| x.port_cell(e)).collect();
            v.sort_unstable();
            v
        };
        if tiles(p) == tiles(&q) {
            return Some(name);
        }
    }
    None
}

/// Whether the obstacles look the same turned or mirrored (generator.ts `isSymmetric`).
pub fn is_symmetric(p: &Puzzle) -> bool {
    use Transform::*;
    if p.walls.len() + p.blocked.len() < 2 {
        return false;
    }
    let mut checks: Vec<Vec<Transform>> = vec![vec![RotateRight, RotateRight], vec![FlipH], vec![FlipV]];
    if p.w == p.h {
        checks.extend([vec![RotateRight], vec![RotateLeft], vec![RotateRight, FlipH], vec![RotateLeft, FlipH]]);
    }
    checks.iter().any(|ts| same_board(p, &transforms(p, ts)))
}

/// A fast non-cryptographic hasher (FxHash) for the hash maps and sets.
#[derive(Default, Clone, Copy)]
pub struct Fx(u64);

impl std::hash::Hasher for Fx {
    #[inline]
    fn finish(&self) -> u64 {
        self.0
    }
    #[inline]
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.write_u64(b as u64);
        }
    }
    #[inline]
    fn write_u64(&mut self, i: u64) {
        self.0 = (self.0.rotate_left(5) ^ i).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95);
    }
    #[inline]
    fn write_usize(&mut self, i: usize) {
        self.write_u64(i as u64);
    }
    #[inline]
    fn write_u32(&mut self, i: u32) {
        self.write_u64(i as u64);
    }
    #[inline]
    fn write_u16(&mut self, i: u16) {
        self.write_u64(i as u64);
    }
    #[inline]
    fn write_u8(&mut self, i: u8) {
        self.write_u64(i as u64);
    }
}

pub type FxBuild = std::hash::BuildHasherDefault<Fx>;
pub type FxMap<K, V> = std::collections::HashMap<K, V, FxBuild>;
pub type FxSet<K> = std::collections::HashSet<K, FxBuild>;
