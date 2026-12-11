import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROLE_PHRASES, rolesUsing, rolesText, planLimitMessage, otherCardMessage, examples } from '../scripts/lib/plan-limit-text.mjs';
import { MODEL_ROLES, resolveModels } from '../scripts/lib/models.mjs';

const now = Date.parse('2026-11-28T14:30:00Z');
const at18 = Date.parse('2026-11-28T17:00:00Z');
const monday = Date.parse('2026-11-30T08:00:00Z');

test('the message names the role after « pour »: « Réfléchir » (issue #788)', () => {
  const text = planLimitMessage({ scope: 'model', family: 'fable', until: at18, roles: ['think'], now });
  assert.match(text, /\*\*Fable\*\*, utilisé pour « Réfléchir »\./);
  assert.match(text, /- choisir un autre moteur pour « Réfléchir » dans les Réglages généraux/);
  assert.match(text, /vers \*\*18:00\*\*/);
  assert.match(planLimitMessage({ scope: 'model', family: 'opus', until: at18, roles: ['execute'], now }), /\*\*Opus\*\*, utilisé pour « Exécuter »\./);
});

test('a far end time names the day', () => {
  const text = planLimitMessage({ scope: 'model', family: 'fable', until: monday, roles: ['think'], now });
  assert.match(text, /La limite se termine \*\*lundi\u00a0à\u00a09:00\*\*, d'après Claude\./);
  assert.match(text, /repart toute seule lundi\u00a0à\u00a09:00, là où/);
});

test('an unknown end time waits for the answer', () => {
  const text = planLimitMessage({ scope: 'model', family: 'opus', until: null, roles: ['execute'], now });
  assert.match(text, /Claude n'a pas dit quand la limite se termine : la carte attend votre réponse\. D'ici là/);
  assert.match(text, /\n- attendre la fin de la limite, puis répondre ici \(par exemple « réessaie »\) : la carte repart tout de suite ;\n/);
  assert.doesNotMatch(text, /repart toute seule/);
});

test('no roles: the family alone', () => {
  const text = planLimitMessage({ scope: 'model', family: 'haiku', until: at18, roles: [], now });
  assert.match(text, /travailler \*\*Haiku\*\*\. J'ai arrêté/);
  assert.match(text, /- choisir un autre moteur dans les Réglages généraux, puis répondre ici/);
});

test('every model: waiting is the only way', () => {
  const text = planLimitMessage({ scope: 'all', family: null, until: at18, roles: [], now });
  assert.match(text, /de faire travailler tous les moteurs\. J'ai arrêté/);
  assert.match(text, /Tous les moteurs sont concernés : changer de moteur n'aidera pas, il faut attendre\. La carte repart toute seule à\u00a018:00, là où elle s'était arrêtée ; si vous répondez ici avant \(par exemple « réessaie »\), elle repart tout de suite\./);
  assert.doesNotMatch(text, /Réglages généraux, puis/);
  const unknown = planLimitMessage({ scope: 'all', family: null, until: null, roles: [], now });
  assert.match(unknown, /il faut attendre\. Quand la limite sera passée, répondez ici \(par exemple « réessaie »\) : la carte repart tout de suite\.$/);
});

test("the pilot's model is set on claude.ai", () => {
  const text = planLimitMessage({ scope: 'pilot', family: 'fable', until: at18, roles: ['think'], now });
  assert.match(text, /travailler \*\*Fable\*\*, le moteur de l'agent qui pilote\. J'ai arrêté/);
  assert.match(text, /C'est le moteur de l'agent qui pilote, qui se règle sur claude\.ai et pas dans les Réglages généraux : changer de moteur ici n'aidera pas, il faut attendre\. La carte repart toute seule à\u00a018:00/);
  assert.doesNotMatch(text, /Réglages généraux, puis/);
  assert.match(planLimitMessage({ scope: 'pilot', family: null, until: null, roles: [], now }), /travailler le moteur de l'agent qui pilote\. J'ai arrêté/);
});

test('the roles of a family, in the order of the page: Réfléchir, Exécuter', () => {
  assert.deepEqual(rolesUsing('opus', resolveModels(null)), ['execute']);
  assert.deepEqual(rolesUsing('fable', resolveModels(null)), ['think']);
  assert.deepEqual(rolesUsing('opus', resolveModels({ models: { think: 'opus' } })), ['think', 'execute']);
  assert.deepEqual(rolesUsing(null, resolveModels(null)), []);
  assert.deepEqual(Object.keys(ROLE_PHRASES), MODEL_ROLES.map((r) => r.id));
  assert.match(rolesText(['think']), /Réfléchir/);
  assert.match(rolesText(['execute']), /Exécuter/);
  const both = rolesText(['think', 'execute']);
  assert.ok(both.indexOf('Réfléchir') < both.indexOf('Exécuter'), both);
  assert.match(both, / et pour /);
});

test('another card hit by the same limit', () => {
  assert.equal(otherCardMessage({ firstCard: { repo: 'phoibe/pulsar-wheel', issue: 12 }, repo: 'phoibe/factory' }),
    "Limite du forfait atteinte (signalée sur une autre carte) : j'ai arrêté cette tâche, elle reprendra avec les autres. Rien à faire de votre côté.");
  assert.equal(otherCardMessage({ firstCard: { repo: 'phoibe/pulsar-wheel', issue: 12 }, repo: 'phoibe/pulsar-wheel' }),
    "Limite du forfait atteinte (voir la carte #12) : j'ai arrêté cette tâche, elle reprendra avec les autres. Rien à faire de votre côté.");
  assert.equal(otherCardMessage({ firstCard: null, repo: 'phoibe/factory' }),
    "Limite du forfait atteinte : j'ai arrêté cette tâche, elle reprendra avec les autres. Rien à faire de votre côté.");
});

test('one example of each message, in plain French with « vous »', () => {
  const list = examples(now);
  assert.equal(list.length, 5);
  for (const { name, text } of list) {
    assert.ok(name && text, name);
    assert.doesNotMatch(text, /quota|\btu\b/i, name);
  }
});

// Issue #732: the message is posted on a card of this project, which may be public: another project is never named.
test('another project\'s card is never named nor linked', () => {
  for (const firstCard of [{ repo: 'phoibe/secret-app', issue: 12 }, { key: '0123456789abcdef', issue: 12 }]) {
    const text = otherCardMessage({ firstCard, repo: 'phoibe/factory' });
    assert.ok(!/secret-app|github\.com|#12/.test(text), text);
    assert.match(text, /une autre carte/);
  }
});
