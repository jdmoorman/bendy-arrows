//! What Magic's "Then maximize" asks of a build's placements, as src/prefer.ts: each step, of the
//! placements whose points come near enough the aim, the one making the most of the criterion
//! (rated on the board as the hints have drawn it by then).

use crate::logic::{Ded, LogicState, Rule};
use crate::model::Puzzle;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Prefer {
    Sparse,
    Diverse,
    Bendy,
    Straight,
    /// Uses of a rule worth points (a `rule_slot`).
    Rule(usize),
}

impl Prefer {
    /// As magic.ts names the criteria.
    pub fn parse(s: &str) -> Option<Prefer> {
        Some(match s {
            "sparse" => Prefer::Sparse,
            "diverse" => Prefer::Diverse,
            "bendy" => Prefer::Bendy,
            "straight" => Prefer::Straight,
            "noSeal" => Prefer::Rule(0),
            "bottlenecks" => Prefer::Rule(1),
            "loopDodge" => Prefer::Rule(2),
            "balance1" => Prefer::Rule(3),
            "balance2" => Prefer::Rule(4),
            "trial" => Prefer::Rule(5),
            _ => return None,
        })
    }
}

/// The slot a hint's rule counts in, if it's worth points: no sealed areas, bottlenecks, dodge
/// the loop, checkerboard drawing one line, two or more, one-step trial.
pub fn rule_slot(d: &Ded) -> Option<usize> {
    Some(match d.rule {
        Rule::NoSeal => 0,
        Rule::Bottlenecks => 1,
        Rule::LoopDodge => 2,
        Rule::Balance if d.segs.len() >= 2 => 4,
        Rule::Balance => 3,
        Rule::Trial => 5,
        _ => return None,
    })
}

/// A board's score for the criterion, higher better, with the hints' uses of each rule and the
/// lines they drew (the turns are those of the tiles with both lines drawn).
pub fn score(l: Prefer, p: &Puzzle, uses: &[u32; 6], st: &LogicState) -> f64 {
    match l {
        Prefer::Sparse => -((p.walls.len() + p.blocked.len()) as f64),
        Prefer::Diverse => uses.iter().filter(|&&u| u > 0).count() as f64,
        Prefer::Rule(i) => uses[i] as f64,
        Prefer::Bendy | Prefer::Straight => {
            let t = turns(p, st);
            if l == Prefer::Bendy { t } else { -t }
        }
    }
}

/// The share of the tiles with both lines drawn where they turn.
fn turns(p: &Puzzle, st: &LogicState) -> f64 {
    let n = p.n();
    let (mut across, mut down) = (vec![0u8; n], vec![0u8; n]);
    for e in st.segs.iter() {
        let (a, b) = p.edge_cells(e);
        let v = if a / p.w == b / p.w { &mut across } else { &mut down };
        v[a] += 1;
        v[b] += 1;
    }
    let (mut two, mut turn) = (0usize, 0usize);
    for c in 0..n {
        if across[c] + down[c] == 2 {
            two += 1;
            turn += (across[c] == 1) as usize;
        }
    }
    turn as f64 / two.max(1) as f64
}

/// Placements rated near the aim that a step looks for before it picks.
pub const NEAR: usize = 8;

/// Placements an Any build (no aim: see `ClassicOpts::any`) rates each step before it picks.
pub const ANY: usize = 30;

/// Points a placement may be further off the aim than the nearest and still be picked for its
/// score.
pub const TOL: f64 = 2.0;

/// In a max build, how far below the best's points per line (as a share of them) a placement may
/// be and still be picked for its score.
pub const WINDOW: f64 = 0.2;

/// The placement to take of those rated, each `(off, score)` (off: how far from the aim, lower
/// better): with `max`, of those within `WINDOW` of the best's (negative) off, else of those
/// within `TOL` of the nearest (or of half a point), the one with the highest score, then the lowest off, then
/// the first.
pub fn choose(rated: &[(f64, f64)], max: bool) -> Option<usize> {
    let m = rated.iter().map(|r| r.0).fold(f64::INFINITY, f64::min);
    let limit = if max { if m < 0.0 { m * (1.0 - WINDOW) } else { m } } else { m.max(0.5) + TOL };
    let mut best: Option<usize> = None;
    for (i, r) in rated.iter().enumerate() {
        if r.0 > limit {
            continue;
        }
        if best.map_or(true, |b| r.1 > rated[b].1 || (r.1 == rated[b].1 && r.0 < rated[b].0)) {
            best = Some(i);
        }
    }
    best
}
