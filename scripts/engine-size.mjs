#!/usr/bin/env node
// The engine's size against its ceiling (issue #801). `node scripts/engine-size.mjs --base origin/main` prints the PR
// section « Ajouts / retraits / effet sur la durée »; `--write` records the current size as the ceiling (in a PR that
// waits for the owner's « ok »). Only tracked files count: a local scratch file never does.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { measure, engineSection, CEILING_FILE } from './lib/engine-size.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
const readOr = (fn) => { try { return fn(); } catch { return null; } };

// The working tree's size (tracked files), or a commit's when `ref` is given.
export function measureTree(ref = null) {
  const files = (ref ? git('ls-tree', '-r', '--name-only', ref) : git('ls-files')).split('\n').filter(Boolean);
  const read = ref ? (p) => readOr(() => git('show', `${ref}:${p}`)) : (p) => readOr(() => readFileSync(`${ROOT}${p}`, 'utf8'));
  return measure(files, read);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const now = measureTree();
  if (args.includes('--write')) {
    writeFileSync(`${ROOT}${CEILING_FILE}`, JSON.stringify(now, null, 2) + '\n');
    console.log(`${CEILING_FILE} written`);
  } else {
    const at = args.indexOf('--base');
    const base = at >= 0 && args[at + 1] ? measureTree(args[at + 1]) : null;
    const ceiling = readOr(() => JSON.parse(readFileSync(`${ROOT}${CEILING_FILE}`, 'utf8')));
    console.log(engineSection(now, ceiling, base));
  }
}
