#!/usr/bin/env node
// Installs the factory into a project: enabled skills -> .claude/skills/<id>, agent instructions -> .factory/.
// Usage: node scripts/sync.mjs <projectDir>
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveConfig, enabledSkills, parseRawConfig } from './lib/config.mjs';
import { hookCommand } from '../agent/scripts/run-root.mjs';
import { syncFingerprint } from './lib/fingerprint.mjs';
import { effectiveProduction } from './lib/config-core.mjs';

const FACTORY_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const STAGE_LABELS = {
  grilling: 'grilling', specReview: 'validation de chaque spec', plan: 'plan', tdd: 'TDD', review: 'revue de code', designPass: 'passe design (impeccable)',
  screenshots: 'captures avant/après', checks: 'contrôles automatiques', acceptance: 'recette',
};

// The journal records what the agent does; the gate refuses to let a PR move on while a step is missing; plan-limit
// stops the run when Claude refuses the pilot's own model because the plan is full (issue #633).
const FACTORY_HOOKS = [
  ['UserPromptSubmit', null, 'journal.mjs'], ['PostToolUse', 'Skill|Bash|Agent|Task', 'journal.mjs'], ['PostToolUseFailure', 'Bash', 'journal.mjs'],
  ['PreToolUse', 'Bash|WebFetch|mcp__.*', 'gate.mjs'], ['PreToolUse', 'Agent|Task', 'journal.mjs'], ['Stop', null, 'gate.mjs'],
  ['StopFailure', 'rate_limit', 'plan-limit.mjs'],
];
const isFactoryHook = (g) => (g.hooks || []).some((h) => /\.factory\/scripts\/(journal|gate|plan-limit)\.mjs/.test(String(h.command || '')));

// Security pass #865: what would switch the factory hooks off (its lock among them) never stays in a project's settings.
const withoutHooksOff = ({ disableAllHooks, allowManagedHooksOnly, ...rest }) => rest;
// Adds the factory hooks to the project's Claude Code settings, keeping everything else in the file.
export function withJournalHook(settings = {}) {
  const hooks = {};
  for (const [event, groups] of Object.entries(settings.hooks || {})) hooks[event] = groups.filter((g) => !isFactoryHook(g));
  for (const [event, matcher, script] of FACTORY_HOOKS) {
    hooks[event] = [...(hooks[event] || []), { ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command: hookCommand(script) }] }];
  }
  return { ...withoutHooksOff(settings), hooks };
}

// Issue #630: the generic skills of the owner's Claude account are kept out of the factory's runs (the superpowers
// module tells to load a skill before any answer, against the factory's rules; office files, browsers and documents
// are of no use here). Generic names only: a personal skill is never named, the projects can be public.
export const ACCOUNT_SKILLS_OFF = ['artifact-emulator', 'built-in-browser', 'chrome-browser', 'computer-use', 'deep-research', 'docs', 'docx',
  'google-workspace', 'grilling', 'import-memory', 'morning', 'pdf', 'pptx', 'skill-creator', 'xlsx'];
// Switches them off in the project's Claude Code settings, keeping the owner's own entries and everything else.
export function withoutAccountSkills(settings = {}) {
  return {
    ...settings,
    enabledPlugins: { ...settings.enabledPlugins, 'superpowers@synced': false },
    skillOverrides: { ...settings.skillOverrides, ...Object.fromEntries(ACCOUNT_SKILLS_OFF.map((n) => [`anthropic-skills:${n}`, 'off'])) },
  };
}

// Issue #638: the personal skills of the account cannot be named and `anthropic-skills:*` does nothing, so every
// claude.ai skill is switched off with `syncClaudeAiSkills: false`. Claude Code ignores that key in
// `.claude/settings.json` and reads it in `.claude/settings.local.json`: it goes there, beside whatever the file holds.
// The project's own skills (.claude/skills) are kept. The list above stays, for older Claude Code versions.
export function withoutClaudeAiSync(local = {}) {
  const base = local && typeof local === 'object' && !Array.isArray(local) ? local : {};
  return { ...withoutHooksOff(base), syncClaudeAiSkills: false };
}

// One-off changes to a project's own config. `docs-grilling`: grill-with-docs (and the domain-modeling skill it
// needs) become the default; a project that had them off gets them on once, and a later opt-out is respected.
const MIGRATIONS = [
  { id: 'docs-grilling', apply(raw) {
    const pack = raw.skills?.['matt-pocock'];
    if (!pack || pack.enabled === false) return false;
    let changed = false;
    for (const id of ['grill-with-docs', 'domain-modeling']) {
      if (pack.skills && pack.skills[id] === false) { pack.skills[id] = true; changed = true; }
    }
    return changed;
  } },
];

export function render(text, vars) {
  return text.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}

const readJson = (p, fallback) => {
  if (!existsSync(p)) return fallback;
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch (e) {
    console.warn(`sync: ${p} est illisible (${e.message}) : valeur par défaut utilisée`);
    return fallback;
  }
};
const safeId = (id) => typeof id === 'string' && /^[\w.-]+$/.test(id) && !/^\.+$/.test(id) && !id.includes('..');

// Every place the sync writes, and each folder on the way: a link committed there would make the key runner delete or
// write outside the project's checkout (security pass #813). The sync refuses instead.
const WRITTEN = ['factory.config.json', '.claude/skills', '.claude/settings.json', '.claude/settings.local.json', '.factory/stages',
  '.factory/scripts', '.factory/AGENT.md', '.factory/migrations.json', '.factory/installed-skills.json', '.factory/config.resolved.json',
  '.factory/synced.json', '.github/ISSUE_TEMPLATE/feature.yml'];
function refuseLinks(projectDir) {
  for (const path of WRITTEN) {
    const parts = path.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const at = join(projectDir, ...parts.slice(0, i));
      let link = false;
      try { link = lstatSync(at).isSymbolicLink(); } catch { break; } // absent: nothing further down exists
      if (link) throw new Error(`sync: ${parts.slice(0, i).join('/')} est un lien dans le projet : refusé, rien n'est écrit`);
    }
  }
}

export function sync({ projectDir, factoryDir = FACTORY_DIR }) {
  refuseLinks(projectDir);
  const catalog = readJson(join(factoryDir, 'packs/catalog.json'));
  const configPath = join(projectDir, 'factory.config.json');
  const parsed = parseRawConfig(existsSync(configPath) ? readFileSync(configPath, 'utf8') : null);
  // Only a config file the project already has is migrated; the marker lives beside the installed skills.
  const donePath = join(projectDir, '.factory/migrations.json');
  const done = readJson(donePath, { done: [] }).done;
  let migrated = false;
  const evaluated = !parsed.warning && existsSync(configPath);
  if (evaluated) {
    for (const m of MIGRATIONS.filter((x) => !done.includes(x.id))) { if (m.apply(parsed.raw)) migrated = true; }
    if (migrated) writeFileSync(configPath, JSON.stringify(parsed.raw, null, 2) + '\n');
  }
  const { config, warnings } = resolveConfig(parsed.raw, catalog);
  if (parsed.warning) warnings.push(parsed.warning);
  const skills = enabledSkills(config, catalog);

  const skillsDir = join(projectDir, '.claude/skills');
  const manifestPath = join(projectDir, '.factory/installed-skills.json');
  const manifest = readJson(manifestPath, { skills: [] });
  const previous = (Array.isArray(manifest?.skills) ? manifest.skills : []).filter((id) => {
    if (safeId(id)) return true;
    console.warn(`sync: identifiant de skill ignoré dans ${manifestPath} : ${JSON.stringify(id)}`);
    return false;
  });
  const wanted = new Set(skills.map((s) => s.id));
  const removed = previous.filter((id) => !wanted.has(id));
  for (const id of removed) rmSync(join(skillsDir, id), { recursive: true, force: true });
  mkdirSync(skillsDir, { recursive: true });
  for (const s of skills) {
    rmSync(join(skillsDir, s.id), { recursive: true, force: true });
    cpSync(join(factoryDir, s.path), join(skillsDir, s.id), { recursive: true });
  }

  const vars = {
    // Whether the project releases on the owner's approval (issue #790): the changelog entries then wait in changelog.d.
    production: effectiveProduction(config, null) === 'approval' ? 'sur mon accord' : 'automatique',
    // The branch the agent starts from and opens its PRs against: always main since issue #790 (no preprod any more).
    base: 'main',
    stack: config.stack,
    maxLoops: config.review.maxLoops,
    stages: Object.entries(config.stages).map(([k, on]) => `${STAGE_LABELS[k]} ${on ? '✅' : '❌'}`).join(', '),
    skills: skills.map((s) => `\`${s.id}\``).join(', ') || '(aucun)',
  };
  const outDir = join(projectDir, '.factory');
  for (const d of ['stages', 'scripts']) rmSync(join(outDir, d), { recursive: true, force: true }); // what the factory no longer has goes too
  mkdirSync(join(outDir, 'stages'), { recursive: true });
  mkdirSync(join(outDir, 'scripts'), { recursive: true });
  writeFileSync(join(outDir, 'AGENT.md'), render(readFileSync(join(factoryDir, 'agent/AGENT.md'), 'utf8'), vars));
  for (const f of readdirSync(join(factoryDir, 'agent/stages'))) {
    writeFileSync(join(outDir, 'stages', f), render(readFileSync(join(factoryDir, 'agent/stages', f), 'utf8'), vars));
  }
  // Every agent script: the hooks import each other statically, so a missing one would switch the lock off.
  for (const f of readdirSync(join(factoryDir, 'agent/scripts')).filter((x) => x.endsWith('.mjs'))) cpSync(join(factoryDir, 'agent/scripts', f), join(outDir, 'scripts', f));
  // The factory's feature form, with its « Je veux explorer » box (issue #788): the agent reads that line.
  mkdirSync(join(projectDir, '.github/ISSUE_TEMPLATE'), { recursive: true });
  cpSync(join(factoryDir, '.github/ISSUE_TEMPLATE/feature.yml'), join(projectDir, '.github/ISSUE_TEMPLATE/feature.yml'));
  const settingsPath = join(projectDir, '.claude/settings.json');
  writeFileSync(settingsPath, JSON.stringify(withoutAccountSkills(withJournalHook(readJson(settingsPath, {}))), null, 2) + '\n');
  const localPath = join(projectDir, '.claude/settings.local.json');
  writeFileSync(localPath, JSON.stringify(withoutClaudeAiSync(readJson(localPath, {})), null, 2) + '\n');
  writeFileSync(donePath, JSON.stringify({ done: evaluated || done.length ? [...new Set([...done, ...MIGRATIONS.map((m) => m.id)])] : done }, null, 2) + '\n');
  writeFileSync(manifestPath, JSON.stringify({ skills: skills.map((s) => s.id) }, null, 2) + '\n');
  writeFileSync(join(outDir, 'config.resolved.json'), JSON.stringify(config, null, 2) + '\n');
  writeFileSync(join(outDir, 'synced.json'), JSON.stringify({ fingerprint: syncFingerprint(factoryDir) }, null, 2) + '\n');
  return { installed: skills.map((s) => s.id), removed, warnings };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const res = sync({ projectDir: resolve(process.argv[2] || '.') });
  console.log(`installed: ${res.installed.length} skills; removed: ${res.removed.join(', ') || 'none'}`);
  for (const w of res.warnings) console.log(`::warning::${w}`);
}
