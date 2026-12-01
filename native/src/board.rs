//! Whether Magic can build on a board (as src/build.ts `templateProblem` and src/magic.ts
//! `boardProblem` did in the page): run before a build is offered.

use crate::generator::Rng;
use crate::model::Puzzle;
use crate::oneshot::{even_colours, light_ends, ports_at, Fixed};
use crate::solver::{solve, SolveOpts, Status};

/// Each pair of ends' search.
const PAIR_NODES: u64 = 200_000;
/// The solver steps the page's check spends at most, over all the pairs of ends.
pub const BUDGET: u64 = 10_000_000;

/// Why no build can keep the walls, black tiles and ends of `p`; None if some can (or the
/// search gave up). With both ends placed, a board that already has one solution is refused too
/// (nothing for a build to add). `budget`: the solver steps over all the pairs of ends tried,
/// past which the board counts as fine (an open board may have hundreds the solver can't settle).
pub fn board_problem(p: &Puzzle, black_near: bool, budget: u64) -> Option<&'static str> {
    if let Some(problem) = template_problem(p, black_near, budget) {
        return Some(problem);
    }
    if p.endpoints.len() == 2 && solve(p, &SolveOpts { max_solutions: 2, node_limit: PAIR_NODES * 10, ..Default::default() }).status == Status::Unique {
        return Some("It already has a unique solution.");
    }
    None
}

/// Why no ends on the frame (the board's own, where it has them) give a path through every open
/// tile (with the black tiles a build adds to even the colours); None if some do.
pub fn template_problem(p: &Puzzle, black_near: bool, budget: u64) -> Option<&'static str> {
    // The open tiles must be all one piece, or no path goes through them.
    let open: Vec<usize> = (0..p.n()).filter(|&c| !p.blocked.has(c)).collect();
    let Some(&first) = open.first() else {
        return Some("Every tile is black.");
    };
    let mut seen = vec![false; p.n()];
    seen[first] = true;
    let mut stack = vec![first];
    let mut count = 1;
    while let Some(c) = stack.pop() {
        for m in p.neighbors(c).iter() {
            if !p.blocked.has(m) && !seen[m] && p.edge_between(c, m).is_some_and(|e| !p.walls.has(e)) {
                seen[m] = true;
                count += 1;
                stack.push(m);
            }
        }
    }
    if count < open.len() {
        return Some("The walls and black tiles cut the open tiles in two.");
    }
    // The solver, for pairs of ends on the frame until one has a path (only pairs of the colours
    // a path needs). Where the ends can't make up the colours, black tiles even them first, as
    // the builders put them on.
    let fixed = Some(Fixed::new(p, black_near));
    let light = |c: usize| (c / p.w + c % p.w) % 2 == 0;
    let want = light_ends(p);
    // The board's own ends (as a build keeps them) are tried as they are, whatever their colours.
    let frame: Vec<usize> = open.iter().copied().filter(|&c| !ports_at(p, c).is_empty()).collect();
    let at = |c: usize| ports_at(p, c)[0];
    let mut pairs: Vec<(usize, usize)> = vec![];
    match p.endpoints.as_slice() {
        &[a, b, ..] => pairs.push((a, b)),
        &[a] => pairs.extend(frame.iter().filter(|&&y| y != p.port_cell(a)).map(|&y| (a, at(y)))),
        _ => {
            for (i, &x) in frame.iter().enumerate() {
                for &y in &frame[i + 1..] {
                    if light(x) as i32 + light(y) as i32 == want {
                        pairs.push((at(x), at(y)));
                    }
                }
            }
        }
    }
    let mut rand = Rng::new(0);
    let mut unsure = false;
    let mut spent = 0;
    for (x, y) in pairs {
        if spent > budget {
            return None;
        }
        if p.blocked.has(p.port_cell(x)) || p.blocked.has(p.port_cell(y)) {
            continue;
        }
        let mut q = p.clone();
        q.endpoints = vec![x, y];
        if !even_colours(&mut q, &fixed, &mut rand) {
            continue;
        }
        let r = solve(&q, &SolveOpts { max_solutions: 1, node_limit: PAIR_NODES, ..Default::default() });
        spent += r.nodes;
        match r.status {
            Status::Aborted => unsure = true,
            Status::None => {}
            _ => return None,
        }
    }
    if unsure {
        return None;
    }
    Some(match p.endpoints.len() {
        2.. => "No path goes through every open tile between the board’s ends.",
        1 => "No path goes through every open tile from the board’s end to any other end on the frame.",
        _ => "No path goes through every open tile, between any two ends on the frame.",
    })
}
