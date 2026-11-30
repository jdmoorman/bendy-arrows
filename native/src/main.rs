//! `ba`: native solver, rater and generators for Bendy Arrows.

mod classic;
mod codec;
mod difficulty;
mod generator;
mod logic;
mod model;
mod oneshot;
mod pick;
mod pool;
mod rules;
mod solver;
mod strokes;

use std::io::{BufRead, Write};

fn usage() -> ! {
    eprintln!(
        "usage: ba <command> [options]

  rate [codes…]        rate puzzle codes (or one per line on stdin), as JSON lines:
                       solve status, difficulty points, journey, search metrics
  gen                  generate puzzles as generator.ts does (the editor's generator)
      --size WxH       board size (default 7x7)
      --count N        how many puzzles (default: until stopped)
      --clues mixed|walls|tiles
      --difficulty easy,medium,hard,veryhard
      --minimal        take away every clue not needed
      --max-obstacles N
      --seed N         first seed (each puzzle uses the next)
      --out FILE       append each result as it is found (default: stdout)

  strokes              build single strokes wall by wall (research/stroke-gen)
      --size WxH       one size (default: tall sizes of 40 to 81 tiles, by seed)
      --black X        black tile share (default: 0, 0, .03 or .06 by seed)
      --greedy | --random  how walls are chosen (default: mostly greedy, by seed)
      --count, --seed, --out as gen
  tile-strokes         generated black-tiles-only puzzles that draw in one stroke
      --min N --max N  widths and heights (default 4 to 8)
      --count, --seed, --out as gen
  oneshot              one-shots built up hint by hint from the tail (no hidden path)
      --size WxH       (default 7x7)
      --difficulty easy|medium|hard|veryhard  (default easy)
      --place black|walls|both|grow  (default black)
      --fill A-B       growing: share of the board to open (default 0.8-1)
      --aim top|random points to aim for: the top of the band, or random within it
                       (default top for hard and very hard, random otherwise)
      --per-line X     hints expected per line left (default 1)
      --lumpy          ask for 0-point or the dearest hints, not costs either side of the aim
      --stepwise       judge placements by the next hint alone (default: rate the whole
                       board until the hints stop, against the target's share)
      --overshoot X    aim X times the target at the start, easing to it by the end (default 1)
      --pair-budget N  pairs tried each step until N let the stroke draw further (default 25)
      --marginal       with walls (--place walls|both): each step the placement gaining the most
                       points per tile gained, then walls taken off, put on or moved until the
                       points are in the band
      --move-budget N  as classic (default 300)
      --cap            turn down placements taking the points past the band (only the finished
                       board must be in it otherwise)
      --count, --seed, --out as gen
  classic              classic puzzles built up hint by hint from an empty board (no hidden path)
      --size WxH       (default 7x7)
      --difficulty easy|medium|hard|veryhard  (default easy)
      --place black|walls|both  (default both)
      --aim top|random as oneshot
      --overshoot X    as oneshot (default 1)
      --pair-budget N  pairs tried when no single clue draws further (default 25)
      --build share|max  share: each clue nearest the target's share of points (default
                       with black tiles only);
                       max: the dearest of --sample N clues that draw further (default 30),
                       then walls taken off, put on or moved until it's in the band (default
                       with walls)
      --score total|density|marginal  max: what to take the most of: the board's points, points
                       per line drawn, or points gained per line gained (default marginal with
                       walls, which tuning needs, else total)
      --move-budget N  wall moves tried in a tuning round when no single wall helps (default 300)
      --count, --seed, --out as gen
  show [codes…]        draw puzzles as text: ### black tiles, | and --- walls, arrows the ends
                       (the entrance pointing in, the exit out)
  steps [codes…]       a one-shot's points along the stroke: each hint costing points,
                       as [tiles drawn before it, rule, points]
  pick [files…]        pick a pack from finds (codes, one per line, or on stdin)
      --count N        how many (default 50)
      --max-walls N    (default 4)    --max-density X (default 0.2)
      --min-hints N    (default 3)    --cousin N      (default 4)
      --one-shot       rate them as one-shots
      --taken FILES    comma-separated lists of levels whose families are skipped
      --out FILE

  every command takes --threads N (default: all cores)"
    );
    std::process::exit(2);
}

pub struct Args {
    pub cmd: String,
    pub flags: Vec<(String, String)>,
    pub rest: Vec<String>,
}

impl Args {
    fn parse() -> Args {
        let mut it = std::env::args().skip(1);
        let cmd = it.next().unwrap_or_else(|| usage());
        let mut flags = Vec::new();
        let mut rest = Vec::new();
        let args: Vec<String> = it.collect();
        let mut i = 0;
        while i < args.len() {
            let a = &args[i];
            if let Some(name) = a.strip_prefix("--") {
                let takes = i + 1 < args.len() && !args[i + 1].starts_with("--");
                let boolean = matches!(name, "minimal" | "one-shot" | "greedy" | "random");
                if takes && !boolean {
                    flags.push((name.to_string(), args[i + 1].clone()));
                    i += 2;
                } else {
                    flags.push((name.to_string(), String::new()));
                    i += 1;
                }
            } else {
                rest.push(a.clone());
                i += 1;
            }
        }
        Args { cmd, flags, rest }
    }
    pub fn get(&self, name: &str) -> Option<&str> {
        self.flags.iter().rev().find(|f| f.0 == name).map(|f| f.1.as_str())
    }
    pub fn has(&self, name: &str) -> bool {
        self.flags.iter().any(|f| f.0 == name)
    }
    pub fn num<T: std::str::FromStr>(&self, name: &str) -> Option<T> {
        self.get(name).map(|v| v.parse().unwrap_or_else(|_| {
            eprintln!("--{name}: not a number: {v}");
            std::process::exit(2)
        }))
    }
    pub fn size(&self, default: (usize, usize)) -> (usize, usize) {
        match self.get("size") {
            None => default,
            Some(s) => {
                let (w, h) = s.split_once('x').unwrap_or((s, s));
                (w.parse().unwrap_or_else(|_| usage()), h.parse().unwrap_or_else(|_| usage()))
            }
        }
    }
    pub fn threads(&self) -> usize {
        self.num("threads").unwrap_or_else(|| std::thread::available_parallelism().map_or(1, |n| n.get())).max(1)
    }
}

/// Writes whole lines to a file (appending) or stdout, one at a time across threads.
pub struct Sink(std::sync::Mutex<Box<dyn Write + Send>>);

impl Sink {
    pub fn new(path: Option<&str>) -> Sink {
        let w: Box<dyn Write + Send> = match path {
            None => Box::new(std::io::stdout()),
            Some(p) => {
                if let Some(dir) = std::path::Path::new(p).parent() {
                    let _ = std::fs::create_dir_all(dir);
                }
                Box::new(std::fs::OpenOptions::new().create(true).append(true).open(p).unwrap_or_else(|e| {
                    eprintln!("can't open {p}: {e}");
                    std::process::exit(1)
                }))
            }
        };
        Sink(std::sync::Mutex::new(w))
    }
    pub fn line(&self, s: &str) {
        let mut w = self.0.lock().unwrap();
        let _ = writeln!(w, "{s}");
        let _ = w.flush();
    }
}

pub fn json_str(s: &str) -> String {
    let mut out = String::from("\"");
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn rate_line(code: &str) -> String {
    let p = match codec::decode(code) {
        Ok(p) => p,
        Err(e) => return format!("{{\"code\":{},\"error\":{}}}", json_str(code), json_str(&e)),
    };
    let r = solver::solve(&p, &solver::SolveOpts::default());
    let dp = difficulty::difficulty_points(&p, None, &logic::Opts::default());
    let j = logic::journey(&p);
    let steps: Vec<String> = j
        .steps
        .iter()
        .map(|s| match s.area {
            Some(a) => format!("\"{}:{}\"", s.rule.name(), a),
            None => format!("\"{}\"", s.rule.name()),
        })
        .collect();
    let m = logic::search_metrics(&p, &logic::Opts::default());
    format!(
        "{{\"code\":{},\"status\":\"{}\",\"points\":{},\"stuck\":{},\"lines\":{},\"difficulty\":\"{}\",\"journey\":{{\"solved\":{},\"steps\":[{}]}},\"metrics\":{{\"tightest\":{},\"effort\":{},\"hardRounds\":{},\"stuck\":{}}}}}",
        json_str(code),
        r.status.name(),
        dp.points,
        dp.stuck,
        dp.lines,
        difficulty::difficulty_of(&dp).name(),
        j.solved,
        steps.join(","),
        num(m.tightest),
        num(m.effort),
        m.hard_rounds,
        m.stuck
    )
}

/// A number as JSON.stringify writes it (to 6 places, enough to compare).
pub fn num(x: f64) -> String {
    if x.fract() == 0.0 {
        format!("{}", x as i64)
    } else {
        let s = format!("{:.6}", x);
        s.trim_end_matches('0').trim_end_matches('.').to_string()
    }
}

fn cmd_rate(a: &Args) {
    let codes: Vec<String> = if a.rest.is_empty() {
        std::io::stdin().lock().lines().map_while(Result::ok).filter_map(|l| codec::code_in(&l).map(str::to_string)).collect()
    } else {
        a.rest.iter().filter_map(|l| codec::code_in(l).map(str::to_string)).collect()
    };
    let sink = Sink::new(a.get("out"));
    // Results come out in input order.
    let lines = pool::map(a.threads(), codes, |c| rate_line(&c));
    for l in lines {
        sink.line(&l);
    }
}

fn cmd_gen(a: &Args) {
    use generator::*;
    let (w, h) = a.size((7, 7));
    let clues = match a.get("clues").unwrap_or("mixed") {
        "mixed" => Clues::Mixed,
        "walls" => Clues::Walls,
        "tiles" => Clues::Tiles,
        _ => usage(),
    };
    let difficulties: Vec<difficulty::Difficulty> = a.get("difficulty").map_or(vec![], |s| s.split(',').map(|d| difficulty::Difficulty::parse(d).unwrap_or_else(|| usage())).collect());
    let base = GenOpts {
        w,
        h,
        difficulties,
        clues,
        minimal: a.has("minimal"),
        max_obstacles: a.num("max-obstacles"),
        black_density: None,
        attempts: Some(a.num("attempts").unwrap_or(200)),
        seed: 0,
    };
    let seed0: u64 = a.num("seed").unwrap_or_else(|| std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64 % 1_000_000_000);
    let count: Option<u64> = a.num("count");
    let sink = Sink::new(a.get("out"));
    pool::search(a.threads(), seed0, count, |seed| {
        let opts = GenOpts { seed, ..base.clone() };
        let r = generate(&opts, &|| false)?;
        if !opts.difficulties.is_empty() && !opts.difficulties.contains(&r.difficulty) {
            return None;
        }
        let p = model::tall(&r.puzzle);
        Some(format!(
            "{{\"seed\":{},\"code\":\"{}\",\"difficulty\":\"{}\",\"attempts\":{},\"obstacles\":{}}}",
            seed,
            codec::encode(&p, r.difficulty.level()),
            r.difficulty.name(),
            r.attempts,
            p.obstacle_count()
        ))
    }, |line| sink.line(line));
}

fn seed0(a: &Args) -> u64 {
    a.num("seed").unwrap_or_else(|| std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64 % 1_000_000_000)
}

fn cmd_strokes(a: &Args) {
    let mut sizes: Vec<(usize, usize)> = vec![];
    if a.has("size") {
        sizes.push(a.size((7, 7)));
    } else {
        for w in 5..=9 {
            for h in w..=2 * w {
                if (40..=81).contains(&(w * h)) {
                    sizes.push((w, h));
                }
            }
        }
    }
    let black: Option<f64> = a.num("black");
    let sink = Sink::new(a.get("out"));
    pool::search(a.threads(), seed0(a), a.num("count"), |seed| {
        let (w, h) = sizes[seed as usize % sizes.len()];
        let b = black.unwrap_or([0.0, 0.0, 0.03, 0.06][(seed >> 5) as usize % 4]);
        let greedy = if a.has("greedy") { true } else if a.has("random") { false } else { (seed >> 7) % 4 != 0 };
        let p = strokes::stroke_puzzle(w, h, seed, b, greedy)?;
        let s = strokes::single_stroke(&p, false)?;
        let m = logic::search_metrics(&p, &logic::Opts::default());
        Some(format!(
            "{{\"seed\":{},\"code\":\"{}\",\"size\":\"{}x{}\",\"decisions\":{},\"walls\":{},\"black\":{},\"crux\":{},\"greedy\":{}}}",
            seed,
            codec::encode(&p, 0),
            p.w,
            p.h,
            s.decisions,
            p.walls.len(),
            p.blocked.len(),
            m.tightest.round(),
            greedy
        ))
    }, |line| sink.line(line));
}

fn cmd_tile_strokes(a: &Args) {
    use generator::*;
    let (lo, hi): (usize, usize) = (a.num("min").unwrap_or(4), a.num("max").unwrap_or(8));
    let mut sizes = vec![];
    for w in lo..=hi {
        for h in w..=hi {
            sizes.push((w, h));
        }
    }
    let seen = std::sync::Mutex::new(model::FxSet::<String>::default());
    let sink = Sink::new(a.get("out"));
    pool::search(a.threads(), seed0(a), a.num("count"), |seed| {
        let (w, h) = sizes[seed as usize % sizes.len()];
        let opts = GenOpts {
            w,
            h,
            difficulties: vec![difficulty::Difficulty::Easy, difficulty::Difficulty::Medium, difficulty::Difficulty::Hard],
            clues: Clues::Tiles,
            minimal: true,
            max_obstacles: None,
            black_density: None,
            attempts: Some(1),
            seed,
        };
        let r = generate(&opts, &|| false)?;
        let q = model::tall(&r.puzzle);
        if !q.walls.is_empty() {
            return None;
        }
        let code = codec::encode(&q, 0);
        if !seen.lock().unwrap().insert(code.clone()) {
            return None;
        }
        let s = strokes::single_stroke(&q, true)?;
        Some(format!("{{\"seed\":{},\"code\":\"{}\",\"size\":\"{}x{}\",\"hard\":{},\"decisions\":{},\"black\":{}}}", seed, code, q.w, q.h, s.hard, s.decisions, q.blocked.len()))
    }, |line| sink.line(line));
}

fn cmd_oneshot(a: &Args) {
    use oneshot::*;
    let (w, h) = a.size((7, 7));
    let target = difficulty::Difficulty::parse(a.get("difficulty").unwrap_or("easy")).unwrap_or_else(|| usage());
    let place = match a.get("place").unwrap_or("black") {
        "black" => Place::Black,
        "walls" => Place::Walls,
        "both" => Place::Both,
        "grow" => Place::Grow,
        _ => usage(),
    };
    let fill = match a.get("fill") {
        None => (0.8, 1.0),
        Some(s) => {
            let (x, y) = s.split_once('-').unwrap_or((s, s));
            (x.parse().unwrap_or_else(|_| usage()), y.parse().unwrap_or_else(|_| usage()))
        }
    };
    let aim_top = a.get("aim").map_or(target >= difficulty::Difficulty::Hard, |s| s == "top");
    let hints_per_line = a.get("per-line").map_or(1.0, |s| s.parse().unwrap_or_else(|_| usage()));
    if a.has("marginal") && !matches!(place, oneshot::Place::Walls | oneshot::Place::Both) {
        eprintln!("--marginal needs walls to tune: --place walls or both");
        std::process::exit(2);
    }
    let o = OneOpts { w, h, target, place, fill, aim_top, hints_per_line, lumpy: a.has("lumpy"), whole: !a.has("stepwise"), overshoot: a.get("overshoot").map_or(1.0, |s| s.parse().unwrap_or_else(|_| usage())), cap: a.has("cap"), marginal: a.has("marginal"), move_budget: a.get("move-budget").map_or(300, |s| s.parse().unwrap_or_else(|_| usage())), pair_budget: a.get("pair-budget").map_or(25, |s| s.parse().unwrap_or_else(|_| usage())) };
    let sink = Sink::new(a.get("out"));
    pool::search(a.threads(), seed0(a), a.num("count"), |seed| {
        let r = one_shot(&o, seed)?;
        let q = model::tall(&r.puzzle);
        let code = codec::encode(&q, r.tier.level());
        Some(format!(
            "{{\"seed\":{},\"code\":\"{}\",\"size\":\"{}x{}\",\"difficulty\":\"{}\",\"target\":\"{}\",\"points\":{},\"built\":{},\"black\":{},\"walls\":{}}}",
            seed, code, q.w, q.h, r.tier.name(), target.name(), r.points, r.built, q.blocked.len(), q.walls.len()
        ))
    }, |line| sink.line(line));
}

fn cmd_show(a: &Args) {
    use model::Side;
    for code in &a.rest {
        let p = codec::decode(code).unwrap_or_else(|e| panic!("{code}: {e}"));
        // The entrance's arrow points into the board, the exit's out of it.
        let ends: Vec<(usize, Side)> = p.endpoints.iter().map(|&e| (p.port_cell(e), p.port_side(e).0)).collect();
        let end = |c: usize, side: Side| ends.iter().position(|&(x, s)| x == c && s == side);
        let arrow = |c: usize, side: Side, inward: char, outward: char| end(c, side).map(|i| if i == 0 { inward } else { outward });
        let mut out = String::new();
        for r in 0..=p.h {
            // The line above row r (or below the last row).
            out.push('+');
            for c in 0..p.w {
                let seg = if r == 0 {
                    match arrow(c, Side::Top, 'v', '^') { Some('v') => " v ", Some(_) => " ^ ", None => "---" }
                } else if r == p.h {
                    match arrow((r - 1) * p.w + c, Side::Bottom, '^', 'v') { Some('^') => " ^ ", Some(_) => " v ", None => "---" }
                } else if p.walls.has(p.edge_between((r - 1) * p.w + c, r * p.w + c).unwrap()) {
                    "---"
                } else {
                    "   "
                };
                out.push_str(seg);
                out.push('+');
            }
            out.push('\n');
            if r == p.h {
                break;
            }
            for c in 0..p.w {
                let t = r * p.w + c;
                out.push(if c == 0 {
                    arrow(t, Side::Left, '>', '<').unwrap_or('|')
                } else if p.walls.has(p.edge_between(t - 1, t).unwrap()) {
                    '|'
                } else {
                    ' '
                });
                out.push_str(if p.blocked.has(t) { "###" } else { "   " });
            }
            out.push(arrow(r * p.w + p.w - 1, Side::Right, '<', '>').unwrap_or('|'));
            out.push('\n');
        }
        println!("{code}\n{out}");
    }
}

fn cmd_classic(a: &Args) {
    use classic::*;
    let (w, h) = a.size((7, 7));
    let target = difficulty::Difficulty::parse(a.get("difficulty").unwrap_or("easy")).unwrap_or_else(|| usage());
    let place = match a.get("place").unwrap_or("both") {
        "black" => oneshot::Place::Black,
        "walls" => oneshot::Place::Walls,
        "both" => oneshot::Place::Both,
        _ => usage(),
    };
    let aim_top = a.get("aim").map_or(target >= difficulty::Difficulty::Hard, |s| s == "top");
    // Marginal builds overshoot, and only walls can be tuned back.
    let walls = matches!(place, oneshot::Place::Walls | oneshot::Place::Both);
    if a.get("score") == Some("marginal") && !walls {
        eprintln!("--score marginal needs walls to tune: --place walls or both");
        std::process::exit(2);
    }
    let o = ClassicOpts { w, h, target, place, aim_top, overshoot: a.get("overshoot").map_or(1.0, |s| s.parse().unwrap_or_else(|_| usage())), pair_budget: a.get("pair-budget").map_or(25, |s| s.parse().unwrap_or_else(|_| usage())),
        max: match a.get("build").unwrap_or(if walls { "max" } else { "share" }) { "share" => false, "max" => true, _ => usage() },
        score: match a.get("score").unwrap_or(if walls { "marginal" } else { "total" }) { "total" => Score::Total, "density" => Score::Density, "marginal" => Score::Marginal, _ => usage() },
        sample: a.get("sample").map_or(30, |s| s.parse().unwrap_or_else(|_| usage())),
        move_budget: a.get("move-budget").map_or(300, |s| s.parse().unwrap_or_else(|_| usage())) };
    let sink = Sink::new(a.get("out"));
    pool::search(a.threads(), seed0(a), a.num("count"), |seed| {
        let r = classic(&o, seed)?;
        let q = model::tall(&r.puzzle);
        Some(format!(
            "{{\"seed\":{},\"code\":\"{}\",\"size\":\"{}x{}\",\"difficulty\":\"{}\",\"target\":\"{}\",\"points\":{},\"black\":{},\"walls\":{}}}",
            seed, codec::encode(&q, r.tier.level()), q.w, q.h, r.tier.name(), target.name(), r.points, q.blocked.len(), q.walls.len()
        ))
    }, |line| sink.line(line));
}

/// One-shots' points along the stroke, as JSON lines: each hint costing points, as
/// [tiles drawn before it, rule, points].
fn cmd_steps(a: &Args) {
    let codes: Vec<String> = if a.rest.is_empty() {
        std::io::stdin().lock().lines().map_while(Result::ok).filter_map(|l| codec::code_in(&l).map(str::to_string)).collect()
    } else {
        a.rest.iter().filter_map(|l| codec::code_in(l).map(str::to_string)).collect()
    };
    let lines = pool::map(a.threads(), codes, |c| {
        let Ok(p) = codec::decode(&c) else { return format!("{{\"code\":\"{c}\",\"error\":true}}") };
        let (spent, open) = oneshot::spending(&p);
        let steps: Vec<String> = spent.iter().map(|(t, r, pts)| format!("[{t},\"{}\",{pts}]", r.name())).collect();
        format!("{{\"code\":\"{c}\",\"tiles\":{open},\"steps\":[{}]}}", steps.join(","))
    });
    for l in lines {
        println!("{l}");
    }
}

/// Puzzle codes from files (or stdin), one per line.
fn codes_from(files: &[String]) -> Vec<String> {
    let text: Vec<String> = if files.is_empty() {
        std::io::stdin().lock().lines().map_while(Result::ok).collect()
    } else {
        files
            .iter()
            .flat_map(|f| std::fs::read_to_string(f).unwrap_or_else(|e| {
                eprintln!("can't read {f}: {e}");
                std::process::exit(1)
            }).lines().map(str::to_string).collect::<Vec<_>>())
            .collect()
    };
    // A JSON line's "code", or a code (or #p= link) leading the line.
    text.iter()
        .filter_map(|l| match l.find("\"code\":\"") {
            Some(i) => codec::code_in(&l[i + 8..]),
            None => codec::code_in(l),
        })
        .map(str::to_string)
        .collect()
}

fn cmd_pick(a: &Args) {
    let o = pick::PickOpts {
        count: a.num("count").unwrap_or(50),
        max_walls: a.num("max-walls").unwrap_or(4),
        max_density: a.num("max-density").unwrap_or(0.2),
        min_hints: a.num("min-hints").unwrap_or(3),
        cousin: a.num("cousin").unwrap_or(4),
        one_shot: a.has("one-shot"),
    };
    let taken: Vec<model::Puzzle> = a.get("taken").map_or(vec![], |t| {
        codes_from(&t.split(',').map(str::to_string).collect::<Vec<_>>()).iter().filter_map(|c| codec::decode(c).ok()).collect()
    });
    let mut keys: model::FxSet<String> = taken.iter().map(pick::key).collect();
    let mut finds = vec![];
    for c in codes_from(&a.rest) {
        let Ok(p) = codec::decode(&c) else { continue };
        if keys.insert(pick::key(&p)) {
            finds.push(p);
        }
    }
    let found = finds.len();
    let cands: Vec<pick::Cand> = pool::map(a.threads(), finds, |p| pick::candidate(&p, &o)).into_iter().flatten().collect();
    let ncand = cands.len();
    let (families, picks) = pick::pick(cands, &taken, &o);
    let sink = Sink::new(a.get("out"));
    sink.line(&format!("# {found} finds, {ncand} candidates, {families} families not taken"));
    for c in picks {
        sink.line(&format!("{}\t{}", c.code, c.facts));
    }
}

fn main() {
    let a = Args::parse();
    match a.cmd.as_str() {
        "rate" => cmd_rate(&a),
        "gen" => cmd_gen(&a),
        "strokes" => cmd_strokes(&a),
        "tile-strokes" => cmd_tile_strokes(&a),
        "oneshot" => cmd_oneshot(&a),
        "classic" => cmd_classic(&a),
        "show" => cmd_show(&a),
        "steps" => cmd_steps(&a),
        "pick" => cmd_pick(&a),
        _ => usage(),
    }
}
