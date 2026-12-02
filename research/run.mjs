// Run a research search with its progress bar on this shell's output:
//   node research/run.mjs <vitest filter> <progress name>
// e.g. node research/run.mjs mixed-palette mixed-palette. Vitest's own output goes to
// research/out/<progress name>.log; the bar (research/wall-palette/progress.mjs) prints here.
import { spawn } from 'node:child_process';
import { openSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const [filter, name = filter] = process.argv.slice(2);
const root = fileURLToPath(new URL('..', import.meta.url));
const log = openSync(`${root}research/out/${name}.log`, 'w');
const search = spawn('npx', ['vitest', 'run', '--config', 'research/vitest.config.ts', filter], { cwd: root, stdio: ['ignore', log, log] });
const bar = spawn('node', ['research/wall-palette/progress.mjs', name], { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] });
search.on('exit', (code) => {
  setTimeout(() => {
    bar.kill();
    console.log(`\nsearch finished (exit ${code}); log: research/out/${name}.log`);
    process.exit(code ?? 1);
  }, 1500);
});
