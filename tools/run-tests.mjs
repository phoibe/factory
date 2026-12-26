#!/usr/bin/env node
// Behind the npm test scripts (#937): `npm test -- <files>` runs only those files, `npm test` alone the whole suite.
// Usage: node tools/run-tests.mjs "<suite pattern>" [node --test options] [files]
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// A file is a test file's path (or a path that exists), never the value of the option before it: whatever that option,
// a value taken for a file would drop the suite pattern and run a bare node --test (review of #937).
const FILE_VALUED = new Set(['--import', '--require', '-r', '--loader', '--experimental-loader', '--test-reporter-destination',
  '--test-global-setup', '--env-file']);
const looksLikeFile = (a) => /\.(?:[cm]?[jt]s|tsx?)$/.test(a) || existsSync(a);

export function testArgs(suite, argv) {
  const options = [];
  const files = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const prev = argv[i - 1];
    const value = prev?.startsWith('-') && !prev.includes('=') && (FILE_VALUED.has(prev) || !looksLikeFile(a));
    if (a.startsWith('-') || value) options.push(a);
    else files.push(a);
  }
  return ['--test', ...options, ...(files.length ? files : [suite])];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [suite, ...rest] = process.argv.slice(2);
  const r = spawnSync(process.execPath, testArgs(suite, rest), { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}
