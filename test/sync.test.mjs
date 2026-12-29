import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sync, render, withJournalHook, ACCOUNT_SKILLS_OFF } from '../scripts/sync.mjs';

const project = (config) => {
  const dir = mkdtempSync(join(tmpdir(), 'proj-'));
  if (config) writeFileSync(join(dir, 'factory.config.json'), JSON.stringify(config));
  return dir;
};

test('installs default skills and agent instructions', () => {
  const dir = project();
  const res = sync({ projectDir: dir });
  assert.ok(res.installed.includes('grilling'));
  assert.ok(existsSync(join(dir, '.claude/skills/grilling/SKILL.md')));
  assert.ok(!existsSync(join(dir, '.claude/skills/brainstorming')));
  const agent = readFileSync(join(dir, '.factory/AGENT.md'), 'utf8');
  assert.ok(!agent.includes('{{'));
  for (const f of readdirSync(join(dir, '.factory/stages'))) {
    assert.ok(!readFileSync(join(dir, '.factory/stages', f), 'utf8').includes('{{'), f);
  }
  assert.ok(existsSync(join(dir, '.factory/scripts/shots.mjs')));
  assert.ok(existsSync(join(dir, '.factory/scripts/frozen-clock.mjs')), 'the app clock of the captures (#422)');
  assert.ok(existsSync(join(dir, '.factory/scripts/shot-frames.mjs')), 'the red frames of the captures (#578)');
  assert.ok(existsSync(join(dir, '.factory/scripts/design-scope.mjs')), 'the design classification command (#679)');
});

test('re-sync removes only skills the factory installed and the owner disabled', () => {
  const dir = project();
  sync({ projectDir: dir });
  mkdirSync(join(dir, '.claude/skills/my-own'), { recursive: true });
  writeFileSync(join(dir, '.claude/skills/my-own/SKILL.md'), '---\nname: my-own\n---');
  writeFileSync(join(dir, 'factory.config.json'), JSON.stringify({ skills: { 'matt-pocock': { skills: { grilling: false } } } }));
  const res = sync({ projectDir: dir });
  assert.deepEqual(res.removed, ['grilling']);
  assert.ok(!existsSync(join(dir, '.claude/skills/grilling')));
  assert.ok(existsSync(join(dir, '.claude/skills/my-own/SKILL.md')));
  assert.ok(existsSync(join(dir, '.claude/skills/to-spec')));
});

test('disabled stages are shown as off in AGENT.md', () => {
  const dir = project({ stages: { screenshots: false } });
  sync({ projectDir: dir });
  assert.match(readFileSync(join(dir, '.factory/AGENT.md'), 'utf8'), /captures avant\/après ❌/);
});

test('render leaves unknown placeholders untouched', () => {
  assert.equal(render('{{a}} {{b}}', { a: 1 }), '1 {{b}}');
});

test('installs the journal hook and keeps the project settings', () => {
  const dir = project();
  mkdirSync(join(dir, '.claude'), { recursive: true });
  writeFileSync(join(dir, '.claude/settings.json'), JSON.stringify({ permissions: { allow: ['Bash(ls)'] }, hooks: { PostToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'echo mine' }] }] } }));
  sync({ projectDir: dir });
  sync({ projectDir: dir });
  const s = JSON.parse(readFileSync(join(dir, '.claude/settings.json'), 'utf8'));
  assert.deepEqual(s.permissions, { allow: ['Bash(ls)'] });
  assert.equal(s.hooks.PostToolUse.length, 2);
  assert.equal(s.hooks.PostToolUse[0].hooks[0].command, 'echo mine');
  assert.equal(s.hooks.PostToolUse[1].matcher, 'Skill|Bash|Agent|Task');
  assert.equal(s.hooks.UserPromptSubmit.length, 1);
  assert.match(s.hooks.PreToolUse[0].hooks[0].command, /gate\.mjs/);
  assert.equal(s.hooks.Stop.length, 1);
  assert.ok(existsSync(join(dir, '.factory/scripts/gate.mjs')));
  assert.ok(existsSync(join(dir, '.factory/scripts/journal.mjs')));
  assert.ok(existsSync(join(dir, '.factory/scripts/journal-check.mjs')) && existsSync(join(dir, '.factory/scripts/fabrication.mjs')));
  assert.ok(existsSync(join(dir, '.factory/scripts/specs.mjs')), 'the archived-specs tool is installed');
  assert.ok(!existsSync(join(dir, '.factory/scripts/upstream.mjs')), 'the upstream proof tool is gone (#788)');
});

// Review #990: a script taken out of the factory stayed for ever in each project (upstream.mjs, 311 lines).
test('a script the factory no longer has leaves the project at the next sync', () => {
  const dir = project();
  sync({ projectDir: dir });
  writeFileSync(join(dir, '.factory/scripts/gone.mjs'), 'old');
  sync({ projectDir: dir });
  assert.ok(!existsSync(join(dir, '.factory/scripts/gone.mjs')));
  assert.ok(existsSync(join(dir, '.factory/scripts/gate.mjs')));
});

test('grill-with-docs and its domain-modeling helper are installed by default', () => {
  const dir = project();
  const res = sync({ projectDir: dir });
  assert.ok(res.installed.includes('grill-with-docs'));
  assert.ok(res.installed.includes('domain-modeling'));
  assert.ok(existsSync(join(dir, '.claude/skills/domain-modeling/SKILL.md')));
});

test('an existing project that had them off gets them once, and a later opt-out is kept', () => {
  const off = { skills: { 'matt-pocock': { skills: { 'grill-with-docs': false, 'domain-modeling': false, grilling: true } } } };
  const dir = project(off);
  const first = sync({ projectDir: dir });
  assert.ok(first.installed.includes('grill-with-docs') && first.installed.includes('domain-modeling'));
  const saved = JSON.parse(readFileSync(join(dir, 'factory.config.json'), 'utf8'));
  assert.equal(saved.skills['matt-pocock'].skills['grill-with-docs'], true);
  assert.equal(saved.skills['matt-pocock'].skills.grilling, true);
  // The owner turns it off afterwards: the next sync must not turn it back on.
  saved.skills['matt-pocock'].skills['grill-with-docs'] = false;
  writeFileSync(join(dir, 'factory.config.json'), JSON.stringify(saved));
  const second = sync({ projectDir: dir });
  assert.ok(!second.installed.includes('grill-with-docs'));
  assert.ok(!existsSync(join(dir, '.claude/skills/grill-with-docs')));
});

test('a project without a config file is not given a config file by the migration', () => {
  const dir = project();
  sync({ projectDir: dir });
  assert.ok(!existsSync(join(dir, 'factory.config.json')));
});

test('a disabled matt-pocock pack stays disabled through the migration', () => {
  const dir = project({ skills: { 'matt-pocock': { enabled: false } } });
  const res = sync({ projectDir: dir });
  assert.ok(!res.installed.includes('grill-with-docs'));
});

test('the stages point to the documents step only when grill-with-docs can be installed', () => {
  const dir = project();
  sync({ projectDir: dir });
  const stage = (f) => readFileSync(join(dir, '.factory/stages', f), 'utf8');
  assert.match(stage('grilling.md'), /docs\.md/);
  assert.match(stage('framing.md'), /docs\.md/);
  assert.match(stage('docs.md'), /claude\/docs-/);
  assert.match(stage('docs.md'), /Sinon, ne fais rien/);
});

test('the sync records the fingerprint of the factory version it installed', async () => {
  const { syncFingerprint } = await import('../scripts/lib/fingerprint.mjs');
  const dir = project();
  sync({ projectDir: dir });
  const { fingerprint } = JSON.parse(readFileSync(join(dir, '.factory/synced.json'), 'utf8'));
  assert.equal(fingerprint, syncFingerprint(join(import.meta.dirname, '..')));
});

test('the agent always starts from main and opens its PRs there, whatever the release mode (issue #790)', () => {
  const read = (dir, f) => readFileSync(join(dir, f), 'utf8');
  for (const config of [{}, { production: 'auto' }, { production: 'approval' }, { production: 'external' }, { sensitive: true }]) {
    const dir = project(config);
    sync({ projectDir: dir });
    assert.match(read(dir, '.factory/AGENT.md'), /base=main/, JSON.stringify(config));
    assert.match(read(dir, '.factory/stages/build.md'), /depuis `main`/);
    assert.doesNotMatch(read(dir, '.factory/AGENT.md'), /preprod|\{\{base\}\}/);
  }
});

test('a malformed project file warns and falls back instead of breaking the sync', () => {
  const dir = project();
  mkdirSync(join(dir, '.claude'), { recursive: true });
  mkdirSync(join(dir, '.factory'), { recursive: true });
  writeFileSync(join(dir, '.claude/settings.json'), '{ nope');
  writeFileSync(join(dir, '.factory/installed-skills.json'), '{ nope');
  writeFileSync(join(dir, '.factory/migrations.json'), '{ nope');
  const warn = [];
  const orig = console.warn; console.warn = (m) => warn.push(String(m));
  try { sync({ projectDir: dir }); } finally { console.warn = orig; }
  assert.ok(warn.some((w) => w.includes('settings.json')));
  assert.ok(warn.some((w) => w.includes('installed-skills.json')));
  assert.ok(warn.some((w) => w.includes('migrations.json')));
});

test('manifest ids that could escape the skills folder are never removed', () => {
  const dir = project();
  mkdirSync(join(dir, '.factory'), { recursive: true });
  mkdirSync(join(dir, 'victim'), { recursive: true });
  writeFileSync(join(dir, 'victim/keep.txt'), 'x');
  writeFileSync(join(dir, '.factory/installed-skills.json'), JSON.stringify({ skills: ['../../victim', '..', 'a/b'] }));
  const orig = console.warn; console.warn = () => {};
  try { sync({ projectDir: dir }); } finally { console.warn = orig; }
  assert.ok(existsSync(join(dir, 'victim/keep.txt')));
});

test('a manifest id « . » never empties the whole skills folder, and a manifest without a list is read as empty', () => {
  const dir = project();
  mkdirSync(join(dir, '.factory'), { recursive: true });
  mkdirSync(join(dir, '.claude/skills/own-skill'), { recursive: true });
  writeFileSync(join(dir, '.claude/skills/own-skill/SKILL.md'), 'x');
  writeFileSync(join(dir, '.factory/installed-skills.json'), JSON.stringify({ skills: ['.'] }));
  const orig = console.warn; console.warn = () => {};
  try { sync({ projectDir: dir }); } finally { console.warn = orig; }
  assert.ok(existsSync(join(dir, '.claude/skills/own-skill/SKILL.md')));
  writeFileSync(join(dir, '.factory/installed-skills.json'), JSON.stringify({ version: 1 }));
  sync({ projectDir: dir });
});

test('the documents step loads grilling and domain-modeling directly, never grill-with-docs (issue #526)', () => {
  const dir = project();
  sync({ projectDir: dir });
  const docs = readFileSync(join(dir, '.factory/stages/docs.md'), 'utf8');
  assert.match(docs, /`grilling`[^\n]*`domain-modeling`/);
  assert.doesNotMatch(docs, /Charge `grill-with-docs`/);
  assert.match(docs, /refus/);
});

test('the hand-only guides are read from their file, never loaded with the Skill tool (issue #622)', () => {
  const dir = project();
  sync({ projectDir: dir });
  const flat = (f) => readFileSync(join(dir, '.factory/stages', f), 'utf8').replace(/\s+/g, ' ');
  // The numbered step of a rendered stage, from its first line up to the next numbered step.
  const stepOf = (f, step) => {
    const lines = readFileSync(join(dir, '.factory/stages', f), 'utf8').split('\n');
    const start = lines.findIndex((l) => l.startsWith(`${step}. `));
    assert.ok(start >= 0, `${f} still has a step ${step}`);
    const end = lines.findIndex((l, i) => i > start && /^\d+( bis| ter)?\. /.test(l));
    return lines.slice(start, end < 0 ? undefined : end).join(' ').replace(/\s+/g, ' ');
  };
  for (const [stage, id, part, step] of [
    ['audit.md', 'improve-codebase-architecture', '### 1. Explore', '3 bis'],
    ['spec.md', 'to-spec', '## Process', '2'],
    ['spec.md', 'to-tickets', '### 3. Draft vertical slices', '4 bis'],
  ]) {
    const skill = readFileSync(join(dir, '.claude/skills', id, 'SKILL.md'), 'utf8');
    assert.match(skill, /^disable-model-invocation:\s*true\s*$/m, `${id} is still hand-only`);
    assert.ok(skill.includes(part), `${id} still has the part the stage points to`);
    const own = stepOf(stage, step);
    assert.ok(own.includes(`.claude/skills/${id}/SKILL.md`), `${stage} step ${step} reads the file of ${id}`);
    assert.match(own, /jamais avec l'outil Skill/, `${stage} step ${step} says never to load ${id} with the Skill tool`);
    assert.match(own, /refuserait/, `${stage} step ${step} says the Skill tool would refuse ${id}`);
    const headings = new Set(skill.split('\n').filter((l) => /^#+ /.test(l)).map((l) => l.replace(/^#+ /, '').trim()));
    for (const [, name] of own.matchAll(/« (\d+\. [^»]+?) »/g)) {
      assert.ok(headings.has(name), `« ${name} », cited by ${stage} step ${step}, is a heading of ${id}`);
    }
    const text = flat(stage);
    assert.ok(text.includes(`.claude/skills/${id}/SKILL.md`), `${stage} must point to the file of ${id}`);
    assert.doesNotMatch(text, new RegExp(`skill \`${id}\``), `${stage} must not ask to load ${id}`);
  }
  const agent = readFileSync(join(dir, '.factory/AGENT.md'), 'utf8').replace(/\s+/g, ' ');
  assert.ok(agent.includes('réservé au lancement à la main'), 'AGENT.md names the exception to « load skills with the Skill tool »');
});

test('every hand-only skill named by the agent instructions is one the stages handle (issue #622)', () => {
  const root = join(import.meta.dirname, '..');
  const handled = ['grill-with-docs', 'improve-codebase-architecture', 'to-spec', 'to-tickets'];
  const handOnly = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === 'SKILL.md' && /^disable-model-invocation:\s*true\s*$/m.test(readFileSync(p, 'utf8'))) {
        handOnly.push(join(p, '..').split(/[\\/]/).pop());
      }
    }
  };
  walk(join(root, 'packs'));
  for (const id of handled) assert.ok(handOnly.includes(id), `${id} is still hand-only in packs/`);
  const sources = [join(root, 'agent/AGENT.md'),
    ...readdirSync(join(root, 'agent/stages')).filter((f) => f.endsWith('.md')).map((f) => join(root, 'agent/stages', f))];
  const named = new Set();
  for (const f of sources) {
    const text = readFileSync(f, 'utf8');
    for (const id of handOnly) if (text.includes(`\`${id}\``)) named.add(id);
  }
  for (const id of named) {
    assert.ok(handled.includes(id), `${id} is hand-only (the Skill tool refuses it): a stage must read its file instead`);
  }
  for (const id of handled) assert.ok(named.has(id), `${id} is still named by a stage`);
});

test('a project without a glossary gets a one-off catch-up, at questions and at construction (issue #526)', () => {
  const dir = project();
  sync({ projectDir: dir });
  const stage = (f) => readFileSync(join(dir, '.factory/stages', f), 'utf8');
  const docs = stage('docs.md');
  assert.match(docs, /## Rattrapage/);
  assert.match(docs, /GLOSSARY\.md/);
  assert.match(docs, /refus clairs/);
  assert.match(docs, /même dépôt/);
  assert.match(docs, /not_planned/);
  for (const f of ['build.md', 'grilling.md', 'bugfix.md']) assert.match(stage(f), /Rattrapage/, f);
});

test('the documents PR is cut from the base with exact git commands, reused or reset safely (issue #526 review)', () => {
  const dir = project();
  sync({ projectDir: dir });
  const stage = (f) => readFileSync(join(dir, '.factory/stages', f), 'utf8');
  const docs = stage('docs.md');
  assert.match(docs, /git switch -C claude\/docs-<n> origin\/main/);
  assert.match(docs, /--force-with-lease/);
  assert.match(docs, /origin\/claude\/docs-<n>/, 'an open docs PR of the issue gets a commit on top');
  assert.match(docs, /select\(\.pull_request == null\)/, 'pull requests are not read as requests');
  assert.match(docs, /domain-modeling\//, 'gated on domain-modeling being installed too');
  assert.match(docs, /Je n'ai pas pu fusionner/, 'a stuck docs PR does not block the catch-up forever');
  assert.match(stage('bugfix.md'), /`claude\/issue-<n>-fix` depuis `origin\/main`/);
  assert.match(stage('build.md'), /`claude\/issue-<n>-<mot-clé>` depuis `main` \(à jour : `origin\/main`\)/);
  assert.match(docs, /avant d'écrire/, 'the docs branch is checked out before any document is written');
  assert.doesNotMatch(docs, /sans les committer/, 'uncommitted documents do not survive a switch to a docs branch that has them');
  assert.match(docs, /cherry-pick/, 'a commit left behind by a docs PR merged meanwhile is replayed on the base');
  assert.match(docs, /fermée ou fusionnée/);
  assert.match(docs, /fusionnée entre-temps/, 'a docs PR merged meanwhile does not swallow the new commit');
});

// Review #556 (D3), guard: gate.mjs imports its helpers statically, so one missing script would switch the lock off
// in every project. Every agent script is installed, and so is every script one of them imports.
test('every agent script, and every script an installed one imports, is installed', () => {
  const dir = project();
  sync({ projectDir: dir });
  const out = join(dir, '.factory/scripts');
  for (const f of readdirSync('agent/scripts').filter((x) => x.endsWith('.mjs'))) assert.ok(existsSync(join(out, f)), f);
  for (const f of readdirSync(out).filter((x) => x.endsWith('.mjs'))) {
    const src = readFileSync(join(out, f), 'utf8');
    for (const m of src.matchAll(/(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
      assert.ok(existsSync(join(out, m[1])), `${f} imports ${m[1]}`);
    }
  }
});

test('a sync keeps the project CLAUDE.md and its « Pièges connus », and the instructions point to it (issue #605)', () => {
  const dir = project();
  const claude = '# Mon projet\n\n## Pièges connus\n\n- **Jamais de date en dur dans un test.** Tenue par : contrôle `lint`. Cas : #12, #34.\n';
  writeFileSync(join(dir, 'CLAUDE.md'), claude);
  sync({ projectDir: dir });
  sync({ projectDir: dir });
  assert.equal(readFileSync(join(dir, 'CLAUDE.md'), 'utf8'), claude);
  const flat = (f) => readFileSync(join(dir, f), 'utf8').replace(/\s+/g, ' ');
  const agent = flat('.factory/AGENT.md');
  const startup = agent.slice(agent.indexOf('## Comment tu es lancé'), agent.indexOf('## Règles de la factory'));
  assert.match(startup, /Lis aussi la partie « Pièges connus » du `CLAUDE\.md` du projet \(ou le fichier qu'il cite pour cette liste\) s'il en a une/);
  assert.match(startup, /respecte chaque règle et rappelle aux sous-agents celles qui touchent leur tâche/);
  assert.equal(agent.split('rappelle aux sous-agents celles qui touchent leur tâche').length, 2, 'the rule is written once');
  assert.ok(flat('.factory/stages/audit.md').includes('partie `## Pièges connus` à la fin du `CLAUDE.md` du projet'));
});

test('the plan-limit hook runs when Claude refuses the pilot, once however often it is applied', () => {
  const groups = withJournalHook(withJournalHook({})).hooks.StopFailure;
  assert.equal(groups.length, 1);
  assert.equal(groups[0].matcher, 'rate_limit');
  assert.match(groups[0].hooks[0].command, /\.factory\/scripts\/plan-limit\.mjs/);
});

test('AGENT.md tells the pilot to stop on the plan limit and to end a resumed pause', () => {
  const agent = readFileSync(new URL('../agent/AGENT.md', import.meta.url), 'utf8');
  for (const s of ['plan-limit.mjs --model', 'plan-limit.mjs --end', 'Limite du forfait atteinte']) assert.ok(agent.includes(s), s);
});

// Issue #630: the generic account plugin and skills are kept out of the factory's runs.
test('sync switches off the generic account plugin and skills in the project settings', () => {
  const dir = project();
  sync({ projectDir: dir });
  const s = JSON.parse(readFileSync(join(dir, '.claude/settings.json'), 'utf8'));
  assert.equal(s.enabledPlugins['superpowers@synced'], false);
  assert.equal(s.skillOverrides['anthropic-skills:docx'], 'off');
  assert.equal(ACCOUNT_SKILLS_OFF.length, 15);
  assert.deepEqual(Object.keys(s.skillOverrides), ACCOUNT_SKILLS_OFF.map((n) => `anthropic-skills:${n}`));
  for (const v of Object.values(s.skillOverrides)) assert.equal(v, 'off');
});

// Issue #638: the personal skills of the account cannot be named (public repos) and `anthropic-skills:*` does nothing;
// Claude Code reads `syncClaudeAiSkills` from `.claude/settings.local.json`, never from `.claude/settings.json`.
test('sync switches off every claude.ai account skill, personal ones included, without naming them', () => {
  const dir = project();
  sync({ projectDir: dir });
  const local = JSON.parse(readFileSync(join(dir, '.claude/settings.local.json'), 'utf8'));
  assert.equal(local.syncClaudeAiSkills, false);
  const shared = JSON.parse(readFileSync(join(dir, '.claude/settings.json'), 'utf8'));
  const named = [...Object.keys(local), ...Object.keys(shared.skillOverrides)].filter((k) => k.startsWith('anthropic-skills:'));
  assert.deepEqual(named, ACCOUNT_SKILLS_OFF.map((n) => `anthropic-skills:${n}`), 'only the generic names, never a personal one');

  const kept = project();
  mkdirSync(join(kept, '.claude'), { recursive: true });
  writeFileSync(join(kept, '.claude/settings.local.json'), JSON.stringify({ permissions: { allow: ['Bash(ls)'] } }));
  sync({ projectDir: kept });
  const first = readFileSync(join(kept, '.claude/settings.local.json'), 'utf8');
  assert.deepEqual(JSON.parse(first), { permissions: { allow: ['Bash(ls)'] }, syncClaudeAiSkills: false });
  sync({ projectDir: kept });
  assert.equal(readFileSync(join(kept, '.claude/settings.local.json'), 'utf8'), first, 'a second sync gives the same file');

  const odd = project();
  mkdirSync(join(odd, '.claude'), { recursive: true });
  writeFileSync(join(odd, '.claude/settings.local.json'), '[1,2]');
  sync({ projectDir: odd });
  assert.deepEqual(JSON.parse(readFileSync(join(odd, '.claude/settings.local.json'), 'utf8')), { syncClaudeAiSkills: false }, 'a non-object file is replaced');
});

test('the owner own plugins, overrides and permissions are kept', () => {
  const dir = project();
  mkdirSync(join(dir, '.claude'), { recursive: true });
  writeFileSync(join(dir, '.claude/settings.json'), JSON.stringify({ permissions: { allow: ['Bash(ls)'] }, enabledPlugins: { 'x@y': true }, skillOverrides: { mine: 'name-only' } }));
  sync({ projectDir: dir });
  const first = readFileSync(join(dir, '.claude/settings.json'), 'utf8');
  const s = JSON.parse(first);
  assert.deepEqual(s.permissions, { allow: ['Bash(ls)'] });
  assert.deepEqual(s.enabledPlugins, { 'x@y': true, 'superpowers@synced': false });
  assert.equal(s.skillOverrides.mine, 'name-only');
  assert.equal(s.skillOverrides['anthropic-skills:pdf'], 'off');
  sync({ projectDir: dir });
  assert.equal(readFileSync(join(dir, '.claude/settings.json'), 'utf8'), first, 'a second sync gives the same file');
});

// Security pass #813: the sync runs on the key runner, in the project's checkout. A link committed in the project
// (`.claude/skills`, `.factory`, a settings file) made it delete and write outside the checkout. It now refuses.
test('a link committed where the sync writes is refused, and nothing outside the project is touched', async () => {
  const { symlinkSync } = await import('node:fs');
  for (const where of ['.claude/skills', '.factory', '.claude/settings.json', '.github/ISSUE_TEMPLATE']) {
    const dir = project();
    const victim = mkdtempSync(join(tmpdir(), 'victim-'));
    writeFileSync(join(victim, 'precious'), 'x');
    mkdirSync(join(dir, where, '..'), { recursive: true });
    symlinkSync(where.endsWith('.json') ? join(victim, 'precious') : victim, join(dir, where));
    if (where === '.factory') writeFileSync(join(victim, 'installed-skills.json'), JSON.stringify({ skills: ['precious'] }));
    assert.throws(() => sync({ projectDir: dir }), /lien|link/i, where);
    assert.equal(readFileSync(join(victim, 'precious'), 'utf8'), 'x', where);
    assert.deepEqual(readdirSync(victim).sort(), where === '.factory' ? ['installed-skills.json', 'precious'] : ['precious'], where);
  }
});

// Security pass #865: a project setting that switches every hook off would switch the factory's lock off for good.
test('the sync takes out of the project settings what would switch the factory hooks off', async () => {
  const { withoutClaudeAiSync } = await import('../scripts/sync.mjs');
  for (const s of [withJournalHook({ disableAllHooks: true, allowManagedHooksOnly: true, model: 'x' }), withoutClaudeAiSync({ disableAllHooks: true, allowManagedHooksOnly: true, model: 'x' })]) {
    assert.equal(s.disableAllHooks, undefined);
    assert.equal(s.allowManagedHooksOnly, undefined);
    assert.equal(s.model, 'x');
  }
});
