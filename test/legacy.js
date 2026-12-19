// Runs the hand-rolled suites (plain Node scripts that exit non-zero on failure) as vitest tests.
// New tests are vitest files; move a suite over when you next change it and drop it from its list.
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

export function runLegacy(dir, suites, { concurrent = false, timeout = 180_000 } = {}) {
  const run = concurrent ? test.concurrent : test;
  for (const [file, ...args] of suites) {
    run(`${file}${args.length ? ` ${args.join(' ')}` : ''}`, () => new Promise((resolve, reject) => {
      execFile(process.execPath, [`test/${dir}/${file}`, ...args], { cwd: ROOT, maxBuffer: 64 << 20 }, (error, stdout, stderr) => {
        if (!error) return resolve();
        // Prefixed so vitest doesn't read the child's stack lines as its own and try to source-map them.
        const lines = `${stdout}${stderr}`.trim().split('\n');
        const failed = lines.slice(0, -40).filter((line) => /^\s*FAIL\b/.test(line));
        const output = [...failed, ...(failed.length ? ['…'] : []), ...lines.slice(-40)].map((line) => `│ ${line}`).join('\n');
        const failure = new Error(`exit ${error.code ?? error.signal}\n${output}`);
        failure.stack = failure.message;
        reject(failure);
      });
    }), timeout);
  }
}
