#!/bin/sh
# Every native check against the TS outputs already dumped in research/out/native-check
# (run the native-check, native-check/gen and native-check/strokes research tests first).
set -e
./native/target/release/ba rate < research/out/native-check/codes.txt > research/out/native-check/native.jsonl
node research/native-check/compare.mjs | tail -1
# The wider set (SET=wide on the dump test), if dumped.
if [ -f research/out/native-check/ts-wide.jsonl ]; then
  ./native/target/release/ba rate < research/out/native-check/codes-wide.txt > research/out/native-check/native-wide.jsonl
  node research/native-check/compare.mjs wide | tail -1
fi
node research/native-check/compare-gen.mjs | tail -1
node research/native-check/compare-strokes.mjs | grep match
