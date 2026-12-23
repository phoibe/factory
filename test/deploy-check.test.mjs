// Issue #906: a project that deploys itself may declare a dry run of its deployment (`commands.deployCheck`, « Tester le
// déploiement »): the deploy job runs it just before the real command; nothing declared, nothing runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { deployCheckCommand } from '../scripts/deploy-version.mjs';

const SCRIPT = new URL('../scripts/deploy-version.mjs', import.meta.url).pathname;
const rules = (commands) => JSON.stringify({ commands });
const cli = (commands, ...args) => {
  const f = join(mkdtempSync(join(tmpdir(), 'deploy-check-')), 'factory.config.json');
  writeFileSync(f, rules(commands));
  return spawnSync(process.execPath, [SCRIPT, '--command', f, ...args], { encoding: 'utf8' });
};

test('the dry run command is read from the rules, or is none', () => {
  assert.equal(deployCheckCommand(rules({ deploy: './deploy.sh', deployCheck: './deploy.sh --dry-run' })), './deploy.sh --dry-run');
  assert.equal(deployCheckCommand(rules({ deploy: './deploy.sh' })), null);
});

test('--check prints the dry run command, or nothing when the project declares none', () => {
  const r = cli({ deploy: './deploy.sh', deployCheck: './deploy.sh --dry-run' }, '--check');
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), './deploy.sh --dry-run');
  const none = cli({ deploy: './deploy.sh' }, '--check');
  assert.equal(none.status, 0);
  assert.equal(none.stdout, '');
});

test('--command without --check still prints the deploy command itself', () => {
  assert.equal(cli({ deploy: './deploy.sh', deployCheck: './deploy.sh --dry-run' }).stdout.trim(), './deploy.sh');
});

test('--check on a project without a « Déployer » command fails like --command', () => {
  assert.notEqual(cli({}, '--check').status, 0);
});
