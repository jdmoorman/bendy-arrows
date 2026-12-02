//! Elements: shapes of black tiles and walls (as in the palettes of research/palette-page) that a
//! build puts on whole. A shape is in doubled coordinates, as the mixed palette writes them: a
//! tile at (2x+1, 2y+1), a wall along the top or bottom of a tile at (odd, even) and one along
//! its left or right at (even, odd).

use crate::model::Puzzle;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Element {
    /// Sorted, shifted by even amounts so the smallest x and y are 0 or 1.
    pub els: Vec<(i32, i32)>,
}

impl Element {
    pub fn new(els: Vec<(i32, i32)>) -> Element {
        let mx = els.iter().map(|e| e.0).min().unwrap_or(0) & !1;
        let my = els.iter().map(|e| e.1).min().unwrap_or(0) & !1;
        let mut els: Vec<(i32, i32)> = els.iter().map(|&(x, y)| (x - mx, y - my)).collect();
        els.sort();
        els.dedup();
        Element { els }
    }

    /// The first `[[x,y],…]` in `line` (so a line of the palette search's output will do), or an
    /// error: not found, or a point on a grid corner (even, even).
    pub fn parse(line: &str) -> Result<Element, String> {
        let start = line.find("[[").ok_or_else(|| format!("no [[x,y],…] in {line:?}"))?;
        let end = line[start..].find("]]").ok_or_else(|| format!("no ]] in {line:?}"))? + start;
        let nums: Vec<i32> = line[start..end]
            .split(|ch: char| !(ch.is_ascii_digit() || ch == '-'))
            .filter(|s| !s.is_empty())
            .map(|s| s.parse().map_err(|_| format!("bad number {s:?}")))
            .collect::<Result<_, _>>()?;
        if nums.is_empty() || nums.len() % 2 == 1 {
            return Err(format!("odd count of numbers in {line:?}"));
        }
        let els: Vec<(i32, i32)> = nums.chunks(2).map(|c| (c[0], c[1])).collect();
        if let Some(e) = els.iter().find(|e| e.0 % 2 == 0 && e.1 % 2 == 0) {
            return Err(format!("({}, {}) is a grid corner, not a tile or a wall", e.0, e.1));
        }
        Ok(Element::new(els))
    }

    /// Its tiles.
    pub fn tiles(&self) -> usize {
        self.els.iter().filter(|e| e.0 % 2 != 0 && e.1 % 2 != 0).count()
    }

    /// The element turned and mirrored as allowed (no repeats): with `rotate` its quarter, half
    /// and three-quarter turns; with `reflect` its mirror images (left–right, top–bottom and on
    /// both diagonals); with both, all eight.
    pub fn variants(&self, rotate: bool, reflect: bool) -> Vec<Element> {
        type Map = fn((i32, i32)) -> (i32, i32);
        let mut maps: Vec<Map> = vec![|(x, y)| (x, y)];
        if rotate {
            maps.extend([|(x, y): (i32, i32)| (-y, x), |(x, y): (i32, i32)| (-x, -y), |(x, y): (i32, i32)| (y, -x)] as [Map; 3]);
        }
        if reflect {
            maps.extend([|(x, y): (i32, i32)| (-x, y), |(x, y): (i32, i32)| (x, -y), |(x, y): (i32, i32)| (y, x), |(x, y): (i32, i32)| (-y, -x)] as [Map; 4]);
        }
        let mut out: Vec<Element> = vec![];
        for f in maps {
            let v = Element::new(self.els.iter().map(|&e| f(e)).collect());
            if !out.contains(&v) {
                out.push(v);
            }
        }
        out
    }
}

/// An element at one spot on a board.
#[derive(Clone, Debug)]
pub struct Piece {
    pub tiles: Vec<usize>,
    pub walls: Vec<usize>,
    /// The grid corners its tiles and the ends of its walls are on (row * (w + 1) + column).
    pub points: Vec<usize>,
}

impl Piece {
    /// Whether it shares a grid corner with `o`.
    pub fn touches(&self, o: &Piece) -> bool {
        self.points.iter().any(|x| o.points.contains(x))
    }
}

/// The grid corners the obstacles of `p` are on (as `Piece::points`).
pub fn board_points(p: &Puzzle) -> Vec<bool> {
    let w1 = p.w + 1;
    let mut on = vec![false; w1 * (p.h + 1)];
    for b in p.blocked.iter() {
        let (r, c) = p.rc(b);
        for (pr, pc) in [(r, c), (r, c + 1), (r + 1, c), (r + 1, c + 1)] {
            on[pr * w1 + pc] = true;
        }
    }
    for e in p.walls.iter() {
        let (a, b) = p.edge_cells(e);
        let (r, c) = p.rc(a);
        // Side by side: the wall runs down the right of a; one above the other: along its bottom.
        let ends = if b == a + 1 { [(r, c + 1), (r + 1, c + 1)] } else { [(r + 1, c), (r + 1, c + 1)] };
        for (pr, pc) in ends {
            on[pr * w1 + pc] = true;
        }
    }
    on
}

/// Every spot of every shape on a `p`-sized board, all of it inside (a wall on the frame is not
/// inside).
pub fn placements(p: &Puzzle, shapes: &[Element]) -> Vec<Piece> {
    let (w, h) = (p.w as i32, p.h as i32);
    let w1 = p.w + 1;
    let mut out = vec![];
    for s in shapes {
        for dy in -1..=h {
            for dx in -1..=w {
                let mut piece = Piece { tiles: vec![], walls: vec![], points: vec![] };
                let mut inside = true;
                for &(a, b) in &s.els {
                    let (a, b) = (a + 2 * dx, b + 2 * dy);
                    let cell = |x: i32, y: i32| (x >= 0 && y >= 0 && x < w && y < h).then(|| (y * w + x) as usize);
                    let corner = |x: i32, y: i32| (x / 2) as usize + (y / 2) as usize * w1;
                    match (a % 2 != 0, b % 2 != 0) {
                        (true, true) => match cell((a - 1) / 2, (b - 1) / 2) {
                            Some(c) => {
                                piece.tiles.push(c);
                                piece.points.extend([corner(a - 1, b - 1), corner(a + 1, b - 1), corner(a - 1, b + 1), corner(a + 1, b + 1)]);
                            }
                            None => inside = false,
                        },
                        (horizontal, _) => {
                            // Along the bottom of the tile above, or the right of the tile left of it.
                            let (u, v) = if horizontal { (cell((a - 1) / 2, b / 2 - 1), cell((a - 1) / 2, b / 2)) } else { (cell(a / 2 - 1, (b - 1) / 2), cell(a / 2, (b - 1) / 2)) };
                            match (u, v) {
                                (Some(u), Some(v)) if a >= 0 && b >= 0 => {
                                    piece.walls.push(p.edge_between(u, v).unwrap());
                                    if horizontal {
                                        piece.points.extend([corner(a - 1, b), corner(a + 1, b)]);
                                    } else {
                                        piece.points.extend([corner(a, b - 1), corner(a, b + 1)]);
                                    }
                                }
                                _ => inside = false,
                            }
                        }
                    }
                    if !inside {
                        break;
                    }
                }
                if inside {
                    piece.points.sort();
                    piece.points.dedup();
                    out.push(piece);
                }
            }
        }
    }
    out
}

/// Whether every open tile not yet drawn through has two ways on (an end: one), and the open
/// tiles are in one piece.
pub fn open_ok(p: &Puzzle, done: &[bool], ends: &[usize]) -> bool {
    let links = |c: usize| p.neighbors(c).iter().filter(|&m| !p.blocked.has(m) && p.edge_between(c, m).map_or(false, |e| !p.walls.has(e))).count();
    for c in 0..p.n() {
        if !p.blocked.has(c) && !done[c] && links(c) < if ends.contains(&c) { 1 } else { 2 } {
            return false;
        }
    }
    let open: Vec<usize> = p.open_cells();
    let Some(&first) = open.first() else { return false };
    let mut seen = vec![false; p.n()];
    seen[first] = true;
    let mut stack = vec![first];
    let mut count = 1;
    while let Some(x) = stack.pop() {
        for m in p.neighbors(x).iter() {
            if !p.blocked.has(m) && !seen[m] && !p.walls.has(p.edge_between(x, m).unwrap()) {
                seen[m] = true;
                count += 1;
                stack.push(m);
            }
        }
    }
    count == open.len()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn variants_of_an_l() {
        // Three tiles in an L: four turns, and mirroring adds nothing new.
        let l = Element::parse("[[1,1],[1,3],[3,3]]").unwrap();
        assert_eq!(l.variants(false, false).len(), 1);
        assert_eq!(l.variants(true, false).len(), 4);
        assert_eq!(l.variants(false, true).len(), 4);
        assert_eq!(l.variants(true, true).len(), 4);
        // A wall and a tile at its end (1w1t-0): 8 with both.
        let s = Element::parse("#0 8x8=ok 10x10=ok els=[[1,0],[3,1]]").unwrap();
        assert_eq!(s.variants(true, true).len(), 8);
    }

    #[test]
    fn placements_stay_inside() {
        let p = Puzzle::new(3, 3);
        // One tile: 9 spots; a horizontal wall: 3 columns by 2 inner lines.
        assert_eq!(placements(&p, &[Element::parse("[[1,1]]").unwrap()]).len(), 9);
        assert_eq!(placements(&p, &[Element::parse("[[1,0]]").unwrap()]).len(), 6);
        assert_eq!(placements(&p, &[Element::parse("[[0,1]]").unwrap()]).len(), 6);
        let wt = placements(&p, &[Element::parse("[[1,0],[3,1]]").unwrap()]);
        // The wall's row is 1..=2 (inner lines) and the tile's row is the wall's; columns 0..=1.
        assert_eq!(wt.len(), 4);
        assert!(wt.iter().all(|x| x.tiles.len() == 1 && x.walls.len() == 1 && x.points.len() == 5));
    }
}
