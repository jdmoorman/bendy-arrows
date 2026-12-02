//! Bendy Arrows' solver, rater and builders: the `ba` command line (main.rs) and, built for
//! wasm32, the editor's Magic (wasm.rs).

pub mod board;
pub mod classic;
pub mod codec;
pub mod difficulty;
pub mod elements;
pub mod prefer;
pub mod generator;
pub mod logic;
pub mod model;
pub mod oneshot;
pub mod pick;
pub mod rules;
pub mod solver;
pub mod strokes;
#[cfg(target_arch = "wasm32")]
mod wasm;
