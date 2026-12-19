// Issue #734: the guide, the stack sheet, the « Pièges connus » rule, the workflows, the 15-minute check and the
// install command all describe the same split (code runners, key runners) with the same names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import * as families from '../scripts/lib/job-families.mjs';
import * as runners from '../scripts/lib/runners.mjs';
import { installCommand } from '../panel/machine.mjs';

const read = (path) => readFileSync(path, 'utf8');

test('the guide describes the two accounts and the 2 runners, and no longer the light runner option', () => {
  const guide = read('docs/serveur-de-dev.md');
  assert.match(guide, /compte des clés/i);
  assert.match(guide, /compte du code/i);
  assert.match(guide, /2 runners/);
  assert.doesNotMatch(guide, /4 runners/);
  assert.ok(guide.includes('Séparation vérifiée'));
  assert.ok(guide.includes('C\'est prêt'));
  assert.ok(guide.includes('À sécuriser : relancez la commande d\'installation sur le serveur'));
  assert.doesNotMatch(guide, /--leger/);
});

test('the « Pièges connus » rule cites a protection that exists', () => {
  const claude = read('CLAUDE.md');
  const parts = claude.split(/^## /m);
  const last = parts[parts.length - 1];
  assert.match(last, /^Pièges connus\s*\n/);
  const line = last.split('\n').find((l) => l.includes('Cas : #734'));
  assert.ok(line, 'a rule for #734');
  const cited = line.match(/Tenue par :[^`]*`([^`]+\.test\.mjs)`/);
  assert.ok(cited, 'the rule names its test file');
  assert.ok(existsSync(cited[1]), `${cited[1]} exists`);
});

test('the workflows, the check and the install command agree on the names', () => {
  assert.equal(families.KEYS_VAR, runners.KEYS_VAR);
  const script = read('scripts/dev-server.sh');
  assert.match(script, new RegExp(`^KEY_LABEL=${runners.KEY_LABEL}$`, 'm'));
  // Issue #792: two runners per private project, one of each family.
  assert.match(script, /^WANTED=1$/m);
  assert.match(script, /^WANTED_KEYS=1$/m);
  assert.doesNotMatch(script, /LIGHT_LABEL|--leger\)/);
  assert.ok(read('.github/workflows/relay.yml').includes(runners.KEYS_VAR));
});

test('the key runners are always registered without the default labels, so the check never counts them as code runners', () => {
  const script = read('scripts/dev-server.sh');
  const keyCalls = script.split('\n').filter((l) => /^\s*add_runner\b/.test(l) && l.includes('$KEY_LABEL'));
  assert.ok(keyCalls.length > 0, 'the script registers key runners');
  for (const call of keyCalls) assert.match(call, /--no-default-labels/);
  // Every registration as the key account carries the key label.
  for (const call of script.split('\n').filter((l) => /^\s*add_runner\s+"\$KEY_USER"/.test(l))) assert.match(call, /--labels "\$KEY_LABEL"/);
  // A key runner as the command registers it (its one label) is never counted as a code runner by the check.
  const keyRunner = { status: 'online', labels: [{ name: runners.KEY_LABEL }] };
  assert.equal(runners.onlineRunners([keyRunner], runners.DEFAULT_LABELS), 0);
  assert.equal(runners.onlineRunners([keyRunner], [runners.KEY_LABEL]), 1);
});

test('the panel and the Mac tools give the same install command', () => {
  const line = read('scripts/factory.sh').split('\n').find((l) => /^\s*local cmd=/.test(l));
  assert.ok(line, 'factory.sh builds the command');
  const built = line.replace(/^\s*local cmd="/, '').replace(/"\s*$/, '').replace('$REPO', 'phoibe/mon-appli');
  assert.equal(installCommand('phoibe/mon-appli'), built);
});

test('the stack sheet says 4 runners per private project', () => {
  const stack = read('STACK.md');
  assert.match(stack, /4 runners par projet/);
  assert.doesNotMatch(stack, /2 runners par projet/);
});

// Issue #868: the « Déployer » command of a private project runs under its own deploy account.
test('the guide describes the deploy account and no longer puts the deploy among the key tasks', () => {
  const guide = read('docs/serveur-de-dev.md');
  assert.match(guide, /compte de mise en ligne/i);
  assert.ok(guide.includes(runners.DEPLOY_VAR));
  assert.ok(guide.includes(runners.DEPLOY_LABEL));
  assert.ok(guide.includes('Mise en ligne en attente'));
  const keyTasks = guide.split('\n').find((l) => l.startsWith('- celles qui utilisent **vos clés**'));
  assert.ok(keyTasks);
  assert.doesNotMatch(keyTasks, /mettre en ligne/);
  assert.equal(families.DEPLOY_VAR, runners.DEPLOY_VAR);
  const script = read('scripts/dev-server.sh');
  assert.match(script, new RegExp(`^DEPLOY_LABEL=${runners.DEPLOY_LABEL}$`, 'm'));
  for (const call of script.split('\n').filter((l) => /^\s*add_runner\s+"\$DEPLOY_USER"/.test(l))) assert.match(call, /--no-default-labels --labels "\$DEPLOY_LABEL"/);
  // The deploy runner as the command registers it is never counted as a code runner nor a key runner.
  const deployRunner = { status: 'online', labels: [{ name: runners.DEPLOY_LABEL }] };
  assert.equal(runners.onlineRunners([deployRunner], runners.DEFAULT_LABELS), 0);
  assert.equal(runners.onlineRunners([deployRunner], [runners.KEY_LABEL]), 0);
});
