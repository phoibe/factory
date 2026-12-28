import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PROD_PATH } from '../scripts/lib/config-core.mjs';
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

test('production: two modes; « Externe » and a « Manuelle » sheet read as « Sur mon accord », and a sensitive project is always on approval', async () => {
  const { effectiveProduction, PRODUCTION_MODES } = await import('../scripts/lib/config-core.mjs');
  assert.deepEqual(PRODUCTION_MODES, ['auto', 'approval']);
  assert.equal(resolveConfig({}, catalog).config.production, undefined);
  for (const mode of ['auto', 'approval']) assert.equal(resolveConfig({ production: mode }, catalog).config.production, mode);
  const old = resolveConfig({ production: 'external' }, catalog);
  assert.equal(old.config.production, 'approval');
  assert.deepEqual(old.warnings, []);
  const bad = resolveConfig({ production: 'later' }, catalog);
  assert.equal(bad.config.production, undefined);
  assert.equal(bad.warnings.length, 1);
  assert.equal(effectiveProduction({}, null), 'auto');
  assert.equal(effectiveProduction({}, { mode: 'auto' }), 'auto');
  assert.equal(effectiveProduction({}, { mode: 'manual' }), 'approval');
  assert.equal(effectiveProduction({ production: 'auto' }, { mode: 'manual' }), 'auto');
  assert.equal(effectiveProduction({ production: 'external' }, null), 'approval');
  assert.equal(effectiveProduction({ production: 'auto', sensitive: true }, null), 'approval');
  assert.equal(resolveConfig({ production: 'auto', sensitive: true }, catalog).config.sensitive, true);
  assert.equal(resolveConfig({}, catalog).config.sensitive, false);
});

test('default checks: types, style, tests, build and CLAUDE.md on; accessibility, journeys, preview and live check off', () => {
  const { checks } = resolveConfig({}, catalog).config;
  for (const k of ['typecheck', 'lint', 'test', 'build', 'claudeMd']) assert.equal(checks[k], true, k);
  // Issue #904: the « audit » switch is gone; a project's old rules that still carry it load as before.
  assert.equal('audit' in checks, false);
  assert.equal('audit' in resolveConfig({ checks: { audit: true } }, catalog).config.checks, false);
  for (const k of ['a11y', 'e2e', 'preview', 'liveCheck']) assert.equal(checks[k], false, k);
  // A choice the project already made stays.
  const kept = resolveConfig({ checks: { a11y: true, e2e: true, lint: false } }, catalog).config.checks;
  assert.equal(kept.a11y, true);
  assert.equal(kept.e2e, true);
  assert.equal(kept.lint, false);
});

test('project commands: one-line commands kept, an empty or bad one dropped with a warning, none means no key', () => {
  assert.equal('commands' in resolveConfig({}, catalog).config, false);
  const { config, warnings } = resolveConfig({ commands: { quick: ' npm run check ', full: 'make full', deploy: './deploy.sh', other: 'x' } }, catalog);
  assert.deepEqual(config.commands, { quick: 'npm run check', full: 'make full', deploy: './deploy.sh' });
  assert.equal(warnings.length, 1);
  const bad = resolveConfig({ commands: { quick: 'a\nb', full: 'x'.repeat(501), deploy: '' } }, catalog);
  assert.equal('commands' in bad.config, false);
  assert.equal(bad.warnings.length, 2);
  assert.equal(resolveConfig({ commands: 'npm test' }, catalog).warnings.length, 1);
});

test('the retired settings (files without effect, tests that read the docs) are ignored without a warning', () => {
  const { config, warnings } = resolveConfig({ noEffectPaths: ['notes/'], checksReadDocs: true }, catalog);
  assert.equal('noEffectPaths' in config, false);
  assert.equal('checksReadDocs' in config, false);
  assert.deepEqual(warnings, []);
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

test('the schema of the rules accepts reserveMachine as a boolean, on by default', async () => {
  const { readFileSync } = await import('node:fs');
  const schema = JSON.parse(readFileSync(new URL('../schema/factory.config.schema.json', import.meta.url), 'utf8'));
  const prop = schema.properties.reserveMachine;
  assert.equal(prop?.type, 'boolean');
  assert.equal(prop.default, true);
});


// Issue #962: the project's production server. The panel saves the rules from resolveConfig's answer: a valid one must
// come back unchanged, or the first save would lose it.
test('the production server of a project comes back unchanged, and the schema knows it', () => {
  const deployServer = { address: 'deploy@prod.example:2222', repository: '/srv/mon-appli.git', versionFile: '/srv/mon-appli/VERSION', prepare: './deploy/prepare.sh', oldKeys: ['.ssh/prod_key'] };
  const { config, warnings } = resolveConfig({ deployServer }, catalog);
  assert.deepEqual(config.deployServer, deployServer);
  assert.deepEqual(warnings, []);
  assert.equal(resolveConfig({}, catalog).config.deployServer, undefined);
  const schema = JSON.parse(readFileSync('schema/factory.config.schema.json', 'utf8')).properties.deployServer;
  assert.deepEqual(Object.keys(schema.properties), ['address', 'repository', 'versionFile', 'prepare', 'oldKeys']);
  assert.match('deploy@prod.example', new RegExp(schema.properties.address.pattern));
});

test('an administrator account or a wrong address drops the production server, with a warning', () => {
  for (const address of ['root@prod.example', 'prod.example', 'a@-oProxyCommand=x', 'a@h;x', 'a@h:70000', 'a@h:0', 'a@h x', undefined]) {
    const { config, warnings } = resolveConfig({ deployServer: { address } }, catalog);
    assert.equal(config.deployServer, undefined, String(address));
    assert.equal(warnings.length, 1, String(address));
  }
  assert.equal(resolveConfig({ deployServer: 'x' }, catalog).config.deployServer, undefined);
});

// Issue #976: what the key's guard lets through; the same pattern everywhere it is checked.
test('the production repository and version file are plain absolute paths, or left out with a warning', () => {
  for (const path of ['/a/../b', '/a//b', '/a/', 'a/b', '/a/.ssh/x', "/a'b", '/a b', '/a\n', `/${'a'.repeat(200)}`, 3]) {
    for (const field of ['repository', 'versionFile']) {
      const { config, warnings } = resolveConfig({ deployServer: { address: 'deploy@prod.example', [field]: path } }, catalog);
      assert.deepEqual(config.deployServer, { address: 'deploy@prod.example' }, String(path));
      assert.equal(warnings.length, 1, String(path));
    }
  }
  const same = resolveConfig({ deployServer: { address: 'deploy@prod.example', repository: '/srv/a', versionFile: '/srv/a' } }, catalog);
  assert.deepEqual(same.config.deployServer, { address: 'deploy@prod.example', repository: '/srv/a' });
  assert.equal(same.warnings.length, 1);
  const { properties } = JSON.parse(readFileSync('schema/factory.config.schema.json', 'utf8')).properties.deployServer;
  assert.equal(properties.repository.pattern, PROD_PATH);
  assert.equal(properties.versionFile.pattern, PROD_PATH);
  for (const script of ['scripts/dev-server.sh', 'scripts/factory.sh']) assert.ok(readFileSync(script, 'utf8').includes(`PATH_RE='${PROD_PATH}'`), script);
});

test('a preparation on several lines and old keys outside the account are left out', () => {
  const { config, warnings } = resolveConfig({ deployServer: { address: 'deploy@prod.example', prepare: 'a\nb', oldKeys: ['ok/key', '../x', '/abs', '-x', 'a/../b', 3] } }, catalog);
  assert.deepEqual(config.deployServer, { address: 'deploy@prod.example', oldKeys: ['ok/key'] });
  assert.equal(warnings.length, 2);
});
