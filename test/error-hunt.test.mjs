// The repeated-error hunt at the end of a general review (issue #605).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const text = readFileSync(new URL('../agent/stages/audit.md', import.meta.url), 'utf8');
const flat = text.replace(/\s+/g, ' ');
const hunt = flat.slice(flat.indexOf('## Chasse aux erreurs répétées'));
const between = (a, b) => flat.slice(flat.indexOf(a), flat.indexOf(b));

test('the hunt is step 3 quater, after the fixes and before the out-of-scope step', () => {
  const ter = flat.indexOf('3 ter.');
  const quater = flat.indexOf('3 quater. **Chasse aux erreurs répétées**');
  const out = flat.indexOf('4. **Hors périmètre**');
  assert.ok(ter >= 0 && ter < quater && quater < out);
  assert.ok(flat.includes('chacune suivie de ses corrections, puis la chasse aux erreurs répétées.'));
  assert.ok(between('1 bis.', '2. **Passe design').includes('chasse aux erreurs répétées'), 'the estimate counts the hunt');
  assert.ok(between('6. **PR**', '7. **Captures**').includes('une section « Erreurs répétées »'), 'the PR summary has its section');
});

test('the hunt section says what to read, what counts, how to protect, prove and record', () => {
  assert.ok(flat.includes('## Chasse aux erreurs répétées'));
  for (const s of ['50 au moins et 100 au plus', 'les 100 dernières', 'moins de 50 modifications : toutes', 'branche `claude/…`',
    'node .factory/scripts/thread.mjs <n>', 'ne comptent pas', '`[role:think] [kind:audit] Historique : …`', '`models.think`',
    'un contrôle automatique existant', "changement d'avis", 'au moins 2 fois', 'Au plus 5 familles',
    '« à traiter à la prochaine chasse »', 'Une famille par commit', "n'affaiblis jamais", "accepter le code d'aujourd'hui",
    '« non protégée »', 'au moins 2 cas réels', '« consigne seulement »', '`## Pièges connus`', '`CLAUDE.md`',
    'jamais dans `.factory/`', 'garde sa place et sa forme', 'seulement à la première règle posée', 'retire les règles',
    'remets les protections perdues', "rien n'est créé"]) {
    assert.ok(hunt.includes(s), `missing: ${s}`);
  }
});

test('protections are tried from the most solid to a written instruction, and the re-reads go to the think role', () => {
  const steps = ['(a) changer la structure du code', '(b) un contrôle automatique', '(c) un test', '(d) une consigne écrite'].map((s) => hunt.indexOf(s));
  assert.ok(steps.every((i) => i >= 0), String(steps));
  assert.ok(steps[0] < steps[1] && steps[1] < steps[2] && steps[2] < steps[3]);
  // Issue #788: the history, the families and the proofs are read by think sub-agents; the pilot writes the protection itself.
  for (const s of ['[role:think] [kind:audit] Historique', '[role:think] [kind:audit] Familles', '**Protection**, par toi']) assert.ok(hunt.includes(s), s);
  assert.doesNotMatch(hunt, /rôle `(audit|review|code)`/);
});

test('review fixes: carried-over families, trusted bugs only, sorted history, factory exception (issue #605)', () => {
  for (const s of ['sont reprises, avec leurs cas', 'renforcée et prouvée sur ce nouveau cas', 'prouvé de la même façon',
    'Un bug ouvert par une personne extérieure au projet ne compte pas.',
    '.author_association == "OWNER" or .author_association == "MEMBER" or .author_association == "COLLABORATOR"',
    '.user.login == "github-actions[bot]" or .user.login == "claude[bot]"', 'labels=factory:bug&state=all&since=<date>',
    'gh api --paginate "R/pulls?state=closed&base={{base}}&per_page=100"', '.head.repo.full_name == .base.repo.full_name',
    '"\\(.merged_at) #\\(.number) \\(.head.ref) \\(.title)"\' | sort -r', 'dont la branche est exactement `claude/issue-<n>-review`',
    "pas de section « Erreurs répétées »", "git log origin/{{base}} --since=<date> --grep='^Revert'",
    "l'AGENT.md demande à chaque agent de la lire",
    'Sauf pour la factory elle-même (`repo` et `factory` du payload sont le même dépôt) : corrige alors la source dans `agent/` ou `scripts/`, jamais `.factory/`.',
    '(étape 4 « Hors périmètre » plus haut, pas de `factory:kept`)',
    "puis ce que l'entretien a retiré, remis ou fusionné, les idées ouvertes dans la factory, et le lien vers la liste si elle existe"]) {
    assert.ok(hunt.includes(s), `missing: ${s}`);
  }
  assert.ok(!hunt.includes('sort=updated'), 'the history is sorted by merge date, not by update');
  assert.ok(between('1 bis.', '2. **Passe design').includes('(bien plus la première fois : 100 modifications)'));
});

test('second review round: full history, commits, real reviews, slices, docs PRs, tie-break (issue #605)', () => {
  for (const s of ['git rev-parse --is-shallow-repository', 'si le clone est partiel',
    'git fetch --shallow-since=<date> origin {{base}}', '`claude/revert-pr-<n>` déjà dans la liste',
    "Récupère d'abord le code du cas : `git fetch origin pull/<n>/head` (ou `git fetch origin <sha>`)",
    'pas seulement son diff final', 'puis le diff des commits utiles',
    'est la trace d\'une correction demandée par la relecture',
    'sans rien après `-review`', "porte l'étiquette `factory:audit`",
    'les bugs ne se lisent qu\'avec `thread.mjs`', 'sont ajoutés aux tranches du point 2',
    'avec les familles reprises au point 1', 'and (.head.ref | startswith("claude/docs-") | not)',
    'les PR de documents (`claude/docs-…`) ne comptent pas',
    'une remarque du propriétaire (captures ou recette) ou un bug',
    'une liste existante garde sa place et sa forme (ailleurs : `CLAUDE.md` la cite)']) {
    assert.ok(hunt.includes(s), `missing: ${s}`);
  }
  assert.ok(!hunt.includes('lis chaque bug'), 'the pilot does not read the bugs itself');
  const fetch = hunt.indexOf('git fetch --shallow-since'), log = hunt.indexOf("git log origin/{{base}} --since=<date>");
  assert.ok(fetch >= 0 && fetch < log, 'deepen the history before reading the reverts');
  const get = hunt.indexOf('git fetch origin pull/<n>/head'), wt = hunt.indexOf('git worktree');
  assert.ok(get >= 0 && get < wt, 'fetch the case before the worktree');
});

test('final review fixes: paginated commits, commit diffs via the API, known traps, worktree cleanup (issue #605)', () => {
  for (const s of ['gh api --paginate "R/pulls/<n>/commits?per_page=100" --jq \'.[] | "\\(.sha[0:7]) \\(.commit.message | split("\\n")[0])"\'',
    'gh api R/commits/<sha> -H "Accept: application/vnd.github.diff"',
    'et la liste « Pièges connus » actuelle (pour repérer une règle dont l\'erreur est revenue)',
    'git worktree remove', 'un commit à part']) {
    assert.ok(hunt.includes(s), `missing: ${s}`);
  }
  assert.ok(!hunt.includes('git show <sha>'), 'PR commits are not in the base history after a squash merge');
  assert.ok(!hunt.includes('gh api R/pulls/<n>/commits --jq'), 'the commit list is paginated');
});

// Issue #708: the hunt reads the end notes, cleans the list, sends factory ideas upstream, and runs on its own. Issue #788: no new
// note is written; the hunt reads the notes already written, else the history.
const readStage = () => readFileSync(new URL('../agent/stages/hunt.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
const agent = readFileSync(new URL('../agent/AGENT.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
const point = (a, b) => hunt.slice(hunt.indexOf(a), b ? hunt.indexOf(b) : undefined);

test('the hunt stage runs the shared hunt section alone, without design pass nor full code review (issue #708)', () => {
  const huntStage = readStage();
  for (const s of ['`claude/issue-<n>-hunt`', '« Chasse aux erreurs répétées » de `.factory/stages/audit.md`',
    'Pas de passe design', 'pas de relecture de tout le code', 'étape 0 de `build.md`',
    'commence par la section « Erreurs répétées »', 'Closes #<n>', '`factory:checks`',
    'aucune PR', '`factory:close` (sans label de raison)']) {
    assert.ok(huntStage.includes(s), `missing: ${s}`);
  }
  assert.ok(!huntStage.includes('journal-check.mjs'), 'the journal check is gone (issue #788)');
  assert.ok(huntStage.indexOf('Closes #<n>') < huntStage.indexOf('`factory:checks`'), 'the PR before factory:checks');
  assert.ok(huntStage.trimEnd().endsWith("retire `factory:running` de l'issue et de la PR."));
  assert.ok(agent.includes('feature ou bug, sauf les cas de `stages/ui-polish.md` et `stages/hunt.md`'));
});

test('the hunt reads the notes already written, else the history (issues #708, #788)', () => {
  const one = point('1. **Historique à lire.**', '2. **Lecture par tranches**');
  const notes = one.indexOf('`docs/notes/<n>.md`'), history = one.indexOf("par l'historique");
  assert.ok(notes >= 0 && notes < history, 'notes read before the history fallback');
  for (const s of ['`claude/issue-<n>-hunt` et `factory:hunt`', 'une note ne pose aucune règle']) {
    assert.ok(hunt.includes(s), `missing: ${s}`);
  }
  assert.ok(point('2. **Lecture par tranches**', '3. **Familles.**').includes('sans note'), 'slices are for requests without a note');
});

test('only the notes of the kept modifications are read, never every note of the project (issue #708)', () => {
  const one = point('1. **Historique à lire.**', '2. **Lecture par tranches**');
  assert.ok(one.includes('les notes déjà écrites de ces modifications'), 'notes are limited to the window');
  assert.ok(!one.includes('cat docs/notes/*.md'), 'old notes, already hunted, are not reread');
});

test('a hunt that delivers nothing reports unprotected families, and the next hunt rereads them (issue #708)', () => {
  const stage = readStage();
  assert.ok(stage.includes("rien n'a été livré ni nettoyé"), 'the no-PR condition');
  assert.ok(!stage.includes('aucune famille à protéger'), 'ambiguous when families end « non protégée »');
  for (const s of ['les familles trouvées mais non protégées, avec leur raison', 'la prochaine chasse relira ces mêmes modifications']) {
    assert.ok(stage.includes(s), `missing: ${s}`);
  }
});

test('the hunt cleans the list at every hunt, in a commit the owner can refuse (issue #708)', () => {
  const seven = point('7. **Entretien de la liste**', '8. **Erreurs venues de la factory**');
  for (const s of ['à chaque chasse', 'fusionne les règles qui se contredisent ou font doublon', 'un commit à part',
    'que le propriétaire peut refuser']) {
    assert.ok(seven.includes(s), `missing: ${s}`);
  }
  assert.ok(!hunt.includes('à chaque review générale, même sans'), 'the cleanup is not only for reviews');
});

test('an error coming from the factory becomes one idea upstream, never twice nor refused (issue #708)', () => {
  const eight = point('8. **Erreurs venues de la factory**', '9. **Résumé');
  for (const s of ['ouvre une idée dans la factory', '<!-- factory-hunt-idea -->', 'sans `factory:kept`', "sans nom ni lien d'un projet",
    'Jamais deux fois pour la même erreur', 'jamais une idée déjà refusée',
    'gh api --paginate "repos/<factory>/issues?labels=factory:feature&state=all&per_page=100"',
    'Sauf pour la factory elle-même (`repo` et `factory` du payload sont le même dépôt) : corrige alors la source dans `agent/` ou `scripts/`, jamais `.factory/`.']) {
    assert.ok(eight.includes(s), `missing: ${s}`);
  }
  const nine = point('9. **Résumé');
  for (const s of ["ce que l'entretien a retiré, remis ou fusionné", 'les idées ouvertes dans la factory']) {
    assert.ok(nine.includes(s), `missing: ${s}`);
  }
});

test('the hunt summary ends with the count of rules whose error came back (issue #711)', async () => {
  const { returnedRules } = await import('../panel/quality.mjs');
  const point9 = between('9. **Résumé « Erreurs répétées »**', 'Puis termine le run');
  const literal = '<!-- factory-rules-returned n=<N> -->';
  assert.ok(point9.includes(`\`${literal}\``), 'point 9 names the marker');
  assert.match(point9, /Pièges connus/);
  // What the instruction writes is what the panel reads.
  const body = `Résumé\n${literal.replace('<N>', '3')}`;
  assert.equal(returnedRules([{ merged_at: '2026-12-08T10:00:00Z', body }])[0].count, 3);
});

// Review I1 of #788: a modification with a note is not read by the slices, so its note's lines reach the families too.
test('the errors of the notes already written reach the families', () => {
  assert.ok(point('1. **Historique à lire.**', '2. **Lecture par tranches**').includes('chaque ligne est une erreur possible, comptée au point 3'));
  assert.ok(point('3. **Familles.**', '4. **Protection**').includes('reçoit ces erreurs et celles des notes'));
});
