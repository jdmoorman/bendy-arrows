//! The builders for the editor's Magic, built for wasm32 (see src/builder-wasm.ts). Plain
//! exports, no bindings: the page writes a request into memory from `alloc`, calls `build`, and
//! reads the reply (its length returned, at `reply`).
//!
//! Request: `oneshot|classic TARGET PLACE SEED W H [CODE] [max=CRITERION]`, with TARGET a
//! difficulty, a points range `LO-HI` or `any` (no aim: see `ClassicOpts::any`), CODE the board
//! to build on (its walls and black tiles stay, and its ends), CRITERION what each step makes the
//! most of (Magic's "Then maximize"). Reply: `CODE DIFFICULTY POINTS`, `none` (the seed makes no
//! puzzle) or `error MESSAGE`. The same options as `ba oneshot` and `ba classic` with their
//! defaults, so the same puzzles as those.
//!
//! Or `check CODE`: whether Magic can build on that board (`board::board_problem`, run before
//! builds are offered). Reply: `ok` or `problem MESSAGE`.

use crate::board::{board_problem, BUDGET};
use crate::classic::{classic, ClassicOpts, Score};
use crate::codec;
use crate::difficulty::Difficulty;
use crate::prefer::Prefer;
use crate::oneshot::{aims_top, one_shot, parse_range, Fixed, OneOpts, Place};
use std::cell::RefCell;

thread_local! {
    static REPLY: RefCell<String> = const { RefCell::new(String::new()) };
}

/// Room for a request of `len` bytes (the page frees it with `free`).
#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len);
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// # Safety
/// `ptr` and `len` as `alloc` gave them.
#[no_mangle]
pub unsafe extern "C" fn free(ptr: *mut u8, len: usize) {
    drop(Vec::from_raw_parts(ptr, 0, len));
}

/// Where the last reply is.
#[no_mangle]
pub extern "C" fn reply() -> *const u8 {
    REPLY.with(|r| r.borrow().as_ptr())
}

/// Build the request at `ptr`; the reply's length.
///
/// # Safety
/// `ptr` holds `len` bytes of UTF-8.
#[no_mangle]
pub unsafe extern "C" fn build(ptr: *const u8, len: usize) -> usize {
    let req = std::str::from_utf8(std::slice::from_raw_parts(ptr, len)).unwrap_or("");
    let out = run(req).unwrap_or_else(|e| format!("error {e}"));
    REPLY.with(|r| {
        *r.borrow_mut() = out;
        r.borrow().len()
    })
}

fn run(req: &str) -> Result<String, String> {
    let words: Vec<&str> = req.split_whitespace().collect();
    if let ["check", code] = words.as_slice() {
        return Ok(match board_problem(&codec::decode(code)?, false, BUDGET) {
            Some(problem) => format!("problem {problem}"),
            None => "ok".into(),
        });
    }
    let [kind, target, place, seed, w, h, rest @ ..] = words.as_slice() else {
        return Err(format!("bad request: {req}"));
    };
    // A difficulty, or a points range (the difficulty then only names it).
    let any = *target == "any";
    let range = if target.contains('-') { Some(parse_range(target).ok_or("bad points range")?) } else { None };
    let target = match range {
        _ if any => Difficulty::Easy,
        Some(_) => Difficulty::Easy,
        None => Difficulty::parse(target).ok_or("bad difficulty")?,
    };
    let place = match *place {
        "black" => Place::Black,
        "walls" => Place::Walls,
        "both" => Place::Both,
        _ => return Err("bad place".into()),
    };
    let num = |s: &str| s.parse::<u64>().map_err(|_| format!("bad number: {s}"));
    let seed = num(seed)?;
    let prefer = match rest.iter().find_map(|w| w.strip_prefix("max=")) {
        Some(c) => Some(Prefer::parse(c).ok_or("bad criterion")?),
        None => None,
    };
    let template = match rest.iter().find(|w| !w.starts_with("max=")) {
        Some(code) => Some(codec::decode(code)?),
        None => None,
    };
    let (w, h) = match &template {
        Some(p) => (p.w, p.h),
        None => (num(w)? as usize, num(h)? as usize),
    };
    let fixed = template.as_ref().map(|p| Fixed::new(p, false));
    let ends = template.map(|p| p.endpoints).unwrap_or_default();
    let aim_top = aims_top(target, range);
    // With walls, hard and up build at full strength; easier, nearest the target's share (both
    // then tune the walls).
    let max = !any && aim_top && matches!(place, Place::Walls | Place::Both);
    let built = match *kind {
        "oneshot" => one_shot(
            &OneOpts { w, h, target, range, place, aim_top, overshoot: 1.0, cap: false, marginal: false, move_budget: 300, pair_budget: 25, fixed, ends, prefer, any },
            seed,
        )
        .map(|r| (r.puzzle, r.tier, r.points)),
        "classic" => classic(
            &ClassicOpts {
                w,
                h,
                target,
                range,
                place,
                aim_top,
                overshoot: 1.0,
                pair_budget: 25,
                max,
                sample: 30,
                score: if max { Score::Marginal } else { Score::Total },
                move_budget: 300,
                fixed,
                ends,
                prefer,
                any,
                elements: None,
            },
            seed,
        )
        .map(|r| (r.puzzle, r.tier, r.points)),
        _ => return Err(format!("bad builder: {kind}")),
    };
    Ok(match built {
        Some((p, tier, points)) => format!("{} {} {}", codec::encode(&p, 0), tier.name(), points),
        None => "none".into(),
    })
}
