//! Share codes, as src/codec.ts (format 0.7; 0.6 is read too).

use crate::model::{Puzzle, MAX_SIZE};

const VERSION_BYTE: u8 = 7;
const OLD_VERSION_BYTE: u8 = 6;
const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

fn bits_for(count: usize) -> usize {
    let mut b = 0;
    while (1usize << b) < count {
        b += 1;
    }
    b.max(1)
}

struct BitWriter {
    bits: Vec<u8>,
}

impl BitWriter {
    fn write(&mut self, v: usize, width: usize) {
        for i in (0..width).rev() {
            self.bits.push(((v >> i) & 1) as u8);
        }
    }
    fn gamma(&mut self, v: usize) {
        let width = usize::BITS as usize - v.leading_zeros() as usize;
        self.write(0, width - 1);
        self.write(v, width);
    }
    fn bytes(&self) -> Vec<u8> {
        self.bits
            .chunks(8)
            .map(|ch| {
                let mut b = 0u8;
                for j in 0..8 {
                    b = (b << 1) | ch.get(j).copied().unwrap_or(0);
                }
                b
            })
            .collect()
    }
}

/// The puzzle's code, carrying a difficulty (1–4) if given (0 for none).
pub fn encode(p: &Puzzle, difficulty: u8) -> String {
    let n = p.n();
    let mut positions = p.blocked.sorted();
    positions.extend(p.walls.sorted().into_iter().map(|w| n + w));
    let gaps: Vec<usize> = positions.iter().enumerate().map(|(i, &pos)| pos - if i > 0 { positions[i - 1] + 1 } else { 0 }).collect();
    let mut k = 0;
    let mut best = usize::MAX;
    for t in 0..8 {
        let bits: usize = gaps.iter().map(|&g| (g >> t) + 1 + t).sum();
        if bits < best {
            k = t;
            best = bits;
        }
    }
    let mut out = BitWriter { bits: Vec::new() };
    out.write(difficulty as usize, 3);
    out.write(p.w - 1, 5);
    out.write(p.h - 1, 5);
    let ends: Vec<usize> = p.endpoints.iter().take(2).copied().collect();
    out.write(if ends.len() == 2 && p.one_shot { 3 } else { ends.len() }, 2);
    let pb = bits_for(p.port_count());
    for &e in &ends {
        out.write(e, pb);
    }
    out.write(k, 3);
    out.gamma(positions.len() + 1);
    for &g in &gaps {
        for _ in 0..(g >> k) {
            out.write(1, 1);
        }
        out.write(0, 1);
        out.write(g & ((1 << k) - 1), k);
    }
    let mut bytes = vec![VERSION_BYTE];
    bytes.extend(out.bytes());
    to_base64url(&bytes)
}

fn to_base64url(bytes: &[u8]) -> String {
    let mut s = String::new();
    for ch in bytes.chunks(3) {
        let b = [ch[0], *ch.get(1).unwrap_or(&0), *ch.get(2).unwrap_or(&0)];
        let v = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        let chars = ch.len() + 1;
        for i in 0..chars {
            s.push(ALPHABET[((v >> (18 - 6 * i)) & 63) as usize] as char);
        }
    }
    s
}

fn from_base64url(s: &str) -> Result<Vec<u8>, String> {
    let mut vals = Vec::new();
    for ch in s.bytes() {
        if ch.is_ascii_whitespace() {
            continue;
        }
        let v = match ch {
            b'A'..=b'Z' => ch - b'A',
            b'a'..=b'z' => ch - b'a' + 26,
            b'0'..=b'9' => ch - b'0' + 52,
            b'-' | b'+' => 62,
            b'_' | b'/' => 63,
            b'=' => continue,
            _ => return Err("Puzzle code has a character that isn't allowed.".into()),
        };
        vals.push(v as u32);
    }
    let mut out = Vec::new();
    for ch in vals.chunks(4) {
        let mut v = 0u32;
        for i in 0..4 {
            v = (v << 6) | ch.get(i).copied().unwrap_or(0);
        }
        let n = ch.len() * 6 / 8;
        for i in 0..n {
            out.push((v >> (16 - 8 * i)) as u8);
        }
    }
    Ok(out)
}

struct BitReader<'a> {
    data: &'a [u8],
    pos: usize,
}

impl BitReader<'_> {
    fn read(&mut self, width: usize) -> Result<usize, String> {
        let mut v = 0usize;
        for _ in 0..width {
            if self.pos >= self.data.len() * 8 {
                return Err("Puzzle code is truncated.".into());
            }
            v = (v << 1) | ((self.data[self.pos >> 3] >> (7 - (self.pos & 7))) & 1) as usize;
            self.pos += 1;
        }
        Ok(v)
    }
    fn gamma(&mut self) -> Result<usize, String> {
        let mut zeros = 0;
        while self.read(1)? == 0 {
            zeros += 1;
            if zeros > 30 {
                return Err("Puzzle code is corrupt.".into());
            }
        }
        Ok((1 << zeros) | self.read(zeros)?)
    }
}

/// The puzzle and the difficulty its code carries (0 for none).
pub fn decode_with_difficulty(code: &str) -> Result<(Puzzle, u8), String> {
    let bytes = from_base64url(code.trim())?;
    if bytes.is_empty() {
        return Err("Puzzle code is too short.".into());
    }
    if bytes[0] != VERSION_BYTE && bytes[0] != OLD_VERSION_BYTE {
        return Err(format!("Unsupported puzzle format 0.{}.", bytes[0]));
    }
    let mut r = BitReader { data: &bytes, pos: 8 };
    let d = if bytes[0] == VERSION_BYTE { r.read(3)? } else { 0 };
    if d > 4 {
        return Err("Puzzle code has an unknown difficulty.".into());
    }
    let w = r.read(5)? + 1;
    let h = r.read(5)? + 1;
    if w > MAX_SIZE || h > MAX_SIZE {
        return Err("Puzzle is too big.".into());
    }
    let mut p = Puzzle::new(w, h);
    let n = p.n();
    let total = n + p.edge_count();
    let mut n_end = r.read(2)?;
    if n_end == 3 {
        p.one_shot = true;
        n_end = 2;
    }
    let pb = bits_for(p.port_count());
    for _ in 0..n_end {
        let v = r.read(pb)?;
        if v >= p.port_count() {
            return Err("Puzzle code has an end outside the frame.".into());
        }
        p.endpoints.push(v);
    }
    let k = r.read(3)?;
    let count = r.gamma()? - 1;
    if count > total {
        return Err("Puzzle code has too many obstacles.".into());
    }
    let mut pos: isize = -1;
    for _ in 0..count {
        let mut q = 0usize;
        while r.read(1)? == 1 {
            q += 1;
            if q > total {
                return Err("Puzzle code is corrupt.".into());
            }
        }
        pos += ((q << k) | r.read(k)?) as isize + 1;
        let u = pos as usize;
        if u >= total {
            return Err("Puzzle code has an obstacle outside the board.".into());
        }
        if u < n {
            p.blocked.insert(u);
        } else {
            p.walls.insert(u - n);
        }
    }
    Ok((p, d as u8))
}

pub fn decode(code: &str) -> Result<Puzzle, String> {
    decode_with_difficulty(code).map(|x| x.0)
}

/// A code, with a leading `#p=` (or a URL fragment holding one) stripped.
pub fn code_in(s: &str) -> Option<&str> {
    let s = s.trim();
    let start = s.find("#p=").map(|i| i + 3).unwrap_or(0);
    let rest = &s[start..];
    let end = rest.find(|c: char| !(c.is_ascii_alphanumeric() || c == '-' || c == '_')).unwrap_or(rest.len());
    if end == 0 {
        None
    } else {
        Some(&rest[..end])
    }
}
