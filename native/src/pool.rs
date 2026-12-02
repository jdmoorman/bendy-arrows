//! Running work on every core: worker threads with big stacks (the solver recurses deep).

use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::Mutex;

const STACK: usize = 256 << 20;

/// `f` over `items` on `threads` threads; the results in the items' order.
pub fn map<T: Send, R: Send>(threads: usize, items: Vec<T>, f: impl Fn(T) -> R + Sync) -> Vec<R> {
    let n = items.len();
    let queue: Mutex<std::vec::IntoIter<(usize, T)>> = Mutex::new(items.into_iter().enumerate().collect::<Vec<_>>().into_iter());
    let out: Mutex<Vec<Option<R>>> = Mutex::new((0..n).map(|_| None).collect());
    std::thread::scope(|s| {
        for _ in 0..threads.min(n.max(1)) {
            std::thread::Builder::new()
                .stack_size(STACK)
                .spawn_scoped(s, || loop {
                    let next = queue.lock().unwrap().next();
                    let Some((i, t)) = next else { break };
                    let r = f(t);
                    out.lock().unwrap()[i] = Some(r);
                })
                .unwrap();
        }
    });
    out.into_inner().unwrap().into_iter().map(|r| r.unwrap()).collect()
}

/// Try seeds `seed0`, `seed0 + 1`, … on every thread; each find goes to `found` as soon as it
/// is made. Stops after `count` finds (never, if None), or once `tries` seeds have been tried.
pub fn search(threads: usize, seed0: u64, count: Option<u64>, tries: Option<u64>, f: impl Fn(u64) -> Option<String> + Sync, found: impl Fn(&str) + Sync) {
    let next = AtomicU64::new(seed0);
    let finds = AtomicUsize::new(0);
    let stop = AtomicBool::new(false);
    std::thread::scope(|s| {
        for _ in 0..threads {
            std::thread::Builder::new()
                .stack_size(STACK)
                .spawn_scoped(s, || {
                    while !stop.load(Ordering::Relaxed) {
                        let seed = next.fetch_add(1, Ordering::Relaxed);
                        if tries.is_some_and(|t| seed >= seed0 + t) {
                            break;
                        }
                        let Some(line) = f(seed) else { continue };
                        let k = finds.fetch_add(1, Ordering::SeqCst) as u64 + 1;
                        if count.is_some_and(|c| k > c) {
                            break;
                        }
                        found(&line);
                        if count.is_some_and(|c| k >= c) {
                            stop.store(true, Ordering::Relaxed);
                        }
                    }
                })
                .unwrap();
        }
    });
}
