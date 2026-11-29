//! Solution check, as src/rules.ts.

use crate::model::{OSet, Puzzle};

pub struct Check {
    pub solved: bool,
    pub unvisited: usize,
    pub branches: usize,
    pub bad_ends: usize,
    /// Edges on a closed loop, in the order rules.ts finds them.
    pub loop_edges: OSet,
    pub illegal: usize,
    pub pieces: usize,
}

pub fn check_solution(p: &Puzzle, segs: &OSet) -> Check {
    let n = p.n();
    let mut degree = vec![0u32; n];
    let mut adj: Vec<Vec<usize>> = vec![Vec::new(); n];
    let mut by_cell: Vec<Vec<usize>> = vec![Vec::new(); n];
    let mut illegal = 0;
    for e in segs.iter() {
        if !p.usable(e) {
            illegal += 1;
        }
        let (a, b) = p.edge_cells(e);
        degree[a] += 1;
        degree[b] += 1;
        adj[a].push(b);
        adj[b].push(a);
        by_cell[a].push(e);
        by_cell[b].push(e);
    }
    let open = p.open_cells();
    let mut unvisited = 0;
    let mut branches = 0;
    let mut ends = Vec::new();
    for &c in &open {
        match degree[c] {
            0 => unvisited += 1,
            1 => ends.push(c),
            d if d > 2 => branches += 1,
            _ => {}
        }
    }
    let eps = p.endpoint_cells();
    let mut bad_ends = 0;
    if eps.len() == 2 {
        bad_ends += ends.iter().filter(|c| !eps.contains(c)).count();
    } else if eps.len() == 1 {
        let free = ends.iter().filter(|&&c| c != eps[0]).count();
        if free > 1 {
            bad_ends += free;
        }
    }
    let mut seen = vec![false; n];
    let mut loop_edges = OSet::new();
    let mut pieces = 0;
    for start in 0..n {
        if seen[start] || degree[start] == 0 {
            continue;
        }
        pieces += 1;
        let mut comp = Vec::new();
        let mut stack = vec![start];
        seen[start] = true;
        while let Some(c) = stack.pop() {
            comp.push(c);
            for &nb in &adj[c] {
                if !seen[nb] {
                    seen[nb] = true;
                    stack.push(nb);
                }
            }
        }
        let mut ce = OSet::new();
        for &c in &comp {
            for &e in &by_cell[c] {
                ce.insert(e);
            }
        }
        if ce.len() >= comp.len() {
            cycle_edges(p, &comp, &by_cell, &mut loop_edges);
        }
    }
    let solved = !open.is_empty()
        && illegal == 0
        && unvisited == 0
        && branches == 0
        && bad_ends == 0
        && loop_edges.is_empty()
        && if open.len() == 1 {
            segs.is_empty() && eps.iter().all(|&c| c == open[0])
        } else {
            pieces == 1 && ends.len() == 2 && eps.iter().all(|c| ends.contains(c))
        };
    Check { solved, unvisited, branches, bad_ends, loop_edges, illegal, pieces }
}

fn cycle_edges(p: &Puzzle, comp: &[usize], by_cell: &[Vec<usize>], out: &mut OSet) {
    let mut deg: std::collections::HashMap<usize, usize> = comp.iter().map(|&c| (c, by_cell[c].len())).collect();
    let mut alive = OSet::from_iter(comp.iter().copied());
    let mut queue: Vec<usize> = comp.iter().copied().filter(|c| deg[c] <= 1).collect();
    while let Some(c) = queue.pop() {
        if !alive.has(c) {
            continue;
        }
        alive.remove(c);
        for &e in &by_cell[c] {
            let (a, b) = p.edge_cells(e);
            let o = if a == c { b } else { a };
            if !alive.has(o) {
                continue;
            }
            let d = deg[&o] - 1;
            deg.insert(o, d);
            if d <= 1 {
                queue.push(o);
            }
        }
    }
    for c in alive.iter() {
        for &e in &by_cell[c] {
            let (a, b) = p.edge_cells(e);
            if alive.has(a) && alive.has(b) {
                out.insert(e);
            }
        }
    }
}
