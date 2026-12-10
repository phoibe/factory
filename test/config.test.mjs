import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveConfig, enabledSkills, parseRawConfig } from '../scripts/lib/config.mjs';

const catalog = {
  packs: [
    { id: 'sp', skills: [{ id: 'tdd', path: 'packs/sp/tdd', defaultEnabled: true }, { id: 'brain', path: 'packs/sp/brain', defaultEnabled: false }] },
    { id: 'imp', skills: [{ id: 'impeccable', path: 'packs/imp/impeccable', defaultEnabled: true }] },
  ],
};

test('empty config resolves to defaults with every pack enabled', () => {
  const { config, warnings } = resolveConfig(undefined, catalog);
  assert.equal(config.maxParallel, 2);
  assert.equal(config.runner, 'claude-cloud');
  assert.equal(config.review.maxLoops, 3);
  assert.equal(config.stages.screenshots, true);
  assert.deepEqual(config.skills.sp, { enabled: true, skills: { tdd: true, brain: false } });
  assert.deepEqual(warnings, []);
});

test('per-skill override inside a pack', () => {
  const { config } = resolveConfig({ skills: { sp: { skills: { brain: true, tdd: false } } } }, catalog);
  assert.deepEqual(enabledSkills(config, catalog).map((s) => s.id), ['brain', 'impeccable']);
});

test('a disabled pack yields none of its skills', () => {
  const { config } = resolveConfig({ skills: { imp: { enabled: false } } }, catalog);
  assert.deepEqual(enabledSkills(config, catalog).map((s) => s.id), ['tdd']);
});

test('unknown pack and skill ids produce warnings, not errors', () => {
  const { warnings } = resolveConfig({ skills: { nope: { enabled: true }, sp: { skills: { ghost: true } } } }, catalog);
  assert.equal(warnings.length, 2);
  assert.match(warnings.join(' '), /nope/);
  assert.match(warnings.join(' '), /ghost/);
});

test('invalid values fall back to defaults with a warning', () => {
  const { config, warnings } = resolveConfig({ maxParallel: 0, runner: 'mars', review: { maxLoops: 'x' } }, catalog);
  assert.equal(config.maxParallel, 2);
  assert.equal(config.runner, 'claude-cloud');
  assert.equal(config.review.maxLoops, 3);
  assert.equal(warnings.length, 3);
});

test('stage toggles override defaults', () => {
  const { config } = resolveConfig({ stages: { grilling: false }, maxParallel: 4 }, catalog);
  assert.equal(config.stages.grilling, false);
  assert.equal(config.stages.plan, true);
  assert.equal(config.maxParallel, 4);
});

test('siteUrl is kept when it is an https link, dropped with a warning otherwise', () => {
  const ok = resolveConfig({ siteUrl: 'https://habitudes.vercel.app' }, catalog);
  assert.equal(ok.config.siteUrl, 'https://habitudes.vercel.app');
  const bad = resolveConfig({ siteUrl: 'javascript:alert(1)' }, catalog);
  assert.equal(bad.config.siteUrl, undefined);
  assert.equal(bad.warnings.length, 1);
  assert.equal(resolveConfig({}, catalog).config.siteUrl, undefined);
});

test('autoPick is off by default and only a boolean turns it on', () => {
  assert.equal(resolveConfig(undefined, catalog).config.autoPick, false);
  assert.equal(resolveConfig({ autoPick: true }, catalog).config.autoPick, true);
  const { config, warnings } = resolveConfig({ autoPick: 'oui' }, catalog);
  assert.equal(config.autoPick, false);
  assert.equal(warnings.length, 1);
});

test('maxQuestions defaults to 2 and only an integer from 1 to 10 is kept', () => {
  assert.equal(resolveConfig(undefined, catalog).config.maxQuestions, 2);
  assert.equal(resolveConfig({ maxQuestions: 3 }, catalog).config.maxQuestions, 3);
  assert.equal(resolveConfig({ maxQuestions: 10 }, catalog).config.maxQuestions, 10);
  for (const bad of [0, 11, '2', 1.5]) {
    const { config, warnings } = resolveConfig({ maxQuestions: bad }, catalog);
    assert.equal(config.maxQuestions, 2);
    assert.equal(warnings.length, 1);
  }
});

test('a broken config file never throws: defaults plus a warning', () => {
  assert.deepEqual(parseRawConfig('{ not json'), { raw: {}, warning: 'factory.config.json est illisible : les réglages par défaut sont utilisés.' });
  assert.equal(parseRawConfig('[1]').raw && Object.keys(parseRawConfig('[1]').raw).length, 0);
  assert.deepEqual(parseRawConfig(null), { raw: {}, warning: null });
  assert.deepEqual(parseRawConfig('{"a":1}'), { raw: { a: 1 }, warning: null });
});

test('machine follows the general setting by default; only dev-server or github override it', () => {
  assert.equal(resolveConfig({}, catalog).config.machine, 'default');
  assert.equal(resolveConfig({ machine: 'github' }, catalog).config.machine, 'github');
  assert.equal(resolveConfig({ machine: 'dev-server' }, catalog).config.machine, 'dev-server');
  const { config, warnings } = resolveConfig({ machine: 'moon' }, catalog);
  assert.equal(config.machine, 'default');
  assert.ok(warnings.some((w) => w.includes('machine')));
});

test('production is unset by default (the stack sheet decides), set when asked, and an unknown value is dropped with a warning', async () => {
  const { effectiveProduction } = await import('../scripts/lib/config-core.mjs');
  assert.equal(resolveConfig({}, catalog).config.production, undefined);
  for (const mode of ['auto', 'approval', 'external']) assert.equal(resolveConfig({ production: mode }, catalog).config.production, mode);
  const bad = resolveConfig({ production: 'later' }, catalog);
  assert.equal(bad.config.production, undefined);
  assert.equal(bad.warnings.length, 1);
  // Unset: the sheet decides (« Manuelle » → external, anything else → automatic). Set: the setting wins.
  assert.equal(effectiveProduction({}, null), 'auto');
  assert.equal(effectiveProduction({}, { mode: 'auto' }), 'auto');
  assert.equal(effectiveProduction({}, { mode: 'manual' }), 'external');
  assert.equal(effectiveProduction({ production: 'auto' }, { mode: 'manual' }), 'auto');
  assert.equal(effectiveProduction({ production: 'external' }, null), 'external');
});

test('extra checks: kept when valid, left out when none, bad ones dropped with a warning', () => {
  assert.equal('extraChecks' in resolveConfig({}, catalog).config, false);
  assert.equal('extraChecks' in resolveConfig({ extraChecks: [] }, catalog).config, false);
  const { config, warnings } = resolveConfig({ extraChecks: [
    { label: ' Scan des secrets ', command: ' ./scripts/installer_outil.sh gitleaks ' },
    { label: 'Images', command: './scripts/scanner_images.sh --bases', enabled: false },
    { label: '', command: 'true' },
    { label: 'Deux lignes', command: 'true\nrm -rf /' },
    { label: 'x'.repeat(61), command: 'true' },
    'pas un objet',
  ] }, catalog);
  assert.deepEqual(config.extraChecks, [
    { label: 'Scan des secrets', command: './scripts/installer_outil.sh gitleaks', enabled: true },
    { label: 'Images', command: './scripts/scanner_images.sh --bases', enabled: false },
  ]);
  assert.equal(warnings.length, 4);
  assert.match(resolveConfig({ extraChecks: 'true' }, catalog).warnings.join(), /une liste est attendue/);
});

test('extra checks: at most ten', () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ label: `C${i}`, command: 'true' }));
  const { config, warnings } = resolveConfig({ extraChecks: many }, catalog);
  assert.equal(config.extraChecks.length, 10);
  assert.equal(warnings.length, 2);
});

test('checksMinutes defaults to 30 and only an integer from 5 to 180 is kept', () => {
  assert.equal(resolveConfig(undefined, catalog).config.checksMinutes, 30);
  assert.equal(resolveConfig({ checksMinutes: 90 }, catalog).config.checksMinutes, 90);
  for (const bad of [4, 181, 30.5, '90', null]) {
    const { config, warnings } = resolveConfig({ checksMinutes: bad }, catalog);
    assert.equal(config.checksMinutes, 30, String(bad));
    assert.ok(warnings.some((w) => w.includes('checksMinutes')));
  }
});

test('reserveMachine defaults to true and only a boolean is kept', () => {
  assert.equal(resolveConfig(undefined, catalog).config.reserveMachine, true);
  assert.equal(resolveConfig({ reserveMachine: false }, catalog).config.reserveMachine, false);
  assert.equal(resolveConfig({ reserveMachine: true }, catalog).config.reserveMachine, true);
  for (const bad of ['non', 0]) {
    const { config, warnings } = resolveConfig({ reserveMachine: bad }, catalog);
    assert.equal(config.reserveMachine, true, String(bad));
    assert.ok(warnings.some((w) => w.includes('reserveMachine')), String(bad));
  }
});

test('nonTestWorkflows keeps only workflow file names and defaults to an empty list', () => {
  assert.deepEqual(resolveConfig(undefined, catalog).config.nonTestWorkflows, []);
  const ok = resolveConfig({ nonTestWorkflows: ['deploy.yml', 'pages.yaml'] }, catalog);
  assert.deepEqual(ok.config.nonTestWorkflows, ['deploy.yml', 'pages.yaml']);
  assert.ok(!ok.warnings.some((w) => w.includes('nonTestWorkflows')));
  const bad = resolveConfig({ nonTestWorkflows: ['deploy.yml', '../x', 3] }, catalog);
  assert.deepEqual(bad.config.nonTestWorkflows, ['deploy.yml']);
  assert.ok(bad.warnings.some((w) => w.includes('nonTestWorkflows')));
  const notList = resolveConfig({ nonTestWorkflows: 'deploy.yml' }, catalog);
  assert.deepEqual(notList.config.nonTestWorkflows, []);
  assert.ok(notList.warnings.some((w) => w.includes('nonTestWorkflows')));
});

test('the schema of the rules accepts nonTestWorkflows as a list of workflow files', async () => {
  const { readFileSync } = await import('node:fs');
  const schema = JSON.parse(readFileSync(new URL('../schema/factory.config.schema.json', import.meta.url), 'utf8'));
  const prop = schema.properties.nonTestWorkflows;
  assert.equal(prop?.type, 'array');
  assert.equal(prop.items.type, 'string');
  const re = new RegExp(prop.items.pattern);
  assert.ok(['deploy.yml'].every((f) => re.test(f)));
  assert.ok(!re.test('../x'));
});

test('the schema of the rules accepts reserveMachine as a boolean, on by default', async () => {
  const { readFileSync } = await import('node:fs');
  const schema = JSON.parse(readFileSync(new URL('../schema/factory.config.schema.json', import.meta.url), 'utf8'));
  const prop = schema.properties.reserveMachine;
  assert.equal(prop?.type, 'boolean');
  assert.equal(prop.default, true);
});

import { wholeProjectLine, noEffectPath, noEffectProblem, noEffectSettings, noEffectHint } from '../scripts/lib/config-core.mjs';

test('a line covering the whole project is refused, a folder or a file is kept', () => {
  for (const l of ['/', '.', '*', './', '**', '/**', ' / ']) assert.equal(wholeProjectLine(l), true, l);
  for (const l of ['', 'docs', '.github/', 'notes/**']) assert.equal(wholeProjectLine(l), false, l);
  assert.equal(noEffectPath('./notes/**'), 'notes');
  assert.equal(noEffectPath('/a/b/'), 'a/b');
});

test('the refusal names the line and says nothing is saved', () => {
  assert.equal(noEffectProblem(['notes', '/']), '« / » couvre tout le projet : indiquez un dossier ou un fichier précis. Rien n\'est enregistré tant que cette ligne reste.');
  assert.equal(noEffectProblem(['notes']), null);
});

test('no-effect files and the docs box are absent by default and kept when set', () => {
  const none = resolveConfig({}, catalog).config;
  assert.equal('noEffectPaths' in none, false);
  assert.equal('checksReadDocs' in none, false);
  const { config, warnings } = resolveConfig({ noEffectPaths: ['notes/', '', '/', 'notes/'], checksReadDocs: true }, catalog);
  assert.deepEqual(config.noEffectPaths, ['notes/']);
  assert.equal(config.checksReadDocs, true);
  assert.equal(warnings.filter((w) => w.includes('couvre tout le projet')).length, 1);
  const bad = resolveConfig({ checksReadDocs: 'oui' }, catalog);
  assert.equal('checksReadDocs' in bad.config, false);
  assert.equal(bad.warnings.length, 1);
});

test('noEffectSettings reads the two settings from a raw config', () => {
  assert.deepEqual(noEffectSettings({}), { paths: [], checksReadDocs: false });
  assert.deepEqual(noEffectSettings({ noEffectPaths: ['notes', '/'], checksReadDocs: true }), { paths: ['notes'], checksReadDocs: true });
});

test('the hint of the no-effect files follows the docs box and says a line is a path', () => {
  assert.equal(noEffectHint(false), 'Un dossier ou un fichier par ligne, avec son chemin tel quel (par exemple notes/ ou docs/guide.md), pas un modèle comme *.md. Si seuls ces fichiers ont changé sur la version du projet, une modification déjà verte est intégrée sans relancer ses contrôles. Déjà compris : les fichiers de la factory, le glossaire et les décisions.');
  assert.equal(noEffectHint(true), 'Un dossier ou un fichier par ligne, avec son chemin tel quel (par exemple notes/ ou docs/guide.md), pas un modèle comme *.md. Si seuls ces fichiers ont changé sur la version du projet, une modification déjà verte est intégrée sans relancer ses contrôles. Déjà compris : les fichiers de la factory. Le glossaire et les décisions comptent, puisque vos tests les lisent.');
});
