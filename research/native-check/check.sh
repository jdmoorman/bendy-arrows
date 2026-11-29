#!/bin/sh
# Every native check against the TS outputs already dumped in research/out/native-check
# (run the native-check, native-check/gen and native-check/strokes research tests first).
set -e
./native/target/release/ba rate < research/out/native-check/codes.txt > research/out/native-check/native.jsonl
node research/native-check/compare.mjs | tail -1
# Wider sets (SET=<name> on the dump test, from codes-<name>.txt), if dumped.
for f in research/out/native-check/ts-*.jsonl; do
  [ -f "$f" ] || continue
  set=${f#research/out/native-check/ts-}
  set=${set%.jsonl}
  ./native/target/release/ba rate < research/out/native-check/codes-$set.txt > research/out/native-check/native-$set.jsonl
  node research/native-check/compare.mjs $set | tail -1
done
node research/native-check/compare-gen.mjs | tail -1
node research/native-check/compare-strokes.mjs | grep match
