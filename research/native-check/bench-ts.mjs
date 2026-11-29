// The TS on every core: each bench.test.ts job run as one process per core, each taking every
// k-th seed. A job's time is its slowest process's (not counting start-up), its finds the sum.
// Output: native-check/bench-ts-all.json, which bench.mjs shows beside the one-process times.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
const OUT = 'research/out/native-check';
const k = cpus().length;
const jobs = Object.keys(JSON.parse(readFileSync(`${OUT}/bench-ts.json`, 'utf8')));
const run = (job, i) =>
  new Promise((done, fail) => {
    const c = spawn('npx', ['vitest', 'run', '--config', 'research/vitest.config.ts', 'native-check/bench.test'], {
      env: { ...process.env, BENCH_JOB: job, BENCH_SHARD: `${i}/${k}` },
      stdio: 'ignore',
    });
    c.on('exit', (code) => (code ? fail(new Error(`${job} shard ${i} failed`)) : done(JSON.parse(readFileSync(`${OUT}/bench-ts-shard-${i}.json`, 'utf8'))[job])));
  });
const out = {};
for (const job of jobs) {
  const rs = await Promise.all(Array.from({ length: k }, (_, i) => run(job, i)));
  out[job] = { seeds: rs[0].seeds, finds: rs.reduce((a, r) => a + r.finds, 0), ms: Math.max(...rs.map((r) => r.ms)), processes: k };
  console.log(job, `${(out[job].ms / 1000).toFixed(2)}s`, `${out[job].finds} finds`);
  writeFileSync(`${OUT}/bench-ts-all.json`, JSON.stringify(out, null, 1));
}
