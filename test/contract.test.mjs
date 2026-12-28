// Issue #794: the request « Se conformer au contrat de la factory », the same in every project, names no project and is
// found again only when a trusted author wrote it (open or closed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONTRACT_TITLE, CONTRACT_MARKER, CONTRACT_STATE, CONTRACT_PAYLOAD, DECIDED_MARKER, EARLIER_MARKERS, contractCard } from '../scripts/lib/contract.mjs';
import { contractBody } from '../scripts/relay/contract.mjs';
import { SHARED } from '../scripts/stamp-panel.mjs';

test('le texte de la demande porte ses repères et ne nomme aucun projet', () => {
  const body = contractBody();
  assert.equal(CONTRACT_TITLE, 'Se conformer au contrat de la factory');
  assert.ok(body.includes(CONTRACT_MARKER));
  assert.ok(body.includes(DECIDED_MARKER), 'starts without questions');
  for (const name of [/phoibe\//, /factory-template/, /github\.com\//]) assert.doesNotMatch(body, name);
  // No other hidden note nor element than its two own.
  const rest = body.replace(CONTRACT_MARKER, '').replace(DECIDED_MARKER, '');
  assert.doesNotMatch(rest, /[<>]/);
  const [owner, agent] = body.split('### For the agent');
  assert.ok(owner && agent, 'an owner part then an agent part');
  assert.equal(contractBody(), body, 'the same text for every project');
});

test("la partie de l'agent couvre tout le contrat", () => {
  const agent = contractBody().split('### For the agent')[1];
  for (const word of ['factory.config.json', '"quick"', '"full"', '"deploy"', '5 minutes', 'FACTORY_VERSION', 'emergency stop',
    'preprod', 'merge', 'preview', 'schedule', 'mutation', 'own alerts', 'sensitive', 'secret', 'vulnerab', '300 lines',
    'docs/journal/', 'cron', 'one per line', 'lines added', 'measured', 'FACTORY_TESTED_SHA', 'git status --porcelain']) {
    assert.ok(agent.includes(word), word);
  }
});

test('la demande déjà ouverte se retrouve, ouverte ou fermée, seulement si son auteur est de confiance', () => {
  const card = (n, extra = {}) => ({ number: n, state: 'open', body: `x\n${CONTRACT_MARKER}\ny`, user: { login: 'github-actions[bot]' }, author_association: 'NONE', ...extra });
  assert.equal(contractCard([card(3, { state: 'closed' })], 'acme')?.number, 3);
  assert.equal(contractCard([card(4, { user: { login: 'someone' } })], 'acme'), null);
  assert.equal(contractCard([card(5, { pull_request: {} })], 'acme'), null);
  assert.equal(contractCard([card(6, { body: 'nothing' })], 'acme'), null);
  assert.equal(contractCard([card(7, { untrusted: true })], 'acme'), null);
  assert.equal(contractCard(null, 'acme'), null);
  assert.equal(CONTRACT_PAYLOAD, '{"contractCard":true}');
});

// Issue #859: a project already brought to the first contract gets one new card for the rule that came after it.
test("la demande d'une version précédente du contrat ne compte plus : une nouvelle s'ouvre", () => {
  const old = { number: 2, state: 'closed', body: 'x\n<!-- factory-contract -->\ny', user: { login: 'github-actions[bot]' }, author_association: 'NONE' };
  assert.notEqual(CONTRACT_MARKER, '<!-- factory-contract -->');
  assert.equal(contractCard([old], 'acme'), null);
  assert.match(contractBody().split('### For the agent')[0], /déjà verts/);
});

test('le panneau reçoit le module partagé', () => {
  assert.ok(SHARED.includes('scripts/lib/contract.mjs'));
});

// Issue #906: revision 3 asks for the dry run of a deployment; a card of revision 2 is an earlier one.
test("la demande de la révision 2 du contrat est une version précédente, et la nouvelle demande l'essai du déploiement", () => {
  const old = { number: 2, state: 'closed', body: 'x\n<!-- factory-contract-2 -->\ny', user: { login: 'github-actions[bot]' }, author_association: 'NONE' };
  assert.equal(contractCard([old], 'acme'), null);
  assert.ok(EARLIER_MARKERS.includes('<!-- factory-contract-2 -->'));
  assert.match(contractBody().split('### For the agent')[0], /sans rien publier/);
  assert.match(contractBody().split('### For the agent')[1], /deployCheck/);
});

// Issue #929: revision 4, the full suite plays everything the release check asks for, browsers included.
test('la révision 4 demande une suite complète qui ne saute rien, navigateurs compris', () => {
  assert.ok(EARLIER_MARKERS.includes('<!-- factory-contract-3 -->'));
  const [owner, agent] = contractBody().split('### For the agent');
  for (const word of ['WebKit', 'Firefox', 'fiche du projet']) assert.ok(owner.includes(word), word);
  for (const word of ['deployCheck', '## Hors suite complète', 'never skips', 'WebKit', 'Firefox']) assert.ok(agent.includes(word), word);
});

// Issue #962: revision 5, the project describes its production server and its deployment sheet no longer asks for keys by hand.
test('la révision 5 demande de décrire le serveur de production et de corriger la fiche de déploiement', () => {
  assert.ok(EARLIER_MARKERS.includes('<!-- factory-contract-4 -->'));
  const [owner, agent] = contractBody().split('### For the agent');
  assert.match(owner, /compte de mise en ligne/);
  for (const word of ['deployServer', 'prepare', 'oldKeys', 'mise-en-ligne']) assert.ok(agent.includes(word), word);
});

// Issue #976: revision 6, the production key only works through a guard, which knows one repository and one version file.
test('la révision 6 décrit le garde-fou, la copie datée et l\'arrêt d\'urgence sur le compte de mise en ligne', () => {
  assert.equal(CONTRACT_MARKER, '<!-- factory-contract-6 -->');
  assert.equal(CONTRACT_STATE, 'contract-6');
  assert.ok(EARLIER_MARKERS.includes('<!-- factory-contract-5 -->'));
  const [owner, agent] = contractBody().split('### For the agent');
  assert.match(owner, /garde-fou/);
  assert.match(owner, /arrêt d'urgence.*compte de mise en ligne/);
  for (const word of ['repository', 'versionFile', 'dated copy', 'docker']) assert.ok(agent.includes(word), word);
  assert.match(agent, /emergency stop.*`factory-ml-`/);
});
