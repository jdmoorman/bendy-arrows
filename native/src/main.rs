//! `ba`: native solver, rater and generators for Bendy Arrows.

mod codec;
mod difficulty;
mod generator;
mod logic;
mod model;
mod pool;
mod rules;
mod solver;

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
                let boolean = matches!(name, "minimal" | "one-shot");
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
        s.trim_end_matches('0').to_string()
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

fn main() {
    let a = Args::parse();
    match a.cmd.as_str() {
        "rate" => cmd_rate(&a),
        "gen" => cmd_gen(&a),
        _ => usage(),
    }
}
