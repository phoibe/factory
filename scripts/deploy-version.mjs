#!/usr/bin/env node
// The deploy job of relay.yml (issue #790): what the project's « Déployer » command gets.
//   node scripts/deploy-version.mjs                    DEPLOY env (decide's job output): writes version= and sha= to GITHUB_OUTPUT
//   node scripts/deploy-version.mjs --command <file>   prints the project's deploy command from its rules (default branch)
// The command is run by bash with the version as $1 and in FACTORY_VERSION. Both values are checked here: a version is
// three numbers, a commit forty hexadecimal characters, so nothing else ever reaches a shell or a checkout.
import { appendFileSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromJobOutput } from './lib/job-output.mjs';
import { resolveConfig, parseRawConfig } from './lib/config.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export function deployTarget(raw) {
  let d = null;
  try { d = JSON.parse(fromJobOutput(raw) || 'null'); } catch { return null; }
  const version = String(d?.version || '');
  const sha = String(d?.sha || '');
  if (!/^\d+\.\d+\.\d+$/.test(version) || !/^[0-9a-f]{40}$/.test(sha)) return null;
  return { version, sha };
}

export function deployCommand(text) {
  const catalog = JSON.parse(readFileSync(join(ROOT, 'packs/catalog.json'), 'utf8'));
  return resolveConfig(parseRawConfig(text).raw, catalog).config.commands?.deploy || null;
}

function main() {
  const args = process.argv.slice(2);
  const i = args.indexOf('--command');
  if (i >= 0) {
    const cmd = deployCommand(readFileSync(args[i + 1], 'utf8'));
    if (!cmd) { console.error('::error::Le projet n\'a pas de commande « Déployer ».'); process.exit(1); }
    process.stdout.write(`${cmd}\n`);
    return;
  }
  const target = deployTarget(process.env.DEPLOY);
  if (!target) { console.error('::error::Version à déployer illisible.'); process.exit(1); }
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `version=${target.version}\nsha=${target.sha}\n`);
  console.log(`Version ${target.version} (${target.sha.slice(0, 7)})`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
