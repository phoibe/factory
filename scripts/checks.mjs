#!/usr/bin/env node
// Runs the automated checks enabled in factory.config.json inside a project checkout.
// Usage: node scripts/checks.mjs <projectDir> [--config <path>] [--base <ref>] [--head <ref>] [--results <file>] [--full]
// --full: the project's « Suite complète » (its full command, else every check with accessibility and journeys).
//        node scripts/checks.mjs <projectDir> [--config <path>] --retry <file>
// The rules come from --config (the default branch's copy, so a PR cannot switch its own checks off).
// --base/--head: the stack sheet check compares the PR's own head (default HEAD) with where it started.
// --results <file>: first pass of the relay. Every result is saved to the file; when a check that runs something is
// red, `retry=true` goes to GITHUB_OUTPUT, no summary is written and the process ends green, so that the next step
// (--retry) re-runs only those checks once (« relance ») on the same commit. Green on the relance = « instable ».
// Without --results (stable.yml, test.yml): a single pass, as before. Whenever the process ends by itself,
// `done=true` goes to GITHUB_OUTPUT (its absence tells the relay the step hit its time limit).
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveConfig } from './lib/config.mjs';
import { toJobOutput } from './lib/job-output.mjs';
import { isNetworkFailure, CANT_RUN_HERE } from './lib/outage.mjs';
import { isManifest, stackVerdict, STACK_FILE } from './lib/stack.mjs';
import { findSecrets, NOT_A_SECRET } from './lib/secrets.mjs';
import { effectiveProduction } from './lib/config-core.mjs';
import { textOnly, LIGHT_LINE } from './lib/mix.mjs';
import { deliveryOf, uiPathsOf } from '../panel/stack.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const CHECKS = [
  { id: 'typecheck', label: 'Types', script: 'typecheck' },
  { id: 'lint', label: 'Lint', script: 'lint' },
  { id: 'test', label: 'Tests', script: 'test' },
  { id: 'build', label: 'Build', script: 'build' },
  { id: 'a11y', label: 'Accessibilité', script: 'test:a11y' },
  // The user journeys written from each spec's acceptance criteria. A project from before them has none yet: the
  // next build adds the script, so its absence is noted but never turns the checks red.
  { id: 'e2e', label: 'Parcours', script: 'test:e2e', optional: true },
  // Vulnerable libraries are searched each night, off the delivery path (scripts/vulns.mjs, issue #904).
];

// The checks a project's own « Contrôles rapides » command stands for (issue #790).
const QUICK = ['typecheck', 'lint', 'test', 'build'];

// Which commands to run for the enabled checks; a check whose npm script is missing is reported as missing.
// `commands`: the project's own (config.commands). `full`: the « Suite complète », run before a release or on demand:
// its command with the known flaws, or else every usual check, accessibility and journeys included.
// `light` (issue #907, lightChecks): the tests only, or the project's own « Contrôles rapides » command that holds them.
export function planChecks(enabled, pkg, { commands = {}, full = false, light = false } = {}) {
  const scripts = pkg?.scripts || {};
  const own = full ? (commands.full ? { id: 'full', label: 'Suite complète', cmd: commands.full } : null) : (commands.quick ? { id: 'quick', label: 'Contrôles rapides', cmd: commands.quick } : null);
  const on = light ? { test: enabled.test } : full && !own ? { ...enabled, a11y: true, e2e: true } : enabled;
  const replaced = own ? (full ? CHECKS.map((c) => c.id) : QUICK) : [];
  const head = own ? [{ id: own.id, label: own.label, run: ['bash', '-c', own.cmd] }] : [];
  return [...head, ...CHECKS.filter((c) => on[c.id] && !replaced.includes(c.id)).map((c) => {
    if (!scripts[c.script]) return { ...c, missing: true, ...(c.optional ? { skipped: true } : {}) };
    return { ...c, run: ['npm', 'run', c.script] };
  })];
}

// Issue #907: the card of a project on approval whose change is text only runs only its tests. The « Suite complète »
// still runs before each release; an automatic project (its merge is its release) keeps every check. In doubt, all.
export function lightChecks({ full = false, config = {}, delivery = null, changed = null }) {
  return !full && effectiveProduction(config, delivery) === 'approval' && textOnly(changed);
}

// The files the PR changes since where it started (both sides of a rename): null when that start is unknown.
export function changedFiles(dir, baseRef, headRef = 'HEAD') {
  if (!baseRef) return null;
  const r = spawnSync('git', ['-c', 'core.quotePath=false', 'diff', '--name-only', '--no-renames', '-z', baseRef, headRef], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return r.status === 0 ? r.stdout.split('\0').filter(Boolean) : null;
}

// « CLAUDE.md de 300 lignes au plus » (issue #790): the instructions every agent reads stay short. No file: green.
export const CLAUDE_MD_MAX = 300;
export function claudeMdResult(dir) {
  const label = `CLAUDE.md (${CLAUDE_MD_MAX} lignes au plus)`;
  const path = join(dir, 'CLAUDE.md');
  if (!existsSync(path)) return { label, status: 'pass', note: 'pas de CLAUDE.md' };
  const text = readFileSync(path, 'utf8');
  const lines = text === '' ? 0 : text.replace(/\n$/, '').split('\n').length;
  return lines > CLAUDE_MD_MAX
    ? { label, status: 'fail', note: `${lines} lignes : raccourcissez-le à ${CLAUDE_MD_MAX} lignes au plus` }
    : { label, status: 'pass', note: `${lines} lignes` };
}

// The project's own checks, set in the panel (« Contrôles supplémentaires »): run after the usual ones, by bash at the
// root of the project. The rules come from the default branch, so a PR can neither add nor change one.
export function planExtraChecks(config) {
  return (config.extraChecks || []).filter((x) => x.enabled).map((x) => ({ id: 'extra', label: x.label, run: ['bash', '-c', x.command] }));
}

export function summary(results) {
  const icon = { pass: '✅', fail: '❌', missing: '⚠️', skipped: '➖', elsewhere: '⏸️', flaky: '🔁' };
  const note = { missing: (r) => `script npm « ${r.script} » absent`, skipped: () => 'pas encore de tests (ajoutés à la prochaine construction)', elsewhere: () => 'serveur du projet déconnecté, relancé quand il revient', flaky: () => 'instable : a échoué, puis est passé à la relance' };
  const rows = results.map((r) => `| ${r.label} | ${icon[r.status]} ${r.note || note[r.status]?.(r) || ''} |`);
  return ['### Contrôles automatiques', '', '| Contrôle | Résultat |', '| --- | --- |', ...rows].join('\n');
}

// How to get a browser for the accessibility check. `--with-deps` used to install ~20 MB of system fonts from a slow
// Ubuntu mirror on every run (3 to 4 minutes); the GitHub runner can usually start Chromium without them, so the
// system packages are installed only when a trial launch fails.
// Issue #929: the « Suite complète » gets the three engines (Chromium, WebKit, Firefox), so that nothing a release
// check asks for is skipped there; the PR checks keep Chromium alone.
export const ALL_ENGINES = ['chromium', 'webkit', 'firefox'];
export function browserSetup(pkg, { full = false, engines = full ? ALL_ENGINES : ['chromium'] } = {}) {
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
  const lib = deps.playwright ? 'playwright' : deps['@playwright/test'] ? '@playwright/test' : null;
  if (!lib) return null;
  const launches = engines.map((e) => `.then(() => p.${e}.launch()).then((b) => b.close())`).join('');
  const launch = `import('${lib}').then((p) => Promise.resolve()${launches}).catch((e) => { console.error(e.message); process.exit(1); })`;
  return {
    engines,
    install: ['npx', 'playwright', 'install', ...engines],
    probe: ['node', '--input-type=module', '-e', launch],
    deps: ['npx', 'playwright', 'install-deps', ...engines],
  };
}

// The browsers to set up for a plan: the full suite whenever the project has Playwright (its own full command may
// use them), the other checks only for an accessibility or journey check that runs.
export function browserFor(plan, pkg, { full = false, engines = ALL_ENGINES } = {}) {
  if (full) return browserSetup(pkg, { engines });
  return plan.some((c) => (c.id === 'a11y' || c.id === 'e2e') && c.run) ? browserSetup(pkg) : null;
}

// The engines of a full suite (issue #929, the owner's choice): WebKit and Firefox only when one of the interface files
// the project declares (STACK.md, « Fichiers d'interface ») changed since the last commit where they were played green.
// Nothing declared, no such commit, or a comparison that failed: the three engines.
// An entry the factory cannot read as a folder or file of the checkout (« /web/ », a glob, « . », a word) also plays
// the three engines: a doubt never skips them.
export function suiteEngines({ uiPaths = [], changed = null, exists = () => true }) {
  if (!uiPaths.length || !changed) return ALL_ENGINES;
  if (uiPaths.some((p) => /^\/|[*?[\]{}]/.test(p) || /^\.\/?$/.test(p) || !exists(p))) return ALL_ENGINES;
  const under = (f, p) => { const d = p.replace(/^\.\//, '').replace(/\/+$/, ''); return f === d || f.startsWith(`${d}/`); };
  return changed.some((f) => uiPaths.some((p) => under(f, p))) ? ALL_ENGINES : ['chromium'];
}

// Steps that only download things (dependencies, the browser): when they fail with a clear
// network or GitHub error, the code is not at fault and the relay retries instead of sending the agent (issue #213).
// The project's own checks never count as an outage, even when their output mentions the network.
const DOWNLOADS = ['install', 'browser'];
export const isOutage = (step, status, output) => status !== 0 && DOWNLOADS.includes(step) && isNetworkFailure(output);

// A check that ends with CANT_RUN_HERE says it can only run on the project's own machine (its server, away right now):
// not the code's fault, the relay retries once that machine is back. Only when nothing else is red: a real failure
// still goes to the agent.
// An unstable check (« instable »: red, then green on the relance) counts as green.
export function verdict(results) {
  const green = (r) => r.status === 'pass' || r.status === 'skipped' || r.status === 'flaky';
  if (results.every(green)) return 'pass';
  return results.every((r) => green(r) || r.status === 'elsewhere') ? 'server' : 'fail';
}

// The relance: only a red check that runs something is re-run (never the stack sheet, a missing script, a check
// waiting for the project's server, nor an outage, which has already ended the process).
export const retryable = (results) => results.map((r, i) => (r.status === 'fail' && r.run ? i : -1)).filter((i) => i >= 0);

// Re-runs each retryable check once with `runOne(result)` ('pass' | 'fail' | 'elsewhere'); green this time = 'flaky'.
export function retryPass(results, runOne) {
  const again = new Set(retryable(results));
  return results.map((r, i) => {
    if (!again.has(i)) return r;
    const status = runOne(r);
    return { ...r, status: status === 'pass' ? 'flaky' : status };
  });
}

export const flakyLabels = (results) => results.filter((r) => r.status === 'flaky').map((r) => r.label);
const statusOf = (code) => (code === 0 ? 'pass' : code === CANT_RUN_HERE ? 'elsewhere' : 'fail');

// The stack sheet check (issue #242): the PR's manifests and STACK.md against where it started (`baseRef`, its merge base, fetched
// by relay.yml). Without that branch at hand the check is skipped, never red. `headRef` is the PR's own head: once the
// target branch is merged into the checkout (the « mélange »), HEAD also holds the libraries added by others.
export function stackFromGit(dir, baseRef, headRef = 'HEAD') {
  const git = (...a) => spawnSync('git', a, { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const side = (ref) => {
    const list = git('ls-tree', '-r', '--name-only', ref);
    if (list.status !== 0) return null;
    const paths = list.stdout.split('\n').filter(Boolean);
    const show = (p) => { const r = git('show', `${ref}:${p}`); return r.status === 0 ? r.stdout : null; };
    const files = Object.fromEntries(paths.filter(isManifest).map((p) => [p, show(p)]));
    return { files, sheet: paths.includes(STACK_FILE) ? show(STACK_FILE) : null };
  };
  const base = baseRef ? side(baseRef) : null;
  const head = side(headRef);
  if (!base || !head) return { status: 'skip', added: [], removed: [] };
  return stackVerdict({ base, head });
}

// The « Recherche de secrets » (issue #902): only the lines the PR adds since where it started (`baseRef`), read before
// any of the project's code runs. Without that starting point it is skipped, never red. `found`: files and lines only.
export function secretsResult(dir, baseRef, headRef = 'HEAD') {
  const label = 'Recherche de secrets';
  if (!baseRef) return { label, status: 'skipped', note: 'pas de point de départ à comparer', found: [] };
  const r = spawnSync('git', ['-c', 'core.quotePath=false', 'diff', '--no-color', '--no-ext-diff', '--no-textconv', '-U0', baseRef, headRef], { cwd: dir, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) return { label, status: 'skipped', note: 'point de départ introuvable', found: [] };
  const found = findSecrets(r.stdout).map(({ file, line }) => ({ file, line }));
  return found.length
    ? { label, status: 'fail', note: `${found.length} secret${found.length > 1 ? 's' : ''} possible${found.length > 1 ? 's' : ''} (fichier et ligne dans le détail)`, found }
    : { label, status: 'pass', note: 'rien dans les lignes ajoutées', found };
}

// One line for the owner when the sheet was forgotten (shown in the checks' log and summary).
export function stackMessage(v) {
  if (v.sheetLost) return `La fiche stack (${STACK_FILE}) a été supprimée : remettez-la.`;
  const names = (l) => l.map((x) => x.replace(/^\w+:/, '')).join(', ');
  const what = [v.added.length ? `ajoutées : ${names(v.added)}` : '', v.removed.length ? `retirées : ${names(v.removed)}` : ''].filter(Boolean).join(' ; ');
  return `Fiche stack pas mise à jour (bibliothèques ${what}) : mettez à jour ${STACK_FILE} dans la même PR.`;
}

function main() {
  const args = process.argv.slice(2);
  const VALUED = ['--config', '--base', '--head', '--results', '--retry', '--browsers-base'];
  const full = args.includes('--full');
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
  const projectDir = resolve(args.find((a, i) => !a.startsWith('--') && !VALUED.includes(args[i - 1])) || '.');
  const resultsFile = opt('--results');
  const retryFile = opt('--retry');
  const output = (line) => { if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`); };
  // Ended by itself (green, red or outage): a step without it was stopped by its time limit.
  process.on('exit', () => output('done=true'));
  // The tested code is the project's: it never writes the job's outputs nor the next steps' environment (review #813).
  const env = { ...process.env, CI: 'true' };
  delete env.GITHUB_OUTPUT;
  delete env.GITHUB_ENV;
  delete env.GITHUB_PATH;
  const run = (cmd) => spawnSync(cmd[0], cmd.slice(1), { cwd: projectDir, stdio: 'inherit', env }).status;
  // A download step: its output is kept to tell an outage from a real error (then shown as usual).
  const fetchStep = (cmd) => {
    const r = spawnSync(cmd[0], cmd.slice(1), { cwd: projectDir, stdio: ['inherit', 'pipe', 'pipe'], env, maxBuffer: 256 * 1024 * 1024 });
    process.stdout.write(r.stdout || '');
    process.stderr.write(r.stderr || '');
    return { status: r.status ?? 1, output: `${r.stdout || ''}\n${r.stderr || ''}${r.error ? `\n${r.error.message}` : ''}` };
  };
  const outage = (what) => {
    console.log(`::error::${what} : GitHub ou le réseau n'a pas répondu (panne passagère, pas un problème de code).`);
    output('transient=true');
    process.exit(1);
  };
  // One check in its own log group. The relance runs it the same way, in a group titled « <label> (relance) ».
  const runCheck = (c, retry = false) => {
    const extra = c.id === 'extra';
    console.log(`::group::${c.label}${retry ? ' (relance)' : extra ? ' (contrôle supplémentaire)' : ''}`);
    if (extra) console.log(`$ ${c.run[2]}`);
    const status = statusOf(run(c.run));
    console.log('::endgroup::');
    if (status === 'fail') console.log(`::error::${c.label} : échec${extra ? ' (contrôle supplémentaire du projet)' : ''}${retry ? ' à la relance aussi' : ''}`);
    if (status === 'elsewhere') console.log(`::error::${c.label} : ne tourne que sur le serveur du projet, déconnecté en ce moment (je relance quand il revient)`);
    if (retry && status === 'pass') console.log(`::warning::${c.label} : a échoué puis est passé à la relance, contrôle instable`);
    return status;
  };
  const finish = (results) => {
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary(results) + '\n');
    const flaky = flakyLabels(results);
    if (flaky.length) output(`flaky=${toJobOutput(JSON.stringify(flaky))}`);
    const end = verdict(results);
    if (end === 'server') output('transient=server');
    process.exit(end === 'pass' ? 0 : 1);
  };
  // End of the first pass. With --results, a red check that can be re-run waits for the relance step.
  const firstPassDone = (results) => {
    if (resultsFile) {
      writeFileSync(resultsFile, JSON.stringify({ results }));
      // A red without a command (secrets, stack sheet) is final now: the tested code can reach that file (#990).
      if (retryable(results).length && results.every((r) => r.status !== 'fail' || r.run)) {
        output('retry=true');
        process.exit(0);
      }
    }
    finish(results);
  };

  if (retryFile) {
    // The relance: same checkout, already installed; only the red checks of the first pass run again.
    const { results } = JSON.parse(readFileSync(retryFile, 'utf8'));
    finish(retryPass(results, (c) => runCheck(c, true)));
  }

  // Always on, whatever the rules: the sheet must follow the libraries (issue #242).
  const stack = stackFromGit(projectDir, opt('--base'), opt('--head') || 'HEAD');
  const stackResult = { label: 'Fiche stack', status: stack.status === 'fail' ? 'fail' : stack.status === 'skip' ? 'skipped' : 'pass', note: stack.status === 'skip' ? 'pas de fiche à comparer' : '' };
  if (stack.status === 'fail') console.log(`::error::${stackMessage(stack)}`);
  const catalog = JSON.parse(readFileSync(join(ROOT, 'packs/catalog.json'), 'utf8'));
  const cfgPath = opt('--config') || join(projectDir, 'factory.config.json');
  let raw = {};
  try { raw = JSON.parse(readFileSync(cfgPath, 'utf8')); } catch { console.log('::warning::Règles illisibles, valeurs par défaut utilisées.'); }
  const { config } = resolveConfig(raw, catalog);
  // Computed here, nothing to install: the CLAUDE.md every agent reads stays short.
  const claudeMd = config.checks.claudeMd ? [claudeMdResult(projectDir)] : [];
  for (const r of claudeMd) if (r.status === 'fail') console.log(`::error::${r.label} : ${r.note}`);
  // Before the install: no code of the project has run yet. Its finds go to the report as files and lines only.
  const secrets = config.checks.secrets ? [secretsResult(projectDir, opt('--base'), opt('--head') || 'HEAD')] : [];
  for (const r of secrets) {
    for (const f of r.found) console.log(`::error::Recherche de secrets : ${f.file} ligne ${f.line}. Un vrai secret se retire du code ; un faux secret d'exemple se marque « ${NOT_A_SECRET} » sur sa ligne, avec la raison dans le résumé de la PR.`);
    if (r.found.length) output(`leaks=${toJobOutput(JSON.stringify(r.found.slice(0, 20)))}`);
  }
  const pkgPath = join(projectDir, 'package.json');
  if (!existsSync(pkgPath)) {
    console.log("::error::Pas de package.json : aucun script ne lance les contrôles de ce projet (typecheck, lint, test, build, test:a11y). Un projet sans npm les branche par un package.json sans dépendance qui lance ses propres outils (voir l'étape « fiche stack »).");
    process.exit(1);
  }
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  const install = fetchStep(existsSync(join(projectDir, 'package-lock.json')) ? ['npm', 'ci'] : ['npm', 'install']);
  if (isOutage('install', install.status, install.output)) outage("L'installation des dépendances");
  if (install.status !== 0) {
    console.log("::error::L'installation des dépendances a échoué.");
    process.exit(1);
  }
  // The checkout's stack sheet is the target branch's: a text only change cannot change it (lib/mix.mjs isTextFile).
  let delivery = null;
  let sheet = '';
  try { sheet = readFileSync(join(projectDir, 'STACK.md'), 'utf8'); delivery = deliveryOf(sheet); } catch { /* no sheet: automatic */ }
  const light = lightChecks({ full, config, delivery, changed: changedFiles(projectDir, opt('--base'), opt('--head') || 'HEAD') });
  if (light) {
    console.log(`::notice::${LIGHT_LINE}`);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${LIGHT_LINE}\n\n`);
    output('light=true');
  }
  const plan = planChecks(config.checks, pkg, { commands: config.commands || {}, full, light });
  // The browsers-base is a commit the factory remembered (relay state), never one the tested code chose.
  const since = /^[0-9a-f]{40}$/.test(opt('--browsers-base') || '') ? opt('--browsers-base') : null;
  const engines = full ? suiteEngines({ uiPaths: uiPathsOf(sheet), changed: changedFiles(projectDir, since), exists: (p) => existsSync(join(projectDir, p)) }) : ['chromium'];
  if (full) {
    // Said before any code of the project runs; the project's full command plays only these engines.
    output(`browsers=${engines.length > 1 ? 'all' : 'chromium'}`);
    env.FACTORY_BROWSERS = engines.join(' ');
    console.log(engines.length > 1 ? '::notice::Suite complète sur Chromium, WebKit et Firefox.' : "::notice::Suite complète sur Chromium seul : aucun fichier d'interface n'a changé depuis le dernier passage vert de WebKit et Firefox.");
  }
  const browser = browserFor(plan, pkg, { full, engines });
  if (browser) {
    const got = fetchStep(browser.install);
    if (isOutage('browser', got.status, got.output)) outage('Le téléchargement du navigateur');
    if (run(browser.probe) !== 0) {
      console.log(`${browser.engines.length > 1 ? 'Un navigateur' : 'Chromium'} ne démarre pas sans paquets système : installation (plus lente).`);
      run(browser.deps);
    }
  }
  const results = [stackResult, ...claudeMd, ...secrets.map(({ found, ...r }) => r)];
  for (const c of plan) {
    if (c.skipped) { results.push({ ...c, status: 'skipped' }); console.log(`::notice::Script npm « ${c.script} » absent : pas encore de ${c.label.toLowerCase()} à rejouer.`); continue; }
    if (c.missing) { results.push({ ...c, status: 'missing' }); console.log(`::error::Script npm « ${c.script} » absent.`); continue; }
    results.push({ ...c, status: runCheck(c) });
  }
  for (const c of planExtraChecks(config)) results.push({ ...c, status: runCheck(c) });
  firstPassDone(results);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
