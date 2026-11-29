//! A picker for level packs, after research/offset-symmetry/pick.test.ts (without the
//! mirror echo, so it works on any finds): filters by looks and hints, scores, keeps the best
//! of each family of cousins, and takes turns between sizes.

use crate::logic::journey;
use crate::model::{level_key, orient_tail, tall, transforms, FxSet, Puzzle, Transform};
use crate::solver::{solve, SolveOpts, Status};

pub struct PickOpts {
    pub count: usize,
    pub max_walls: usize,
    pub max_density: f64,
    pub min_hints: usize,
    /// Black tiles (and walls) two boards may differ by and still be cousins.
    pub cousin: usize,
    pub one_shot: bool,
}

/// A board's clues (black tiles, and walls as the tiles they part), size and ends.
#[derive(Clone)]
struct Board {
    clues: Vec<u64>,
    size: (usize, usize),
    ends: Vec<usize>,
}

fn board_of(q: &Puzzle) -> Board {
    let mut clues: Vec<u64> = q.blocked.iter().map(|c| c as u64).collect();
    for e in q.walls.iter() {
        let (a, b) = q.edge_cells(e);
        clues.push(1 << 40 | (a.min(b) as u64) << 20 | a.max(b) as u64);
    }
    clues.sort_unstable();
    let mut ends = q.endpoints.clone();
    ends.sort_unstable();
    Board { clues, size: (q.w, q.h), ends }
}

/// A board every way round: as it is, then turned and mirrored.
fn turns_of(q: &Puzzle) -> Vec<Board> {
    use Transform::*;
    let ts: [&[Transform]; 8] = [&[], &[RotateRight], &[RotateRight, RotateRight], &[RotateLeft], &[FlipH], &[FlipV], &[RotateRight, FlipH], &[RotateLeft, FlipH]];
    ts.iter().map(|t| board_of(&transforms(q, t))).collect()
}

fn shared(a: &[u64], b: &[u64]) -> usize {
    let (mut i, mut j, mut n) = (0, 0, 0);
    while i < a.len() && j < b.len() {
        match a[i].cmp(&b[j]) {
            std::cmp::Ordering::Less => i += 1,
            std::cmp::Ordering::Greater => j += 1,
            std::cmp::Ordering::Equal => {
                n += 1;
                i += 1;
                j += 1;
            }
        }
    }
    n
}

pub struct Cand {
    pub code: String,
    pub size: (usize, usize),
    pub hints: usize,
    pub score: f64,
    pub facts: String,
    turns: Vec<Board>,
}

/// Corners per line: no cost from 0.52 to 0.62, growing outside.
fn corner_cost(rate: f64) -> f64 {
    (rate - 0.62).max(0.52 - rate).max(0.0)
}

/// A find rated and scored, or None if it doesn't pass the filters.
pub fn candidate(p: &Puzzle, o: &PickOpts) -> Option<Cand> {
    let mut p = p.clone();
    if o.one_shot {
        p.one_shot = true;
    }
    if p.walls.len() > o.max_walls {
        return None;
    }
    let density = (p.blocked.len() + p.walls.len()) as f64 / p.n() as f64;
    if density > o.max_density {
        return None;
    }
    let r = solve(&p, &SolveOpts::default());
    if r.status != Status::Unique {
        return None;
    }
    let j = journey(&p);
    if !j.solved || j.steps.len() < o.min_hints {
        return None;
    }
    let mut path = vec![false; p.edge_count()];
    for &e in &r.solutions[0] {
        path[e] = true;
    }
    let lines = r.solutions[0].len();
    let mut corners = 0;
    for c in 0..p.n() {
        let ns: Vec<usize> = p.neighbors(c).iter().filter(|&n| p.edge_between(c, n).is_some_and(|e| path[e])).collect();
        if ns.len() == 2 {
            let (a, b) = (p.rc(ns[0]), p.rc(ns[1]));
            if a.0 != b.0 && a.1 != b.1 {
                corners += 1;
            }
        }
    }
    let rate = corners as f64 / lines as f64;
    // Black tiles that touch: side by side counts fully, corner to corner half.
    let touching: f64 = p
        .blocked
        .iter()
        .map(|c| {
            if p.neighbors(c).iter().any(|n| p.blocked.has(n)) {
                return 1.0;
            }
            let (r, col) = (p.rc(c).0 as isize, p.rc(c).1 as isize);
            let diag = [(-1, -1), (-1, 1), (1, -1), (1, 1)].iter().any(|&(dr, dc)| {
                let (rr, cc) = (r + dr, col + dc);
                rr >= 0 && cc >= 0 && (rr as usize) < p.h && (cc as usize) < p.w && p.blocked.has(rr as usize * p.w + cc as usize)
            });
            if diag {
                0.5
            } else {
                0.0
            }
        })
        .sum();
    let parts = [
        ("hints", j.steps.len().min(8) as f64),
        ("corners", -20.0 * corner_cost(rate)),
        ("density", -10.0 * density),
        ("walls", -0.5 * p.walls.len() as f64),
        ("touch", if p.blocked.is_empty() { 0.0 } else { 1.5 * touching / p.blocked.len() as f64 }),
    ];
    let score: f64 = parts.iter().map(|x| x.1).sum();
    let q = orient_tail(&tall(&p));
    let steps: Vec<String> = j.steps.iter().map(|s| s.area.map_or(s.rule.name().to_string(), |a| a.to_string())).collect();
    let shown: Vec<String> = parts.iter().filter(|x| x.1 != 0.0).map(|x| format!("{} {:.1}", x.0, x.1)).collect();
    Some(Cand {
        code: crate::codec::encode(&q, 0),
        size: (q.w, q.h),
        hints: j.steps.len(),
        score,
        facts: format!(
            "{}×{} · {} hints ({}) · corners {:.2} · {} black {} walls · score {:.1} = {}",
            q.w,
            q.h,
            j.steps.len(),
            steps.join(" "),
            rate,
            p.blocked.len(),
            p.walls.len(),
            score,
            shown.join(" + ")
        ),
        turns: turns_of(&q),
    })
}

/// Same-size cousins: most clues shared, and a few moved (or more, if the ends are the same).
fn near(a: &Board, b: &Board, cousin: usize) -> bool {
    if a.size != b.size {
        return false;
    }
    let s = shared(&a.clues, &b.clues);
    let diff = a.clues.len() + b.clues.len() - 2 * s;
    2 * s >= a.clues.len().max(b.clues.len()) && (diff <= cousin || (a.ends == b.ends && diff <= 8))
}

/// The picks from rated candidates: best of each family (none with a family member in `taken`),
/// best first taking turns between sizes, then listed by hints.
pub fn pick(cands: Vec<Cand>, taken: &[Puzzle], o: &PickOpts) -> (usize, Vec<Cand>) {
    let packed: Vec<Vec<Board>> = taken.iter().map(turns_of).collect();
    let n = cands.len();
    let all: Vec<&Vec<Board>> = cands.iter().map(|c| &c.turns).chain(packed.iter()).collect();
    let mut parent: Vec<usize> = (0..all.len()).collect();
    fn root(parent: &mut [usize], i: usize) -> usize {
        let mut r = i;
        while parent[r] != r {
            r = parent[r];
        }
        let mut i = i;
        while parent[i] != r {
            let next = parent[i];
            parent[i] = r;
            i = next;
        }
        r
    }
    for a in 0..all.len() {
        for b in a + 1..all.len() {
            if all[b].iter().any(|t| near(&all[a][0], t, o.cousin)) {
                let (ra, rb) = (root(&mut parent, a), root(&mut parent, b));
                parent[ra] = rb;
            }
        }
    }
    let in_pack: FxSet<usize> = (n..all.len()).map(|i| root(&mut parent, i)).collect();
    let mut best: crate::model::FxMap<usize, usize> = Default::default();
    for i in 0..n {
        let r = root(&mut parent, i);
        if in_pack.contains(&r) {
            continue;
        }
        let e = best.entry(r).or_insert(i);
        if cands[*e].score < cands[i].score {
            *e = i;
        }
    }
    let mut families: Vec<usize> = best.into_values().collect();
    families.sort_by(|&a, &b| cands[b].score.total_cmp(&cands[a].score).then(a.cmp(&b)));
    let nfam = families.len();
    let mut by_size: Vec<((usize, usize), std::collections::VecDeque<usize>)> = vec![];
    for i in families {
        match by_size.iter_mut().find(|s| s.0 == cands[i].size) {
            Some(s) => s.1.push_back(i),
            None => by_size.push((cands[i].size, [i].into())),
        }
    }
    let mut picks: Vec<usize> = vec![];
    while picks.len() < o.count && by_size.iter().any(|s| !s.1.is_empty()) {
        by_size.sort_by(|a, b| {
            let s = |x: &std::collections::VecDeque<usize>| x.front().map_or(-99.0, |&i| cands[i].score);
            s(&b.1).total_cmp(&s(&a.1))
        });
        for s in by_size.iter_mut() {
            if let Some(i) = s.1.pop_front() {
                if picks.len() < o.count {
                    picks.push(i);
                }
            }
        }
    }
    picks.sort_by(|&a, &b| cands[a].hints.cmp(&cands[b].hints).then(cands[a].code.len().cmp(&cands[b].code.len())));
    let keep: FxSet<usize> = picks.iter().copied().collect();
    let mut out: Vec<Option<Cand>> = cands.into_iter().enumerate().map(|(i, c)| keep.contains(&i).then_some(c)).collect();
    (nfam, picks.iter().map(|&i| out[i].take().unwrap()).collect())
}

/// Level keys, to skip repeats and taken levels.
pub fn key(p: &Puzzle) -> String {
    level_key(p)
}
