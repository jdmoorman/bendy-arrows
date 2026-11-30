#!/bin/sh
# The native side of the builder cross-check (run the native-check/build research test first):
# each seed alone, and whether it gives what the TS gave.
OUT=research/out/native-check
SEEDS=${SEEDS:-6}
run() { # name kind size difficulty place
  f=$OUT/build-$1-native.jsonl
  : > "$f"
  for s in $(seq 1 "$SEEDS"); do
    ./native/target/release/ba "$2" --size "$3" --difficulty "$4" --place "$5" --seed "$s" --count 1 --threads 1 | head -1 | grep "\"seed\":$s," >> "$f" || echo "{\"seed\":$s,\"none\":true}" >> "$f"
  done
}
run os-easy6 oneshot 6x6 easy black
run os-med6x7 oneshot 6x7 medium black
run cl-easy6 classic 6x6 easy black
run cl-med6 classic 6x6 medium both
run cl-hard6 classic 6x6 hard walls
node research/native-check/compare-build.mjs
