//! Difficulty points, as src/difficulty.ts.

use crate::logic::{apply, find_hint, find_stroke_hint, stroke_from, Ded, Hint, LogicState, Opts, Rule, HINT_ORDER, STROKE_HINT_ORDER};
use crate::model::Puzzle;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Difficulty {
    Easy,
    Medium,
    Hard,
    VeryHard,
}

pub const DIFFICULTIES: [Difficulty; 4] = [Difficulty::Easy, Difficulty::Medium, Difficulty::Hard, Difficulty::VeryHard];

impl Difficulty {
    pub fn name(self) -> &'static str {
        match self {
            Difficulty::Easy => "easy",
            Difficulty::Medium => "medium",
            Difficulty::Hard => "hard",
            Difficulty::VeryHard => "veryhard",
        }
    }
    pub fn parse(s: &str) -> Option<Difficulty> {
        DIFFICULTIES.iter().copied().find(|d| d.name() == s)
    }
    /// 1 (easy) to 4 (very hard), as share codes carry it.
    pub fn level(self) -> u8 {
        self as u8 + 1
    }
}

#[derive(Clone, Copy, Debug)]
pub struct HintCount {
    pub points: u32,
    pub stuck: bool,
    pub lines: usize,
    /// Hints by the rules worth points, as `prefer::rule_slot` counts them.
    pub uses: [u32; 6],
}

pub fn difficulty_of(h: &HintCount) -> Difficulty {
    if h.stuck || h.points > 39 {
        Difficulty::VeryHard
    } else if h.points > 11 {
        Difficulty::Hard
    } else if h.points > 1 {
        Difficulty::Medium
    } else {
        Difficulty::Easy
    }
}

pub fn hint_points(d: &Ded) -> u32 {
    match d.rule {
        Rule::NoSeal | Rule::Bottlenecks => 1,
        Rule::LoopDodge => 2,
        Rule::Trial => 4,
        // An area of up to 7 tiles 2, a bigger one 4, and 2 more for drawing a second line.
        Rule::Balance => (if d.cells.as_ref().map_or(0, |c| c.len()) <= 7 { 2 } else { 4 }) + if d.segs.len() >= 2 { 2 } else { 0 },
        _ => 0,
    }
}

pub fn difficulty_points(p: &Puzzle, rules: Option<&[Rule]>, opts: &Opts) -> HintCount {
    hint_run(p, rules, opts).0
}

/// `difficulty_points`, with the lines and X marks the hints got to.
pub fn hint_run(p: &Puzzle, rules: Option<&[Rule]>, opts: &Opts) -> (HintCount, LogicState) {
    hint_run_with(p, rules, opts, &mut |_| {})
}

/// `hint_run`, showing each deduction to `seen` in the order the hints take them.
pub fn hint_run_with(p: &Puzzle, rules: Option<&[Rule]>, opts: &Opts, seen: &mut dyn FnMut(&Ded)) -> (HintCount, LogicState) {
    let one = p.is_one_shot();
    let order: Vec<Rule> = match rules {
        Some(r) => r.to_vec(),
        None if one => STROKE_HINT_ORDER.to_vec(),
        None => HINT_ORDER.to_vec(),
    };
    let cheap: Vec<Rule> = order.iter().copied().filter(|&r| r != Rule::Balance && r != Rule::Trial).collect();
    let mut st = LogicState::default();
    let mut points = 0;
    let mut uses = [0u32; 6];
    for _ in 0..=4 * p.edge_count() {
        let h;
        if one {
            let (tiles, lines) = stroke_from(p, &st.segs);
            let head = *tiles.last().unwrap();
            let mut x = find_stroke_hint(p, &lines, head, opts, &cheap, &st.xs);
            if matches!(x, Hint::None) {
                x = find_stroke_hint(p, &lines, head, opts, &order, &st.xs);
            }
            if let Hint::Deduction(d) = &x {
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
            h = x;
        } else {
            let mut x = find_hint(p, &st, &cheap, opts);
            if matches!(x, Hint::None) {
                x = find_hint(p, &st, &order, opts);
            }
            if let Hint::Deduction(d) = &x {
                st = apply(&st, &d.segs, &d.xs);
            }
            h = x;
        }
        match h {
            Hint::Solved => return (HintCount { points, stuck: false, lines: st.segs.len(), uses }, st),
            Hint::Deduction(d) => {
                seen(&d);
                points += hint_points(&d);
                if let Some(i) = crate::prefer::rule_slot(&d) {
                    uses[i] += 1;
                }
            }
            _ => return (HintCount { points, stuck: true, lines: st.segs.len(), uses }, st),
        }
    }
    (HintCount { points, stuck: true, lines: st.segs.len(), uses }, st)
}

/// What the hints give away for nothing (deductions worth no points): the lines drawn before
/// the first hint worth points, the longest straight run of lines that free hints draw, and the
/// longest tunnel of them: a chain, bends and all, through tiles with only two ways out.
pub struct Free {
    pub opening: usize,
    pub straight: usize,
    pub tunnel: usize,
}

pub fn free_lines(p: &Puzzle) -> Free {
    let mut free = vec![false; p.edge_count()];
    let (mut opening, mut paid) = (0, false);
    hint_run_with(p, None, &Opts::default(), &mut |d| {
        if hint_points(d) > 0 {
            paid = true;
        } else {
            for &e in &d.segs {
                free[e] = true;
            }
            if !paid {
                opening += d.segs.len();
            }
        }
    });
    // A run goes on from a free line to the next one in line with it.
    let next = |e: usize| {
        let (a, b) = p.edge_cells(e);
        let (ra, rb) = (p.rc(a), p.rc(b));
        let on = if ra.0 == rb.0 { rb.1 + 1 < p.w } else { rb.0 + 1 < p.h };
        if on { p.edge_between(b, 2 * b - a) } else { None }
    };
    let mut straight = 0;
    for e in 0..p.edge_count() {
        if !free[e] {
            continue;
        }
        let (mut n, mut f) = (1, e);
        while let Some(g) = next(f).filter(|&g| free[g]) {
            n += 1;
            f = g;
        }
        straight = straight.max(n);
    }
    // The longest free tunnel: free lines between hemmed-in tiles, joined end to end, bends and
    // all (the path's lines meet two to a tile, so they make simple chains).
    // Only tunnel lines count: lines between tiles that walls, black tiles and the board's edge
    // leave with just two ways out.
    let exits = |c: usize| p.cell_edges(c).iter().filter(|&g| !p.walls.has(g) && { let (a, b) = p.edge_cells(g); !p.blocked.has(if a == c { b } else { a }) }).count();
    let free: Vec<bool> = (0..p.edge_count()).map(|e| free[e] && { let (a, b) = p.edge_cells(e); exits(a) <= 2 && exits(b) <= 2 }).collect();
    let mut seen = vec![false; p.edge_count()];
    let mut tunnel = 0;
    for e in 0..p.edge_count() {
        if !free[e] || seen[e] {
            continue;
        }
        let (mut n, mut stack) = (0, vec![e]);
        seen[e] = true;
        while let Some(f) = stack.pop() {
            n += 1;
            let (a, b) = p.edge_cells(f);
            for c in [a, b] {
                for g in p.cell_edges(c).iter() {
                    if free[g] && !seen[g] {
                        seen[g] = true;
                        stack.push(g);
                    }
                }
            }
        }
        tunnel = tunnel.max(n);
    }
    Free { opening, straight, tunnel }
}

pub fn rate_difficulty(p: &Puzzle) -> Difficulty {
    difficulty_of(&difficulty_points(p, None, &Opts::default()))
}
