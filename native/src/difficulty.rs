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

pub fn rate_difficulty(p: &Puzzle) -> Difficulty {
    difficulty_of(&difficulty_points(p, None, &Opts::default()))
}
