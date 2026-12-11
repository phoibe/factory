# Une trouvaille de sécurité devient une règle dès le premier cas, avec une passe de sécurité à chaque chasse (#712) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (one `code` agent, tasks in order, TDD: failing test first in every task). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** every security finding (security review of a sensitive request, security pass of a hunt or of a general review) gets a proven protection and a line in the « Pièges connus » from its first case; a security pass over the whole project runs with every « chasse aux erreurs répétées », alone or inside a general review, and reports in a « Sécurité » part of the summary.

**Architecture:** instructions only, no engine code. One new section `## Passe de sécurité` in `agent/stages/audit.md` holds the whole rule (reading, fix, protection, proof, list line, too-big finding, summary). `hunt.md`, step 3 quater of `audit.md` and step 5 bis of `build.md` point to it instead of repeating it. `agent/AGENT.md` stops saying that only a general review edits the list.

**Tech Stack:** Markdown instructions in `agent/`, tests with `node --test` (`npm test`) that read the stage files.

**Spec:** issue #712, last `<!-- factory-spec -->` comment (`node .factory/scripts/thread.mjs 712`); `docs/adr/0045-une-trouvaille-de-securite-devient-une-regle-des-le-premier-cas.md`; `GLOSSARY.md` « Passe de sécurité », « Trouvaille de sécurité », « Pièges connus », « Erreur répétée » (ADR and glossary are already written: do not rewrite them, use their words).

## Decisions taken here

- **No new sub-agent kind.** The pass uses `[role:review] [kind:security] Passe de sécurité : <partie>` (`model` and `effort` of `models.review`). `security` already exists in `agent/scripts/usage.mjs`, `panel/consumption.mjs` and their tests: none of them changes. `laneCheck` in `agent/scripts/fabrication.mjs` reads `security` agents as « sensitive », but only when a fast lane was noted, which never happens in a hunt or a review: untouched.
- **How the pass reads:** all the code of the project (not a diff, so not the `security-review` skill, which only reads a diff), one fresh sub-agent per large part, a single one for a small project, all at the same time. Only angle: the list of step 5 bis of `build.md` (accès sans droit, données d'un autre visibles, injection, secrets, force brute). Each finding comes back as: one plain sentence, the file, how it can be reached. A reader that fails twice is relaunched once, same role.
- **In a general review:** the pass runs too (glossary: « review générale comprise »), and the security findings of step 3 (already fixed there) are handed to it as findings: they get their protection and their rule the same way, without being fixed twice.
- **Fix and protection:** each finding goes to a `code` sub-agent (`[role:code] [kind:review-fix] Sécurité : …`): failing test or check first, on the code as found, then the fix. Same order as point 4 of the hunt, (a) to (d). One finding per commit: fix, protection, list line.
- **Proof on the first case:** the protection refuses the code as it was before the fix (it was red before the fix commit) and accepts the fixed code; a `review` sub-agent checks it. No worktree needed: the case is the current code. A finding that can only get a written instruction is delivered « consigne seulement » with its single case.
- **List line:** format and place of point 6 of the hunt. `Cas :` is the number of the request where it was found (the sensitive request, the hunt card or the review card). The rule says what to do, never how to exploit.
- **Not counted in the 5:** findings are outside the « au plus 5 familles » limit and are never left « à traiter à la prochaine chasse ».
- **Too big to fix on the spot:** a separate request, opened as in step 4 « Hors périmètre » of `audit.md` (« Ouvrir une issue » of AGENT.md, no `factory:kept`), listed in the summary with its link under the words « non corrigée ici ». No list line yet (no protection to cite): the rule is added by the request that fixes it.
- **No exploitable detail** for a finding that is not fixed yet: neither in the PR summary, nor in the issue opened for it, nor in a commit message (what is exposed in one plain sentence, never where or how).
- **Summary part « Sécurité »** (hunt PR and general review PR): per finding, one plain sentence, the fix, the protection; then the findings « non corrigée ici » with their links. Nothing found: the single sentence « Aucune faille trouvée par la passe de sécurité. »
- **Hunt with no PR:** the « Rien de livré » case of `hunt.md` also requires that the pass found nothing; its message on the issue then carries the same single sentence. A finding too big to fix, with nothing else delivered: still no PR, the message cites the opened request.
- **Sensitive request (`build.md` 5 bis):** the test written first is the protection; if a stronger one fits (check, structure), use it. The line « Sécurité » of the PR summary says, per finding, what was fixed and the rule added; nothing found: « Sécurité : revue faite, rien trouvé. »
- **Not touched:** `bugfix.md` (it has no security review today; out of scope), `.github/`, `panel/`, `scripts/`, `GLOSSARY.md`, ADR 0045.

## Global Constraints

- Edit `agent/` only for instructions. Never `.factory/` nor `.claude/skills/`: no test compares them with `agent/`, the factory's sync regenerates them after the merge (`chore(factory): sync skills and agent instructions`). In instruction text, paths stay written `.factory/stages/…` as today.
- Instructions are in French, plain words, with the glossary's terms: « passe de sécurité », « trouvaille de sécurité », « revue de sécurité » (never « audit de sécurité », « chasse de sécurité », « contrôle de sécurité »).
- The security review at every request stays reserved to sensitive requests; no outside tool or service.
- No existing test or check is weakened: existing assertions of `test/error-hunt.test.mjs`, `test/scope-check.test.mjs`, `test/proven-review.test.mjs`, `test/fast-lane.test.mjs`, `test/usage.test.mjs` must pass unchanged. Keep in particular: the sentence `Corrige ce qu'il trouve avec un test qui échoue d'abord` in 5 bis, the sensitive list exactly twice in `build.md`, `[kind:security]` in `build.md`, `au plus 5 familles` in the hunt, the last line of `audit.md` and `hunt.md` (« Puis termine le run… »), and none of the strings the hunt tests forbid (`sort=updated`, `lis chaque bug`, `git show <sha>`, `à chaque review générale, même sans`, `aucune famille à protéger`).
- Tests follow the pattern of `test/error-hunt.test.mjs`: file read, whitespace flattened, short key phrases (a few words, the ones this plan fixes) and order checks with `indexOf`; never a whole sentence.
- Write `docs/notes/712.md` and the spec file as `build.md` asks; they are not tasks of this plan.

## Review Focus

- A project with no « Pièges connus » yet whose first rule is a security finding: the section must be created then (point 6 applies) — pinned in Task 1.
- A public project: the summary and the opened issue leak nothing exploitable for an unfixed finding — pinned in Task 1.
- A hunt that finds only a security finding (no repeated error): it must open a PR, not fall in « Rien de livré » — pinned in Task 2.
- A general review whose step 3 already fixed a security bug: it still gets its rule — pinned in Task 1.
- An agent of an ordinary request reading AGENT.md must not conclude it may add rules itself — pinned in Task 3.

---

### Task 1: the « Passe de sécurité » section and the general review

**Files:**
- Modify: `agent/stages/audit.md` (intro line 4, step 1 bis, step 3 quater, step 6, new section before the last line)
- Test: `test/security-pass.test.mjs` (create)

**Interfaces:**
- Produces: section title `## Passe de sécurité` in `agent/stages/audit.md`, with numbered points `1. **Lecture.**`, `2. **Correction et protection.**`, `3. **Preuve.**`, `4. **Liste « Pièges connus ».**`, `5. **Trop gros pour être corrigé ici.**`, `6. **Résumé « Sécurité »**`. Tasks 2 and 3 cite it as « Passe de sécurité » de `.factory/stages/audit.md`.

- [ ] **Step 1: Write the failing tests** in `test/security-pass.test.mjs` (same header, `flat` and `between` helpers as `test/error-hunt.test.mjs`; `pass` = `flat` from `## Passe de sécurité` to the end):

```js
test('the security pass is its own section, after the hunt, and the review runs it (issue #712)', () => {
  assert.ok(flat.indexOf('## Chasse aux erreurs répétées') < flat.indexOf('## Passe de sécurité'));
  const quater = between('3 quater.', '4. **Hors périmètre**');
  assert.ok(quater.includes('« Passe de sécurité »'));
  assert.ok(quater.includes("trouvailles de sécurité de l'étape 3"), 'step 3 findings get their rule too');
  assert.ok(between('1 bis.', '2. **Passe design').includes('passe de sécurité'), 'the estimate counts it');
  assert.ok(between('6. **PR**', '7. **Captures**').includes('une section « Sécurité »'));
});

test('the pass reads the whole project under the security angle only, with review sub-agents (issue #712)', () => {
  for (const s of ['tout le code', 'pas un diff', '[role:review] [kind:security] Passe de sécurité', '`models.review`',
    'accès sans droit', 'injection', 'secrets', 'force brute']) assert.ok(pass.includes(s), `missing: ${s}`);
});

test('a finding becomes a rule from the first case, with a proven protection, outside the limit of 5 (issue #712)', () => {
  for (const s of ['dès le premier cas', '[role:code] [kind:review-fix]', 'qui échoue d\'abord', 'points 4 et 6 de la chasse',
    'Une trouvaille par commit', 'ne comptent pas parmi les 5', "n'affaiblis jamais", 'avant sa correction',
    'rôle `review` vérifie', '« consigne seulement »', '`Cas :`', 'Crée cette partie']) assert.ok(pass.includes(s), `missing: ${s}`);
  assert.ok(!pass.includes('au moins 2 fois'), 'no second case is awaited');
});

test('a finding too big is a separate request, said in the summary, with no exploitable detail (issue #712)', () => {
  const five = pass.slice(pass.indexOf('5. **Trop gros'), pass.indexOf('6. **Résumé « Sécurité »'));
  for (const s of ['étape 4 « Hors périmètre »', 'sans `factory:kept`', '« non corrigée ici »', 'jamais passée sous silence'])
    assert.ok(five.includes(s), `missing: ${s}`);
  const six = pass.slice(pass.indexOf('6. **Résumé « Sécurité »'));
  for (const s of ['la correction', 'la protection posée', 'Aucune faille trouvée par la passe de sécurité.',
    "jamais le détail qui permettrait de l'exploiter", "ni dans l'issue ouverte", 'ni dans un message de commit'])
    assert.ok(six.includes(s), `missing: ${s}`);
});
```

- [ ] **Step 2: Run** `node --test test/security-pass.test.mjs` — Expected: 4 FAIL (section missing).
- [ ] **Step 3: Write the section and the pointers in `agent/stages/audit.md`**, following « Decisions taken here » point by point and containing the phrases the tests name:
  - intro: « …puis la chasse aux erreurs répétées. » stays (an existing test pins it); add a sentence after it: the hunt comes with its passe de sécurité.
  - 1 bis: add that the estimate also counts the passe de sécurité.
  - 3 quater: after the hunt, follow « Passe de sécurité » plus bas, same branch, same PR, and hand it the « trouvailles de sécurité de l'étape 3 ».
  - step 6: add « une section « Sécurité » (point 6 de la passe de sécurité) » after the « Erreurs répétées » section.
  - new `## Passe de sécurité` with its 6 points, placed after point 9 of the hunt and before the final « Puis termine le run… » line. Point 2 refers to « points 4 et 6 de la chasse » for the protection order and the list line instead of repeating them; point 4 repeats only: created at the first rule (« Crée cette partie… »), `Cas :` = the request where it was found.
- [ ] **Step 4: Run** `node --test test/security-pass.test.mjs test/error-hunt.test.mjs` — Expected: all PASS.
- [ ] **Step 5: Commit** `git add agent/stages/audit.md test/security-pass.test.mjs` — message `feat(agent): security pass with every hunt, findings become rules at the first case (#712)`.

### Task 2: the hunt launched alone

**Files:**
- Modify: `agent/stages/hunt.md` (intro, steps 2, 3, 4, 6)
- Test: `test/security-pass.test.mjs`

**Interfaces:**
- Consumes: `## Passe de sécurité` of Task 1.

- [ ] **Step 1: Write the failing test:**

```js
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
```

- [ ] **Step 2: Run** `node --test test/security-pass.test.mjs` — Expected: the new test FAILS.
- [ ] **Step 3: Edit `agent/stages/hunt.md`:** intro and step 2 name the passe de sécurité (the estimate counts it); step 3: after the hunt section, follow « Passe de sécurité » de `.factory/stages/audit.md`, and say the « pas de relecture de tout le code » sentence means the general code review (the pass reads the code under the security angle only); step 4: the no-PR condition adds « aucune trouvaille de sécurité corrigée », the message adds the single sentence, or the findings « non corrigée ici » with the link of their request; step 6: after « Erreurs répétées », la section « Sécurité » (point 6 de la passe). Keep « commence par la section « Erreurs répétées » ».
- [ ] **Step 4: Run** `node --test test/security-pass.test.mjs test/error-hunt.test.mjs` — Expected: all PASS.
- [ ] **Step 5: Commit** `git add agent/stages/hunt.md test/security-pass.test.mjs` — message `feat(agent): the hunt launched alone runs the security pass (#712)`.

### Task 3: sensitive requests and who may edit the list

**Files:**
- Modify: `agent/stages/build.md` (step 5 bis), `agent/AGENT.md` (line 23-25 « Pièges connus », role table line 100, kind table line 124), `agent/stages/code-review.md` (line 6, the parenthesis about the security review)
- Test: `test/security-pass.test.mjs`

**Interfaces:**
- Consumes: `## Passe de sécurité` of Task 1 (points 2 to 4).

- [ ] **Step 1: Write the failing test:**

```js
const read = (p) => readFileSync(new URL(`../agent/${p}`, import.meta.url), 'utf8').replace(/\s+/g, ' ');

test('a sensitive request turns each security finding into a rule, and AGENT.md says who edits the list (issue #712)', () => {
  const build = read('stages/build.md');
  const bis = build.slice(build.indexOf('5 bis. **Revue de sécurité**'), build.indexOf(' 6. **Passe design**'));
  for (const s of ['seulement si la spec est **sensible**', "Corrige ce qu'il trouve avec un test qui échoue d'abord",
    '« Pièges connus »', 'dès le premier cas', '« Passe de sécurité » de `.factory/stages/audit.md`',
    'ligne « Sécurité »', 'la règle ajoutée']) assert.ok(bis.includes(s), `missing: ${s}`);
  const agent = read('AGENT.md');
  assert.ok(!agent.includes('Seule une review générale modifie cette liste'));
  const traps = agent.slice(agent.indexOf('Lis aussi la partie « Pièges connus »'), agent.indexOf('3. Lis l\'issue et son fil'));
  for (const s of ['chasse aux erreurs répétées', '`stages/audit.md`', 'revue de sécurité', '`stages/build.md`',
    "N'y ajoute rien d'autre", 'faille de sécurité']) assert.ok(traps.includes(s), `missing: ${s}`);
  assert.ok(agent.includes('`security` (revue de sécurité, passe de sécurité)'));
  assert.ok(read('stages/code-review.md').includes('passe de sécurité'));
});
```

- [ ] **Step 2: Run** `node --test test/security-pass.test.mjs` — Expected: the new test FAILS.
- [ ] **Step 3: Edit:**
  - `build.md` 5 bis: keep the first three lines as they are; after « Corrige ce qu'il trouve avec un test qui échoue d'abord », add: each finding also gets, dès le premier cas, its line in the « Pièges connus », with its protection, as points 2 to 4 of « Passe de sécurité » de `.factory/stages/audit.md` say (`Cas :` this request); the ligne « Sécurité » of the PR summary says per finding what was fixed and « la règle ajoutée », or « Sécurité : revue faite, rien trouvé. » Do not write the sensitive list a third time.
  - `AGENT.md` « Pièges connus » paragraph: the rules are errors made several times here « ou une faille de sécurité déjà trouvée » ; replace the last sentence by: only a chasse aux erreurs répétées with its passe de sécurité (launched alone or in a review générale, `stages/audit.md`) and the revue de sécurité of a sensitive request (`stages/build.md`, étape 5 bis) modify this list. « N'y ajoute rien d'autre de toi-même. »
  - `AGENT.md` role table (`review` row): add « passe de sécurité d'une chasse » after « revue de sécurité » ; kind table: `security` (revue de sécurité, passe de sécurité).
  - `code-review.md` line 6: « à la revue de sécurité ni à la passe de sécurité (tout ce qu'elles trouvent reste corrigé) ».
- [ ] **Step 4: Run** `npm test` — Expected: all PASS, in particular `scope-check`, `proven-review`, `fast-lane`, `usage`, `error-hunt`, `security-pass`.
- [ ] **Step 5: Commit** `git add agent/AGENT.md agent/stages/build.md agent/stages/code-review.md test/security-pass.test.mjs` — message `feat(agent): security findings of a sensitive request become rules; AGENT.md says who edits the list (#712)`.

### Task 4: final check

- [ ] **Step 1:** `npm run typecheck --if-present && npm run lint --if-present && npm test` — Expected: green.
- [ ] **Step 2:** `git status --short` shows nothing under `.factory/stages`, `.factory/AGENT.md` nor `.claude/skills/` (only the run's journal file may appear under `.factory/journal/`).
- [ ] **Step 3:** reread the spec's « Règles » one by one against `## Passe de sécurité` (protection order, outside the 5, too big → separate request said in the summary, no exploitable detail, nothing weakened) and fix any gap in the same file with its phrase added to the test.
