#!/bin/sh
# Per-seed build times natively (one thread), as speed.test.ts times them in TS; a seed that
# makes no puzzle is timed with --count 0 skipped, so only seeds that make one are timed.
OUT=research/out/native-check/speed-native.jsonl
SEEDS=${SEEDS:-3}
: > $OUT
for n in 6 7 8 9; do
  for kind in oneshot classic; do
    place=black; [ $kind = classic ] && place=both
    for s in $(seq 1 "$SEEDS"); do
      t0=$(perl -MTime::HiRes=time -e 'printf "%d", time*1000')
      line=$(./native/target/release/ba $kind --size ${n}x$n --difficulty hard --place $place --seed $s --count 1 --threads 1 | head -1)
      t1=$(perl -MTime::HiRes=time -e 'printf "%d", time*1000')
      case "$line" in *"\"seed\":$s,"*) ok=true ;; *) ok=false ;; esac
      echo "{\"size\":$n,\"kind\":\"$kind\",\"seed\":$s,\"ok\":$ok,\"ms\":$((t1 - t0))}" >> $OUT
    done
  done
done
