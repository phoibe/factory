# Decision register cleanup (#908) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One-off cleanup of `docs/adr/`: no duplicate numbers, and every replaced decision says so in one marker line right under its title.

**Architecture:** Markdown edits only, held by one new test. Nothing still applied is deleted or rewritten; only renames, one merge (0010), reference fixes and marker lines.

**Tech Stack:** Markdown, `node:test` (`npm test`).

**Spec:** issue #908, last `<!-- factory-spec -->` comment (`node .factory/scripts/thread.mjs 908`).

## Global Constraints

- ADRs stay in French. Marker, alone on the line right under the title (line 3, after one blank line):
  `> **Remplacée par NNNN** (#issue) : <ce qui la remplace>` or `> **Remplacée en partie par NNNN** (#issue) : <ce qui ne s'applique plus>`
  (several: `par 0063, 0064 et 0065`). `#issue` = the issue cited in the replacing ADR's « Décidé avec le propriétaire (#NNN) ».
- Never write a followed project's name in new text, commit or PR (CLAUDE.md); old names already in ADRs stay.
- Do not touch `docs/plans/*` (historical) nor code comments citing ADR 0048 for #734 (key runners) or ADR 0055 for #736 (phone link).
- No `<!-- factory-engine-grows -->` (no setting, no mechanism), but the PR summary says it waits for the owner's « ok ».

## Review Focus

- A marker naming a number that, after renumbering, points to the wrong decision (0048/0051/0055 now mean #734/#733/#736): the test checks existence, the reviewer checks meaning.
- `docs/adr/0048` in scripts/runners.mjs:11 must stay 0048 (key runners); `docs/adr/0051` in scripts/lib/runners.mjs:55 must become 0076.
- 0003 loses its `---` front matter: its title becomes line 1.

---

### Task 1: The failing test

**Files:** Create `test/adr-register.test.mjs`

- [ ] **Step 1:** Write four `node:test` tests (read `docs/adr/*.md`, number = `/^(\d{4})-/` of the file name):
  - `no decision number appears twice in docs/adr` — numbers list has no duplicate (message lists them).
  - `a replaced decision says so right under its title` — for each file: line 1 starts with `# `, no file starts with `---`; any line matching `/Remplacée (en partie )?par/` must be line 3 and match `/^> \*\*Remplacée (en partie )?par (\d{4}(, | et )?)+\*\* \(#\d+\) : \S/`; every 4-digit number in the bold part is an existing decision other than itself.
  - `no trailing « Remplacée » paragraph is left` — no line other than line 3 contains `Remplacée`.
  - `every cited decision exists` — in `scripts/**`, `agent/**`, `panel/**`, `test/**` (`.mjs`, `.js`, `.md`) and `docs/*.md`, every `docs/adr/(\d{4})` and `ADR (\d{4})` names an existing number.
- [ ] **Step 2:** `node --test test/adr-register.test.mjs` → FAIL (duplicates 0010/0048/0051/0055; trailing paragraphs in 0026, 0033, 0034, 0038, 0061).

### Task 2: Duplicates and their references

**Files:** `docs/adr/0010-*`, renames below, `docs/adr/0050-*`, `docs/adr/0056-*`, `docs/adr/0064-*`, `docs/serveur-de-dev.md:512`, `scripts/lib/runners.mjs:55`

- [ ] **Step 1:** Fold « même si GitHub le recommande » from `0010-pas-de-licence-ajoutee-par-l-agent.md` into the matching sentence of `0010-pas-de-licence-sans-accord.md` (kept: cited by test/readme-rule.test.mjs:45); `git rm` the other one.
- [ ] **Step 2:** `git mv` the more recent of each pair:
  `0048-un-seul-passage-de-controles-…` (#740) → `0075-…`; `0051-un-serveur-de-dev-presque-plein-…` (#745) → `0076-…`; `0055-le-reveil-regulier-…` (#754) → `0077-…` (same slug).
- [ ] **Step 3:** Fix references: 0050 « décisions 0048 et 0049 » → « 0075 et 0049 »; 0056 « décision 0048 : attendre n'est pas échouer » → 0075; serveur-de-dev.md:512 « ADR 0048 à 0050 » → « ADR 0075, 0049 et 0050 »; 0064 « 0055 (en partie : le réveil régulier… » → 0077; scripts/lib/runners.mjs:55 `docs/adr/0051` → `docs/adr/0076`.
- [ ] **Step 4:** `node --test test/adr-register.test.mjs` → test 1 PASS.

### Task 3: Markers

**Files:** the 25 ADRs below.

- [ ] **Step 1:** Fully replaced: 0003→0012, 0017→0062, 0020→0062, 0027→0062, 0033→0062, 0034→0062, 0038→0062, 0049→0064, 0056→0064, 0060→0063.
- [ ] **Step 2:** Partly replaced: 0012→0062, 0019→0062, 0023→0063, 0026→0037, 0028→0062 et 0035, 0030→0064, 0035→0062, 0043→0063, 0044→0066, 0057→0066, 0061→0063, 0064 et 0065, 0075→0064, 0077→0064.
  Each « ce qui… » is one sentence taken from the replacing ADR. Move (not rewrite) the existing trailing paragraph of 0026, 0033, 0034, 0038, 0061 and 0003's front matter into the marker, then delete them.
- [ ] **Step 3:** `npm test` (whole suite, `set -o pipefail`) → all PASS, incl. test/no-project-names.test.mjs and test/readme-rule.test.mjs.
- [ ] **Step 4:** Commit: `git add -A docs/adr docs/serveur-de-dev.md scripts/lib/runners.mjs test/adr-register.test.mjs` then `git commit` (no project name in the message).

### Task 4: PR

- [ ] **Step 1:** PR body in French: table « Décision | Changement | Pourquoi » (one row per touched ADR), the section from `node scripts/engine-size.mjs --base origin/main` with the effect on duration (« aucun : documents seulement »), and the line « Cette PR attend votre « ok » avant d'être fusionnée. »
