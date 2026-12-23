#!/usr/bin/env node
// The deploy job of relay.yml (issue #790): what the project's « Déployer » command gets.
//   node scripts/deploy-version.mjs                    DEPLOY env (decide's job output): writes version= and sha= to GITHUB_OUTPUT
//   node scripts/deploy-version.mjs --command <file>   prints the project's deploy command from its rules (default branch)
//   node scripts/deploy-version.mjs --command <file> --check   prints its dry run (`deployCheck`, issue #906), or nothing
//   node scripts/deploy-version.mjs --shortcut         in the project's checkout, DEPLOY env: says in the log whether the
//                                                      tests are replayed, and writes tested= to GITHUB_OUTPUT when not (#859)
// The command is run by bash with the version as $1 and in FACTORY_VERSION. Both values are checked here: a version is
// three numbers, a commit forty hexadecimal characters, so nothing else ever reaches a shell or a checkout.
import { appendFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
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
  if (!/^\d+\.\d+\.\d+$/.test(version) || !SHA.test(sha)) return null;
  const tested = SHA.test(String(d?.tested || '')) ? d.tested : null;
  const untested = Object.hasOwn(UNTESTED, String(d?.untested)) ? d.untested : null;
  return { version, sha, tested, untested };
}

const SHA = /^[0-9a-f]{40}$/;
const UNTESTED = { 'other-version': 'dernière suite verte sur une autre version', none: 'aucune suite verte', red: 'la dernière suite était rouge' };

// Issue #859: the four conditions of the shortcut. The full suite green on the commit deployed (`tested`, sent by the
// factory for a green pass on it or just before its changelog cut, #875), the checkout on that very commit, nothing modified.
// Anything else: the tests run again, and the line says why.
export function shortcut({ tested = null, untested = null, sha, head, dirty }) {
  const short = String(sha).slice(0, 7);
  if (!tested) return { skip: false, line: `Tests rejoués : ${UNTESTED[untested] || UNTESTED.none}.` };
  if (tested !== sha) return { skip: false, line: `Tests rejoués : ${UNTESTED['other-version']}.` };
  if (head !== sha) return { skip: false, line: 'Tests rejoués : le code présent n\'est pas la version testée.' };
  if (dirty) return { skip: false, line: 'Tests rejoués : dossier modifié.' };
  return { skip: true, line: `Tests déjà verts sur cette version (${short}), non rejoués.` };
}

const commands = (text) => resolveConfig(parseRawConfig(text).raw, JSON.parse(readFileSync(join(ROOT, 'packs/catalog.json'), 'utf8'))).config.commands;
export const deployCommand = (text) => commands(text)?.deploy || null;
// Issue #906: the dry run of the deployment, run just before it on the same runner; it publishes nothing.
export const deployCheckCommand = (text) => commands(text)?.deployCheck || null;

function main() {
  const args = process.argv.slice(2);
  const i = args.indexOf('--command');
  if (i >= 0) {
    const text = readFileSync(args[i + 1], 'utf8');
    if (!deployCommand(text)) { console.error('::error::Le projet n\'a pas de commande « Déployer ».'); process.exit(1); }
    const cmd = args.includes('--check') ? deployCheckCommand(text) : deployCommand(text);
    if (cmd) process.stdout.write(`${cmd}\n`);
    return;
  }
  const target = deployTarget(process.env.DEPLOY);
  if (args.includes('--shortcut')) {
    // Read in the project's checkout (the working directory); a git failure counts as a modified folder.
    const git = (...a) => { try { return execFileSync('git', a, { encoding: 'utf8' }).trim(); } catch { return null; } };
    const status = git('status', '--porcelain');
    const r = target ? shortcut({ ...target, head: git('rev-parse', 'HEAD'), dirty: status !== '' }) : { skip: false, line: 'Tests rejoués : version à déployer illisible.' };
    console.log(r.line);
    if (r.skip && process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `tested=${target.sha}\n`);
    return;
  }
  if (!target) { console.error('::error::Version à déployer illisible.'); process.exit(1); }
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `version=${target.version}\nsha=${target.sha}\n`);
  console.log(`Version ${target.version} (${target.sha.slice(0, 7)})`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
