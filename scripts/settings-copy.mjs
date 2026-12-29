#!/usr/bin/env node
// The settings copy (issue #905, docs/adr/0073, GLOSSARY « Copie des réglages »). Three commands:
// - `save`, in the Monday sync of each project (sync.yml) and of the factory, with the project's own token: its labels,
//   its variables (from `toJSON(vars)`), the names of its secrets, the rules of its github-pages environment and the
//   general settings, written as settings.json on the project's own branch COPY_BRANCH (never merged, no central list);
// - `check`, on the 1st of the month in the factory (update-skills.yml): reads the copy of the factory and of every
//   project the owner's key sees; a card tells the owner when one falls short, and closes once all is well;
// - `rebuild`, by hand (rebuild.yml): adds from each copy what has gone, never replaces a value, never touches a secret.
// The factory is public: its logs name a project by its hash only, and GitHub's error texts are never printed.
import { readdirSync, readFileSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { github } from './lib/github.mjs';
import { problemCards } from './lib/notify.mjs';
import { repoKey, RUNS_ON_VAR, KEYS_VAR, DEPLOY_VAR, DISK_VAR, STATUS_BRANCH, plural, unsaidText } from './lib/runners.mjs';
import { plainField } from './relay/shared.mjs';

export const COPY_BRANCH = 'factory-settings';
const FILE = 'settings.json';
const MAX_AGE_MS = 14 * 24 * 3600_000;
const ENV = 'github-pages';
// Recomputed by the factory itself (the dev server check, the server's disk reading): a stale copy would send jobs
// to a dead server.
const RECOMPUTED = [RUNS_ON_VAR, KEYS_VAR, DEPLOY_VAR, DISK_VAR];
const ROUTINES = [
  'Les routines Claude ne sont pas visibles depuis GitHub : recréez-les à la main sur https://claude.ai/code/routines.',
  "Une routine par projet, sur le dépôt du projet, avec le texte de lancement de la factory et un déclencheur « API ».",
  "Copiez l'adresse et la clé du déclencheur dans les secrets FACTORY_ROUTINE_URL et FACTORY_ROUTINE_TOKEN du projet.",
];
const HINTS = {
  CLAUDE_CODE_OAUTH_TOKEN: 'la commande « claude setup-token » sur votre ordinateur',
  FACTORY_ROUTINE_URL: 'le déclencheur « API » de la routine du projet',
  FACTORY_ROUTINE_TOKEN: 'le déclencheur « API » de la routine du projet',
  FACTORY_RUNNERS_TOKEN: 'docs/serveur-de-dev.md de la factory, partie 1',
};
const README = 'Copie des réglages de la factory pour ce projet (étiquettes, variables, noms des secrets), refaite chaque lundi. Jamais la valeur d\'un secret. Ne pas fusionner.\n';

const code = (e) => /-> (\d{3})/.exec(String(e?.message || e))?.[1] || 'network';
// A refusal of this token (no right, or not found): what it cannot see is not judged. Anything else stops the target.
const refused = (e) => ['401', '403', '404'].includes(code(e));

export function secretNames(texts) {
  const names = new Set();
  for (const t of texts) for (const m of String(t).matchAll(/secrets\.([A-Za-z_][A-Za-z0-9_]*)/g)) if (m[1] !== 'GITHUB_TOKEN') names.add(m[1]);
  return [...names].sort();
}
export const usedWorkflows = (text) => [...String(text).matchAll(/uses:\s*[\w.-]+\/[\w.-]+\/\.github\/workflows\/([\w.-]+\.ya?ml)@/g)].map((m) => m[1]);

export function buildCopy({ repo, now, labels = [], vars = {}, secrets = [], environment = null, general = null, incomplete = [] }) {
  const { quota: _readings, ...settings } = general || {};
  return {
    version: 1, copiedAt: new Date(now).toISOString(), repo,
    labels: labels.map((l) => ({ name: l.name, color: l.color, description: l.description || '' })),
    variables: Object.fromEntries(Object.entries(vars).filter(([k]) => !RECOMPUTED.includes(k)).sort()),
    secrets: secrets.map((name) => ({ name, where: `https://github.com/${repo}/settings/secrets/actions${HINTS[name] ? ` (valeur : ${HINTS[name]})` : ''}` })),
    environments: environment ? { [ENV]: environment } : {},
    ...(general ? { general: settings } : {}),
    routines: ROUTINES,
    ...(incomplete.length ? { incomplete } : {}),
  };
}

// `live`: what the project holds now, each part absent when this token cannot see it.
export function copyProblems(copy, live, now) {
  if (copy === undefined) return ['aucune copie'];
  if (!copy || !Array.isArray(copy.labels) || !copy.variables || typeof copy.variables !== 'object' || !Array.isArray(copy.secrets)) return ['copie illisible ou incomplète'];
  const at = Date.parse(copy.copiedAt);
  if (Number.isNaN(at)) return ['copie sans date lisible'];
  if (now - at > MAX_AGE_MS) return ['copie de plus de deux semaines'];
  // An environment the project's token may not read (a private project) is not a part the copy could have held.
  const notRead = (Array.isArray(copy.incomplete) ? copy.incomplete : []).filter((p) => p !== 'environments');
  const out = notRead.length ? [`copie incomplète (${notRead.map(plainField).join(', ')} non lus)`] : [];
  const labels = (live.labels || []).map((l) => l.name).filter((n) => !copy.labels.some((l) => l.name === n));
  if (labels.length) out.push(`étiquettes absentes de la copie : ${labels.slice(0, 5).map(plainField).join(', ')}`);
  const vars = Object.keys(live.variables || {}).filter((n) => !RECOMPUTED.includes(n) && !(n in copy.variables));
  if (vars.length) out.push(`variables absentes de la copie : ${vars.slice(0, 5).map(plainField).join(', ')}`);
  if (live.environment && !copy.environments?.[ENV] && !copy.incomplete?.includes?.('environments')) out.push('règles de publication du tableau de bord absentes de la copie');
  return out;
}

async function readEnvironment(request, paginate, base) {
  const env = await request('GET', `${base}/environments/${ENV}`);
  if (!env) return null;
  const p = env.deployment_branch_policy;
  const branches = p?.custom_branch_policies ? (await paginate(`${base}/environments/${ENV}/deployment-branch-policies?per_page=100`, undefined, 'branch_policies')).map((b) => b.name) : [];
  return { protectedBranches: Boolean(p?.protected_branches), customBranches: Boolean(p?.custom_branch_policies), branches };
}

// The Monday copy. `gh`: the project's client (paths on {repo}); `workflows`: the texts of its workflow files.
export async function saveCopy({ gh, env, workflows, now = () => Date.now() }) {
  const incomplete = [];
  let vars = {};
  try { vars = JSON.parse(env.FACTORY_VARS); if (!vars || typeof vars !== 'object' || Array.isArray(vars)) throw new Error('not an object'); }
  catch { vars = {}; incomplete.push('variables'); }
  let environment = null;
  try { environment = await readEnvironment(gh.request, gh.paginate, '/repos/{repo}'); }
  catch (e) { if (!refused(e)) throw e; incomplete.push('environments'); }
  let general = null;
  const file = await gh.getContent(FILE, STATUS_BRANCH);
  try { general = file ? JSON.parse(Buffer.from(file.content, 'base64').toString('utf8')) : null; } catch { incomplete.push('general'); }
  const copy = buildCopy({ repo: env.GITHUB_REPOSITORY, now: now(), labels: await gh.paginate('/repos/{repo}/labels?per_page=100'), vars, secrets: secretNames(workflows), environment, general, incomplete });
  const text = JSON.stringify(copy, null, 2) + '\n';
  const previous = await gh.getContent(FILE, COPY_BRANCH);
  if (!previous && !(await gh.getBranch(COPY_BRANCH))) await gh.createOrphanBranch(COPY_BRANCH, { [FILE]: text, 'README.md': README });
  else await gh.request('PUT', `/repos/{repo}/contents/${FILE}`, { message: 'chore(factory): copie des réglages', content: Buffer.from(text).toString('base64'), branch: COPY_BRANCH, ...(previous ? { sha: previous.sha } : {}) });
  return { incomplete };
}

// A target: { id, name, repo, api: { request, paginate } }, `vars` its variables when the token cannot list them.
async function readCopy({ repo, api }) {
  const file = await api.request('GET', `/repos/${repo}/contents/${FILE}?ref=${COPY_BRANCH}`);
  if (!file) return undefined;
  try { return JSON.parse(Buffer.from(file.content, 'base64').toString('utf8')); } catch { return null; }
}
async function seen(read) {
  try { return await read(); } catch (e) { if (refused(e)) return undefined; throw e; }
}
async function readLive(t) {
  const base = `/repos/${t.repo}`;
  const variables = await seen(async () => Object.fromEntries((await t.api.paginate(`${base}/actions/variables?per_page=30`, undefined, 'variables')).map((v) => [v.name, v.value])));
  return {
    labels: await seen(() => t.api.paginate(`${base}/labels?per_page=100`)),
    variables: variables ?? t.vars,
    environment: await seen(() => readEnvironment(t.api.request, t.api.paginate, base)),
  };
}

// The detail goes to a card of each project concerned: the factory's is public and names none (issue #964).
// Returns how many projects could not get theirs. The factory's own must leave: a failure stops the run, red on GitHub.
async function tellProjects({ reports, kind, owner, log }) {
  let unsaid = 0;
  for (const { t, problem } of reports.filter((r) => !r.t.own)) {
    const told = await problemCards({ gh: t.gh, owner, author: owner, problems: { [kind]: problem }, log });
    if (problem && told[kind] !== (problem.done ? undefined : problem.level)) unsaid++;
  }
  return unsaid;
}

// `unreached`: the HTTP status of the key's refused list of projects, when it was refused: they were not checked. `gh`: the factory's client.
export async function checkCopies({ targets, unreached, gh, owner, now = () => Date.now(), log = console.log }) {
  const reports = [];
  for (const t of targets) {
    const k = await repoKey(String(t.id));
    let problems;
    try { problems = copyProblems(await readCopy(t), await readLive(t), now()); }
    catch (e) { problems = [`copie impossible à lire (GitHub ${code(e)})`]; }
    log(`${k}: ${problems.length ? `${problems.length} problem(s)` : 'ok'}`);
    reports.push({ t, problems, problem: problems.length ? { level: 'copy', title: 'Copie des réglages à revoir', text: `La copie des réglages de ce projet est à revoir : ${problems.join(' ; ')}. Elle est refaite chaque lundi, et je la vérifie le 1er du mois.` } : null });
  }
  const unsaid = await tellProjects({ reports, kind: 'copy', owner, log });
  const others = reports.filter((r) => !r.t.own && r.problem).length;
  const own = reports.find((r) => r.t.own)?.problems || [];
  const lines = [
    ...(unreached ? [`Projets non vérifiés : la clé de la factory est refusée ou GitHub ne répond pas (${unreached}).`] : []),
    ...(others ? [`${plural(others)} à revoir : chacun a sa propre carte, avec le détail.${unsaidText(unsaid)}`] : []),
    ...(own.length ? [`La factory elle-même : ${own.join(' ; ')}.`] : []),
  ];
  const told = await problemCards({ gh, owner, problems: { copy: lines.length ? { level: 'copy', title: 'Copie des réglages à revoir', text: `La copie des réglages est à revoir. ${lines.join(' ')} Les copies sont refaites chaque lundi, et je les vérifie le 1er du mois.` } : null }, log });
  if (lines.length && !told.copy) throw new Error('card not written');
  return lines;
}

// Creates one missing item: true when created, false when it was there already (a 409 or 422), null when refused.
async function add(write) {
  try { await write(); return true; } catch (e) {
    if (['409', '422'].includes(code(e))) return false;
    if (refused(e)) return null;
    throw e;
  }
}

export async function rebuildAll({ targets, unreached, gh, owner, now = () => Date.now(), log = console.log }) {
  const results = [];
  for (const t of targets) {
    const k = await repoKey(String(t.id));
    const r = { name: t.name, labels: [], variables: [], byHand: [] };
    results.push(r);
    try {
      const copy = await readCopy(t);
      if (!copy || !Array.isArray(copy.labels) || !copy.variables) { r.byHand.push('aucune copie lisible : rien recréé'); log(`${k}: no copy`); continue; }
      const live = await readLive(t);
      const base = `/repos/${t.repo}`;
      const labelsRefused = [];
      // Labels this token cannot read are never written blind.
      if (!live.labels && copy.labels.length) r.byHand.push("étiquettes non vérifiées (la clé n'a pas la permission « Issues ») : comparez avec la copie");
      for (const l of live.labels ? copy.labels : []) {
        if (live.labels.some((x) => x.name === l.name)) continue;
        const done = await add(() => t.api.request('POST', `${base}/labels`, { name: l.name, color: l.color, description: l.description || '' }));
        if (done) r.labels.push(l.name); else if (done === null) labelsRefused.push(plainField(l.name));
      }
      // One line: a key without the « Issues » permission is refused every label.
      if (labelsRefused.length) r.byHand.push(`étiquettes ${labelsRefused.slice(0, 5).join(', ')}${labelsRefused.length > 5 ? ` et ${labelsRefused.length - 5} autres` : ''} (la clé n'a pas la permission « Issues »)`);
      for (const [name, value] of Object.entries(copy.variables)) {
        if (RECOMPUTED.includes(name) || (live.variables && name in live.variables)) continue;
        const done = await add(() => t.api.request('POST', `${base}/actions/variables`, { name, value: String(value) }));
        if (done) r.variables.push(name); else if (done === null) r.byHand.push(`variable ${plainField(name)} (valeur dans la copie)`);
      }
      const rules = copy.environments?.[ENV];
      if (rules && live.environment === null) r.byHand.push(`environnement ${ENV} : Settings → Environments, branches ${(Array.isArray(rules.branches) ? rules.branches : []).map(plainField).join(', ') || 'protégées'}`);
      const secrets = (copy.secrets || []).map((s) => plainField(s.name));
      if (secrets.length) r.byHand.push(`secrets à remettre s'ils ont disparu : ${secrets.join(', ')} (Settings → Secrets and variables → Actions)`);
      log(`${k}: ${r.labels.length} label(s) and ${r.variables.length} variable(s) recreated, ${r.byHand.length} by hand`);
    } catch (e) {
      r.byHand.push(`interrompu (GitHub ${code(e)}) : relancez plus tard`);
      log(`${k}: stopped (${code(e)})`);
    }
  }
  const level = String(now()); // each rebuild is told, on the card of the last one when it is still open
  const title = 'Reconstruction des réglages : ce qui reste à faire';
  const say = (r) => `Recréé : ${r.labels.length ? `étiquettes ${r.labels.map(plainField).join(', ')}` : 'aucune étiquette'}, ${r.variables.length ? `variables ${r.variables.map(plainField).join(', ')}` : 'aucune variable'}.${r.byHand.length ? ` À la main : ${r.byHand.join(' ; ')}. Fermez cette carte quand c'est fait.` : ''}`;
  const reports = results.map((r, i) => ({ t: targets[i], problem: { level, title, text: say(r), done: !r.byHand.length } }));
  const unsaid = await tellProjects({ reports, kind: 'rebuild', owner, log });
  const others = reports.filter((r) => !r.t.own);
  const left = others.filter((r) => !r.problem.done).length;
  const own = reports.find((r) => r.t.own)?.problem;
  const done = !unreached && !unsaid && !left && (!own || own.done);
  const told = await problemCards({ gh, owner, log, problems: { rebuild: { level, title, done, text: [
    `La reconstruction est finie : ${plural(others.length)} vu${others.length > 1 ? 's' : ''}, ${left} avec quelque chose à refaire à la main. Chacun a sa propre carte, avec le détail.${unsaidText(unsaid)}`,
    ...(unreached ? [`Projets non reconstruits : la clé de la factory est refusée ou GitHub ne répond pas (${unreached}).`] : []),
    ...(own ? [`La factory elle-même. ${own.text}`] : []),
  ].join(' ') } } });
  if (told.rebuild === null || (!told.rebuild && !done)) throw new Error('card not written');
  return results;
}

// The factory itself (its own token, its variables from `toJSON(vars)`) and every project the owner's key sees.
async function targetsFromEnv(env) {
  const own = github({ token: env.GITHUB_TOKEN, repo: '' });
  const self = await own.request('GET', `/repos/${env.GITHUB_REPOSITORY}`);
  let vars;
  try { vars = JSON.parse(env.FACTORY_VARS || ''); } catch { vars = undefined; }
  const out = [{ id: self.id, name: self.name, repo: self.full_name, api: own, vars, own: true }];
  const key = (env.FACTORY_RUNNERS_TOKEN || '').trim();
  if (!key) return { targets: out };
  const { keyClient } = await import('./runners.mjs');
  const listed = await keyClient(key).repos();
  if (!listed.ok) { console.log(`key refused by GitHub (${listed.status}): the factory alone`); return { targets: out, unreached: listed.status }; }
  const api = github({ token: key, repo: '' });
  for (const r of listed.repos) {
    if (r.full_name === self.full_name || r.archived) continue;
    if (!(await api.request('GET', `/repos/${r.full_name}/contents/factory.config.json`))) continue; // not a factory project
    out.push({ id: r.id, name: r.name, repo: r.full_name, api, gh: github({ token: key, repo: r.full_name }) });
  }
  return { targets: out };
}

function workflowTexts(dir) {
  const read = (path) => { try { return lstatSync(path).isFile() ? readFileSync(path, 'utf8') : ''; } catch { return ''; } };
  const list = (d) => { try { return readdirSync(d).filter((f) => /\.ya?ml$/.test(f)); } catch { return []; } };
  const own = list(join(dir, '.github/workflows')).map((f) => read(join(dir, '.github/workflows', f)));
  // The factory's reusable workflows the project calls: their secrets are the project's.
  const called = [...new Set(own.flatMap(usedWorkflows))].map((f) => read(join(dir, '.factory-src/.github/workflows', f)));
  return [...own, ...called];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = process.env;
  const command = process.argv[2];
  const run = async () => {
    if (command === 'save') {
      const { incomplete } = await saveCopy({ gh: github({ token: env.GITHUB_TOKEN, repo: env.GITHUB_REPOSITORY }), env, workflows: workflowTexts('.') });
      return `settings copied${incomplete.length ? ` (not read: ${incomplete.join(', ')})` : ''}`;
    }
    const who = { gh: github({ token: env.GITHUB_TOKEN, repo: env.GITHUB_REPOSITORY }), owner: env.GITHUB_REPOSITORY_OWNER };
    if (command === 'check') return `${(await checkCopies({ ...(await targetsFromEnv(env)), ...who })).length} copy problem(s)`;
    if (command === 'rebuild') return `${(await rebuildAll({ ...(await targetsFromEnv(env)), ...who })).length} project(s) seen`;
    throw new Error('usage: settings-copy.mjs save|check|rebuild');
  };
  run().then(console.log, (e) => { console.error(`settings copy stopped (${code(e)})`); process.exit(1); });
}
