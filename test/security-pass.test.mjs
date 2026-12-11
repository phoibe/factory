// The security pass with every hunt, and security findings become rules at the first case (issue #712).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const text = readFileSync(new URL('../agent/stages/audit.md', import.meta.url), 'utf8');
const flat = text.replace(/\s+/g, ' ');
const between = (a, b) => flat.slice(flat.indexOf(a), flat.indexOf(b));
const pass = flat.slice(flat.indexOf('## Passe de sécurité'));

test('the security pass is its own section, after the hunt, and the review runs it (issue #712)', () => {
  assert.ok(flat.includes('## Passe de sécurité'), 'section missing');
  assert.ok(flat.indexOf('## Chasse aux erreurs répétées') < flat.indexOf('## Passe de sécurité'));
  const quater = between('3 quater.', '4. **Hors périmètre**');
  assert.ok(quater.includes('« Passe de sécurité »'));
  assert.ok(quater.includes("trouvailles de sécurité de l'étape 3"), 'step 3 findings get their rule too');
  assert.ok(between('1 bis.', '2. **Passe design').includes('passe de sécurité'), 'the estimate counts it');
  assert.ok(between('6. **PR**', '7. **Captures**').includes('une section « Sécurité »'));
});

test('the pass reads the whole project under the security angle only, with think sub-agents (issues #712, #788)', () => {
  assert.ok(flat.includes('## Passe de sécurité'), 'section missing');
  for (const s of ['tout le code', 'pas un diff', '[role:think] [kind:security] Passe de sécurité', '`models.think`',
    'accès sans droit', 'injection', 'secrets', 'force brute']) assert.ok(pass.includes(s), `missing: ${s}`);
});

test('a finding becomes a rule from the first case, with a proven protection, outside the limit of 5 (issue #712)', () => {
  assert.ok(flat.includes('## Passe de sécurité'), 'section missing');
  // Issue #788: the pilot fixes and protects itself; a think sub-agent checks each proof.
  for (const s of ['dès le premier cas', '**Correction et protection**, par toi', "qui échoue d'abord", 'points 4 et 6 de la chasse',
    'Une trouvaille par commit', 'ne comptent pas parmi les 5', "n'affaiblis jamais", 'avant sa correction',
    '`[role:think] [kind:security]` vérifie', '« consigne seulement »', '`Cas :`', 'Crée cette partie']) assert.ok(pass.includes(s), `missing: ${s}`);
  assert.ok(!pass.includes('au moins 2 fois'), 'no second case is awaited');
});

test('a finding too big is a separate request, said in the summary, with no exploitable detail (issue #712)', () => {
  assert.ok(flat.includes('## Passe de sécurité'), 'section missing');
  const five = pass.slice(pass.indexOf('5. **Idée à trier**'), pass.indexOf('6. **Résumé « Sécurité »'));
  for (const s of ['étape 4 « Hors périmètre »', '« non corrigée ici »', 'jamais passée sous silence'])
    assert.ok(five.includes(s), `missing: ${s}`);
  const six = pass.slice(pass.indexOf('6. **Résumé « Sécurité »'));
  for (const s of ['la correction', 'la protection posée', 'Aucune faille trouvée par la passe de sécurité.',
    "Jamais le détail qui permettrait de l'exploiter", "ni dans l'issue ouverte", 'ni dans un message de commit'])
    assert.ok(six.includes(s), `missing: ${s}`);
});

const huntStage = readFileSync(new URL('../agent/stages/hunt.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');

test('the hunt launched alone runs the security pass and reports it (issue #712)', () => {
  const three = huntStage.slice(huntStage.indexOf('3. **Chasse**'), huntStage.indexOf('4. **Rien de livré**'));
  assert.ok(three.includes('« Passe de sécurité » de `.factory/stages/audit.md`'));
  assert.ok(three.indexOf('« Chasse aux erreurs répétées »') < three.indexOf('« Passe de sécurité »'), 'the hunt first');
  assert.ok(three.includes('pas de relecture de tout le code'), 'still no general code review');
  const four = huntStage.slice(huntStage.indexOf('4. **Rien de livré**'), huntStage.indexOf('5. **Vérifie**'));
  for (const s of ['aucune trouvaille de sécurité corrigée', 'Aucune faille trouvée par la passe de sécurité.', '« non corrigée ici »'])
    assert.ok(four.includes(s), `missing: ${s}`);
  const six = huntStage.slice(huntStage.indexOf('6. **PR**'), huntStage.indexOf('7. '));
  assert.ok(six.indexOf('« Erreurs répétées »') < six.indexOf('la section « Sécurité »'), 'security after repeated errors');
  assert.ok(huntStage.slice(0, huntStage.indexOf('3. **Chasse**')).includes('passe de sécurité'), 'intro or estimate names it');
});

const read = (p) => readFileSync(new URL(`../agent/${p}`, import.meta.url), 'utf8').replace(/\s+/g, ' ');

test('a sensitive request turns each security finding into a rule, and AGENT.md says who edits the list (issue #712)', () => {
  // Issue #788: the security review of a sensitive request lives in sensitive.md.
  const sensitive = read('stages/sensitive.md');
  const bis = sensitive.slice(sensitive.indexOf('**Revue de sécurité**'), sensitive.indexOf('**Tours de relecture**'));
  for (const s of ['pour un changement concerné, la passe sécurité de la relecture finale', "Corrige ce qu'il trouve avec un test qui échoue d'abord",
    '« Pièges connus »', 'dès le premier cas', '« Passe de sécurité » de `.factory/stages/audit.md`',
    'ligne « Sécurité »', 'la règle ajoutée']) assert.ok(bis.includes(s), `missing: ${s}`);
  const agent = read('AGENT.md');
  assert.ok(!agent.includes('Seule une review générale modifie cette liste'));
  const traps = agent.slice(agent.indexOf('Lis aussi la partie « Pièges connus »'), agent.indexOf("3. Lis l'issue et son fil"));
  for (const s of ['chasse aux erreurs répétées', '`stages/audit.md`', 'revue de sécurité', '`stages/sensitive.md`',
    "N'y ajoute rien d'autre", 'faille de sécurité']) assert.ok(traps.includes(s), `missing: ${s}`);
  assert.match(agent, /\| `think` \(Réfléchir\) \|[^|]*\|[^|]*\|[^|]*`security`/);
  assert.ok(read('stages/code-review.md').includes('passe de sécurité'));
});

test('a security finding left « non corrigée ici » waits in « Idées à trier », and its fixing request adds the rule (issue #755)', () => {
  const five = pass.slice(pass.indexOf('5. **Idée à trier**'), pass.indexOf('6. **Résumé « Sécurité »'));
  for (const s of ['sans `factory:kept`', '« Idées à trier »', '« Sécurité : »', 'même si elle ressemble à une idée refusée',
    'sa correction doit ajouter', '« Pièges connus »', 'protection prouvée', '« non corrigée ici »'])
    assert.ok(five.includes(s), `missing: ${s}`);
  assert.ok(!five.includes('avec le label `factory:kept`'), 'a finding no longer launches itself');
  const agent = read('AGENT.md');
  const traps = agent.slice(agent.indexOf('Lis aussi la partie « Pièges connus »'), agent.indexOf("3. Lis l'issue et son fil"));
  for (const s of ['« non corrigée ici »', 'points 2 à 4 de la « Passe de sécurité »'])
    assert.ok(traps.includes(s), `missing: ${s}`);
  assert.ok(traps.indexOf('« non corrigée ici »') < traps.indexOf("N'y ajoute rien d'autre"), 'named before the ban');
});

test('a finding already opened is looked up among trusted requests, read through thread.mjs (issue #755)', () => {
  const five = pass.slice(pass.indexOf('5. **Idée à trier**'), pass.indexOf('6. **Résumé « Sécurité »'));
  for (const s of ['--paginate', 'startswith("Sécurité : ")', '.author_association == "OWNER"', 'thread.mjs'])
    assert.ok(five.includes(s), `missing: ${s}`);
});

test('a waiting finding is not opened twice, a discarded one is not reopened (issue #755)', () => {
  const five = pass.slice(pass.indexOf('5. **Idée à trier**'), pass.indexOf('6. **Résumé « Sécurité »'));
  for (const s of ['pas ouverte une deuxième fois', 'jamais rouverte', 'même si la faille est toujours là', '`not_planned`'])
    assert.ok(five.includes(s), `missing: ${s}`);
  const six = pass.slice(pass.indexOf('6. **Résumé « Sécurité »'));
  for (const s of ['« non corrigée, écartée par vous »', 'le lien de la demande fermée', 'celle qui attend'])
    assert.ok(six.includes(s), `missing: ${s}`);
  const four = huntStage.slice(huntStage.indexOf('4. **Rien de livré**'), huntStage.indexOf('5. **Vérifie**'));
  assert.ok(four.includes('« non corrigée, écartée par vous »'), 'the hunt without PR says the discarded ones too');
});

test('a finding already fixed in review step 3 is proven on the commit before its fix (issue #712)', () => {
  const three = pass.slice(pass.indexOf('3. **Preuve.**'), pass.indexOf('4. **Liste « Pièges connus »'));
  for (const s of ["déjà corrigée à l'étape 3", 'rejoue la protection', 'commit qui précède sa correction', 'point 5 de la chasse'])
    assert.ok(three.includes(s), `missing: ${s}`);
});

test('the summary cites only the discarded findings this pass found again, not every one ever discarded (issue #755)', () => {
  const six = pass.slice(pass.indexOf('6. **Résumé « Sécurité »'));
  assert.ok(six.includes('celles retrouvées par cette passe que le propriétaire a jetées, « non corrigée, écartée par vous »'),
    'point 6 limits the discarded ones to those found again');
  const four = huntStage.slice(huntStage.indexOf('4. **Rien de livré**'), huntStage.indexOf('5. **Vérifie**'));
  assert.ok(four.includes('celles retrouvées par cette passe que le propriétaire a jetées, « non corrigée, écartée par vous »'),
    'the hunt without PR limits them the same way');
});
