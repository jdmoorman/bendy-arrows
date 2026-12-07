//! `ba`: native solver, rater and generators for Bendy Arrows.

mod pool;

use bendy_native::{board, classic, codec, difficulty, generator, logic, model, oneshot, pick, solver, strokes};

use std::io::{BufRead, Write};

/// `--maximize`'s criterion, if given.
fn prefer_of(a: &Args) -> Option<bendy_native::prefer::Prefer> {
    a.get("maximize").map(|s| bendy_native::prefer::Prefer::parse(s).unwrap_or_else(|| usage()))
}

fn usage() -> ! {
    eprintln!(
        "usage: ba <command> [options]

  check [codes…]       whether Magic can build on each board (the page's check before a build)
      --budget N       solver steps over all the pairs of ends tried (default 10000000)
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
      --place black|walls|both  (default black)
      --aim top|random points to aim for: the top of the band, or random within it
                       (default top for hard and very hard, random otherwise)
      --overshoot X    aim X times the target at the start, easing to it by the end (default 1)
      --pair-budget N  pairs tried each step until N let the stroke draw further (default 25)
      --maximize C     each step, of placements near the aim, the one making the most of Magic's
                       criterion C (sparse, diverse, bendy, straight, noSeal, ...)
      --any            no aim: each step, of 30 placements that draw further, the one making the
                       most of --maximize (else the first), whatever the points; no tuning
      --marginal       with walls (--place walls|both): each step the placement gaining the most
                       points per tile gained, then walls taken off, put on or moved until the
                       points are in the band
      --move-budget N  as classic (default 300)
      --fixed CODE     start from the walls and black tiles of CODE (its size; not its ends),
                       which stay as they are
      --black-near-fixed  let generated black tiles go beside fixed obstacles (by default none
                       shares a side or corner with a fixed black tile or touches a fixed wall,
                       ends included)
      --keep-ends      keep the ends of --fixed's CODE too (both, or the one there with the
                       other picked)
      --points LO-HI   aim for points within LO to HI instead of --difficulty's (aiming at
                       the top when LO is hard's or more)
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
      --maximize C     as for oneshot
      --any            as for oneshot
      --build share|max  share: each clue nearest the target's share of points (default
                       with black tiles only, or below hard);
                       max: the dearest of --sample N clues that draw further (default 30)
                       (default with walls aiming at hard or more); either way, with walls,
                       walls are then taken off, put on or moved until it's in the band
      --score total|density|marginal|progress[:K]  max: what to take the most of: the board's
                       points, points per line drawn, points gained per line gained (default
                       marginal with walls, which tuning needs, else total), or points plus K
                       (default 0.5) per line drawn (fewer clues, a sparser board)
      --move-budget N  wall moves tried in a tuning round when no single wall helps (default 300)
      --elements E     put on whole elements instead of single clues (--place not used, default
                       --build share, no tuning): E is a file, one element per line, or elements
                       split by ';'; each is the first [[x,y],…] on its line in doubled
                       coordinates (a tile (2x+1, 2y+1), walls between), as the palette search
                       writes them (research/out/mixed-palette-*.txt) and
                       research/elements.mjs prints them from the palettes' ids
      --rotate         let elements be turned (quarter, half, three-quarter turns)
      --reflect        let elements be mirrored (left-right, top-bottom, both diagonals); with
                       --rotate, all 8 ways
      --touch          let an element share a side or corner with another or with a fixed
                       obstacle (by default none does; the frame it may touch anyway)
      --fixed CODE, --black-near-fixed, --keep-ends, --points  as oneshot
      --count, --seed, --out as gen
  show [codes…]        draw puzzles as text: ### black tiles, | and --- walls, arrows the ends
                       (the entrance pointing in, the exit out); --solution draws the path too
  steps [codes…]       a one-shot's points along the stroke: each hint costing points,
                       as [tiles drawn before it, rule, points]
  pick [files…]        pick a pack from finds (codes, one per line, or on stdin); a pick's code
                       keeps its find's difficulty
      --count N        how many (default 50)
      --max-walls N    (default 4)
      --min-hints N    (default 3)    --cousin N      (default 4)
      --one-shot       rate them as one-shots
      --taken FILES    comma-separated lists of levels whose families are skipped
      --out FILE

  every command takes --threads N (default: all cores); the searches (gen, strokes, tile-strokes,
  oneshot, classic) take --tries N: stop after trying N seeds, found or not"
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
                let boolean = matches!(name, "minimal" | "one-shot" | "greedy" | "random" | "solution" | "any");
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

/// Whether Magic can build on each board: `CODE<TAB>ok` or `CODE<TAB>PROBLEM`, with the time taken.
fn cmd_check(a: &Args) {
    let budget = a.get("budget").map_or(board::BUDGET, |s| s.parse().unwrap_or_else(|_| usage()));
    for code in a.rest.iter().filter_map(|l| codec::code_in(l)) {
        let p = codec::decode(code).unwrap_or_else(|e| panic!("{code}: {e}"));
        let t = std::time::Instant::now();
        let problem = board::board_problem(&p, false, budget);
        println!("{code}\t{}\t{}ms", problem.unwrap_or("ok"), t.elapsed().as_millis());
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
    pool::search(a.threads(), seed0, count, a.num("tries"), |seed| {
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
    pool::search(a.threads(), seed0(a), a.num("count"), a.num("tries"), |seed| {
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
    pool::search(a.threads(), seed0(a), a.num("count"), a.num("tries"), |seed| {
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

/// With --keep-ends, the ends of --fixed's code (ports), to keep.
fn kept_ends(a: &Args) -> Vec<usize> {
    match a.get("fixed") {
        Some(code) if a.has("keep-ends") => codec::decode(code).map(|p| p.endpoints).unwrap_or_default(),
        _ => vec![],
    }
}

/// The board size and fixed obstacles: --fixed CODE takes its walls and black tiles (not its
/// ends) as obstacles the build starts from and never changes, and its size.
fn fixed_of(a: &Args, default: (usize, usize)) -> ((usize, usize), Option<oneshot::Fixed>) {
    let Some(code) = a.get("fixed") else {
        return (a.size(default), None);
    };
    let p = codec::decode(code).unwrap_or_else(|e| {
        eprintln!("--fixed: {e}");
        std::process::exit(2)
    });
    if a.get("size").is_some() && a.size(default) != (p.w, p.h) {
        eprintln!("--fixed is {}x{}, not --size {}", p.w, p.h, a.get("size").unwrap());
        std::process::exit(2);
    }
    // The open tiles must be all one piece, or no path goes through them.
    let open: Vec<usize> = (0..p.n()).filter(|&c| !p.blocked.has(c)).collect();
    let mut seen = vec![false; p.n()];
    let mut stack = open.first().copied().into_iter().collect::<Vec<_>>();
    let mut count = 0;
    while let Some(c) = stack.pop() {
        if std::mem::replace(&mut seen[c], true) {
            continue;
        }
        count += 1;
        for m in p.neighbors(c).iter() {
            if !p.blocked.has(m) && !seen[m] && !p.walls.has(p.edge_between(c, m).unwrap()) {
                stack.push(m);
            }
        }
    }
    if count < open.len() {
        eprintln!("--fixed: the open tiles are cut in two");
        std::process::exit(2);
    }
    // The solver, for pairs of ends on the frame until one has a path (only pairs of the colours a
    // path needs: no other pair can have one). Where the ends can't make up the colours, black
    // tiles even them first, as the generator puts them on.
    let fixed = oneshot::Fixed::new(&p, a.has("black-near-fixed"));
    let light = |c: usize| (c / p.w + c % p.w) % 2 == 0;
    let want = oneshot::light_ends(&p);
    let frame: Vec<usize> = open.iter().copied().filter(|&c| !oneshot::ports_at(&p, c).is_empty()).collect();
    let opts = solver::SolveOpts { max_solutions: 1, node_limit: 200_000, ..Default::default() };
    let some = Some(fixed);
    let mut rand = generator::Rng::new(0);
    let (mut found, mut unsure) = (false, false);
    'pairs: for (i, &x) in frame.iter().enumerate() {
        for &y in &frame[i + 1..] {
            if light(x) as i32 + light(y) as i32 != want {
                continue;
            }
            let mut q = p.clone();
            q.endpoints = vec![oneshot::ports_at(&p, x)[0], oneshot::ports_at(&p, y)[0]];
            if !oneshot::even_colours(&mut q, &some, &mut rand) {
                continue;
            }
            match solver::solve(&q, &opts).status {
                solver::Status::None => {}
                solver::Status::Aborted => unsure = true,
                _ => {
                    found = true;
                    break 'pairs;
                }
            }
        }
    }
    if !found {
        if unsure {
            eprintln!("--fixed: no path found between any two ends on the frame (some searches gave up)");
        } else {
            eprintln!("--fixed: no path goes through every open tile, between any two ends on the frame");
            std::process::exit(2);
        }
    }
    ((p.w, p.h), some)
}

fn cmd_oneshot(a: &Args) {
    use oneshot::*;
    let ((w, h), fixed) = fixed_of(a, (7, 7));
    let target = difficulty::Difficulty::parse(a.get("difficulty").unwrap_or("easy")).unwrap_or_else(|| usage());
    let place = match a.get("place").unwrap_or("black") {
        "black" => Place::Black,
        "walls" => Place::Walls,
        "both" => Place::Both,
        _ => usage(),
    };
    let range = a.get("points").map(|s| oneshot::parse_range(s).unwrap_or_else(|| usage()));
    let aim_top = a.get("aim").map_or(oneshot::aims_top(target, range), |s| s == "top");
    if a.has("marginal") && !matches!(place, oneshot::Place::Walls | oneshot::Place::Both) {
        eprintln!("--marginal needs walls to tune: --place walls or both");
        std::process::exit(2);
    }
    let o = OneOpts { w, h, target, range, place, aim_top, overshoot: a.get("overshoot").map_or(1.0, |s| s.parse().unwrap_or_else(|_| usage())), cap: a.has("cap"), marginal: a.has("marginal"), move_budget: a.get("move-budget").map_or(300, |s| s.parse().unwrap_or_else(|_| usage())), pair_budget: a.get("pair-budget").map_or(25, |s| s.parse().unwrap_or_else(|_| usage())), fixed, ends: kept_ends(a), prefer: prefer_of(a), any: a.has("any") };
    let sink = Sink::new(a.get("out"));
    pool::search(a.threads(), seed0(a), a.num("count"), a.num("tries"), |seed| {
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
        // With --solution, the path (the first the solver finds) drawn through the tiles.
        let mut seg = vec![false; p.edge_count()];
        if a.has("solution") {
            let r = solver::solve(&p, &solver::SolveOpts { max_solutions: 1, ..Default::default() });
            match r.solutions.first() {
                Some(sol) => sol.iter().for_each(|&e| seg[e] = true),
                None => eprintln!("{code}: no solution found"),
            }
        }
        let joined = |x: usize, y: usize| seg[p.edge_between(x, y).unwrap()];
        // Which ways the path leaves tile t: up, down, left, right.
        let ways = |t: usize| {
            let (r, c) = (t / p.w, t % p.w);
            let on = |side: Side| end(t, side).is_some() && seg.iter().any(|&b| b);
            [
                if r > 0 { joined(t - p.w, t) } else { on(Side::Top) },
                if r + 1 < p.h { joined(t, t + p.w) } else { on(Side::Bottom) },
                if c > 0 { joined(t - 1, t) } else { on(Side::Left) },
                if c + 1 < p.w { joined(t, t + 1) } else { on(Side::Right) },
            ]
        };
        let piece = |t: usize| -> String {
            let [u, d, l, r] = ways(t);
            let mid = match (u, d, l, r) {
                (true, true, _, _) => '│',
                (_, _, true, true) => '─',
                (true, _, true, _) => '┘',
                (true, _, _, true) => '└',
                (_, true, true, _) => '┐',
                (_, true, _, true) => '┌',
                _ => ' ',
            };
            [if l { '─' } else { ' ' }, mid, if r { '─' } else { ' ' }].iter().collect()
        };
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
                } else if joined((r - 1) * p.w + c, r * p.w + c) {
                    " │ "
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
                } else if joined(t - 1, t) {
                    '─'
                } else {
                    ' '
                });
                out.push_str(&if p.blocked.has(t) { "###".to_string() } else { piece(t) });
            }
            out.push(arrow(r * p.w + p.w - 1, Side::Right, '<', '>').unwrap_or('|'));
            out.push('\n');
        }
        println!("{code}\n{out}");
    }
}

/// --elements with --rotate and --reflect: every way each element may go, or None.
fn elements_of(a: &Args) -> Option<classic::Elements> {
    let spec = a.get("elements")?;
    let text = std::fs::read_to_string(spec).unwrap_or_else(|_| spec.replace(';', "\n"));
    let mut shapes: Vec<bendy_native::elements::Element> = vec![];
    for line in text.lines().filter(|l| l.contains("[[")) {
        let e = bendy_native::elements::Element::parse(line).unwrap_or_else(|err| {
            eprintln!("--elements: {err}");
            std::process::exit(2);
        });
        for v in e.variants(a.has("rotate"), a.has("reflect")) {
            if !shapes.contains(&v) {
                shapes.push(v);
            }
        }
    }
    if shapes.is_empty() {
        eprintln!("--elements: no [[x,y],…] found in {spec:?}");
        std::process::exit(2);
    }
    Some(classic::Elements { shapes, touch: a.has("touch") })
}

fn cmd_classic(a: &Args) {
    use classic::*;
    let ((w, h), fixed) = fixed_of(a, (7, 7));
    let target = difficulty::Difficulty::parse(a.get("difficulty").unwrap_or("easy")).unwrap_or_else(|| usage());
    let place = match a.get("place").unwrap_or("both") {
        "black" => oneshot::Place::Black,
        "walls" => oneshot::Place::Walls,
        "both" => oneshot::Place::Both,
        _ => usage(),
    };
    let range = a.get("points").map(|s| oneshot::parse_range(s).unwrap_or_else(|| usage()));
    let aim_top = a.get("aim").map_or(oneshot::aims_top(target, range), |s| s == "top");
    // Marginal builds overshoot, and only walls can be tuned back.
    let walls = matches!(place, oneshot::Place::Walls | oneshot::Place::Both);
    if a.get("score") == Some("marginal") && !walls {
        eprintln!("--score marginal needs walls to tune: --place walls or both");
        std::process::exit(2);
    }
    let elements = elements_of(a);
    let o = ClassicOpts { w, h, target, range, place, aim_top, overshoot: a.get("overshoot").map_or(1.0, |s| s.parse().unwrap_or_else(|_| usage())), pair_budget: a.get("pair-budget").map_or(25, |s| s.parse().unwrap_or_else(|_| usage())),
        max: match a.get("build").unwrap_or(if walls && aim_top && !a.has("any") && elements.is_none() { "max" } else { "share" }) { "share" => false, "max" => true, _ => usage() },
        score: match a.get("score").unwrap_or(if walls { "marginal" } else { "total" }) { "total" => Score::Total, "density" => Score::Density, "marginal" => Score::Marginal, s => match s.strip_prefix("progress") { Some("") => Score::Progress(0.5), Some(k) => Score::Progress(k.strip_prefix(':').and_then(|k| k.parse().ok()).unwrap_or_else(|| usage())), None => usage() } },
        sample: a.get("sample").map_or(30, |s| s.parse().unwrap_or_else(|_| usage())),
        move_budget: a.get("move-budget").map_or(300, |s| s.parse().unwrap_or_else(|_| usage())), fixed, ends: kept_ends(a), prefer: prefer_of(a), any: a.has("any"), elements };
    let sink = Sink::new(a.get("out"));
    pool::search(a.threads(), seed0(a), a.num("count"), a.num("tries"), |seed| {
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
        min_hints: a.num("min-hints").unwrap_or(3),
        cousin: a.num("cousin").unwrap_or(4),
        one_shot: a.has("one-shot"),
    };
    let taken: Vec<model::Puzzle> = a.get("taken").map_or(vec![], |t| {
        codes_from(&t.split(',').map(str::to_string).collect::<Vec<_>>()).iter().filter_map(|c| codec::decode(c).ok()).collect()
    });
    let mut keys: model::FxSet<String> = taken.iter().map(pick::key).collect();
    let mut finds = vec![];
    // Each find's difficulty from its code, put back on its pick's code.
    let mut rated: model::FxMap<String, u8> = Default::default();
    for c in codes_from(&a.rest) {
        let Ok((p, d)) = codec::decode_with_difficulty(&c) else { continue };
        let k = pick::key(&p);
        if keys.insert(k.clone()) {
            rated.insert(k, d);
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
        let code = codec::decode(&c.code).map_or(c.code.clone(), |p| codec::encode(&p, rated.get(&pick::key(&p)).copied().unwrap_or(0)));
        sink.line(&format!("{}\t{}", code, c.facts));
    }
}

fn main() {
    let a = Args::parse();
    match a.cmd.as_str() {
        "rate" => cmd_rate(&a),
        "check" => cmd_check(&a),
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
