#!/usr/bin/env node
// Behind the npm test scripts (#937): `npm test -- <files>` runs only those files, `npm test` alone the whole suite.
// Usage: node tools/run-tests.mjs "<suite pattern>" [node --test options] [files]
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// The node --test options whose value may follow as the next argument (it is no file).
const VALUED = new Set(['--test-name-pattern', '--test-skip-pattern', '--test-reporter', '--test-reporter-destination',
  '--test-concurrency', '--test-timeout', '--test-shard', '--test-isolation', '--test-coverage-include', '--test-coverage-exclude',
  '--test-global-setup', '--env-file', '--import', '--require', '-r']);

export function testArgs(suite, argv) {
  const options = [];
  const files = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('-')) { files.push(a); continue; }
    options.push(a);
    if (VALUED.has(a) && i + 1 < argv.length) { options.push(argv[i + 1]); i += 1; }
  }
  return ['--test', ...options, ...(files.length ? files : [suite])];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [suite, ...rest] = process.argv.slice(2);
  const r = spawnSync(process.execPath, testArgs(suite, rest), { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}
