# Une entrée de CHANGELOG par demande, rassemblée à la mise en production (#701) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (medium request: one `code` agent runs the whole plan in one go, no parallel tasks; TDD: failing test first, every task). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** in a project with a versioned CHANGELOG, each request writes its entry in `changelog.d/<issue number>.md` next to the CHANGELOG, and « Mise en production » with a version number gathers those files into the version section and removes them, in the same single commit that cuts « Non publié ».

**Architecture:** the pure rules (which files count, their order, the merge under subheadings) go into `panel/changelog.mjs`, already shared by the panel and the relay. `cutChangelog` (`scripts/relay/delivery.mjs`) reads the CHANGELOG and the folder at one commit of the branch going live, and writes one tree: the new CHANGELOG plus the deletions. The panel only counts the entry files on `preprod` so that its version check agrees with the relay. The agent rule is one bullet of `agent/AGENT.md`.

**Tech Stack:** Node ESM without dependency, `node --test` (`npm test`), Playwright journeys (`npm run test:e2e`).

**Spec:** issue #701, last `<!-- factory-spec -->` comment (`node .factory/scripts/thread.mjs 701`); `docs/adr/0041-une-entree-de-changelog-par-demande-rassemblee-a-la-mise-en-production.md`; `GLOSSARY.md` « CHANGELOG versionné », « Non publié », « Fichier d'entrée du CHANGELOG ».

## Decisions taken here

- **Folder:** `changelog.d` beside the CHANGELOG in use: `docs/changelog.d` for `docs/CHANGELOG.md`, `changelog.d` for `CHANGELOG.md`.
- **Entry file:** a direct child of that folder, GitHub type `file`, whose name ends with `.md`, does not start with `.`, and is not `README.md` (any case). Everything else (README.md, `.gitkeep`, `notes.txt`, sub-folders) is neither read nor removed.
- **Order:** names matching `^\d+\.md$` by number ascending, then the other names in plain string order (`a < b`).
- **Subheading:** a line starting with `### `; two subheadings are the same when equal after `trim()` (trailing spaces, `\r`). Deeper headings and all other lines are entry text, copied verbatim.
- **Merge layout** (only when at least one file is gathered; with none, the text is byte-for-byte today's):
  the « Non publié » body is rebuilt as blocks separated by one blank line, one blank line before the first and after the last.
  1. Lines without subheading: the existing ones (outer blank lines dropped), then each file's lines found before its first subheading, in file order.
  2. One block per subheading: those of « Non publié » first, in their order, each kept verbatim (heading line to its last written line), then the file chunks for that heading appended, one after the other, in file order; then the new subheadings in order of first appearance walking the files: heading line, blank line, chunks.
  A chunk is a file's lines under one subheading with outer blank lines dropped; chunks are joined by a single `\n`. A heading written twice in « Non publié » receives the file entries under its first occurrence. A subheading with an empty chunk adds nothing.
- **A file with a line matching `^## \[`** would be read as a version section and break the cut: it is not gathered and not removed; the relay logs `release: <path> left out (it holds a « ## [ » heading)`.
- **What counts as « something to publish »:** a written line in « Non publié » (today's rule) or one gathered file with a written line (same rule: blank lines and HTML comments do not count). A blank entry file is gathered (adds nothing) and removed when the release happens.
- **Panel:** counts entry files by name on `preprod` (one request, no file read). A project whose only file is blank passes the panel and is refused by the relay with « rien à publier »: accepted.
- **One commit, one snapshot:** `cutChangelog` resolves the branch sha first and reads the CHANGELOG and the folder at that sha; the commit's parent is that sha and `updateRef` is not forced, so a change merged meanwhile is never half-taken. A file that cannot be read is skipped: it stays for the next version.
- **Relaunch:** when the latest version is already the one asked, nothing is cut and no file is read or removed (files present then arrived after the cut: next version).
- **Agent rule:** static text in « Code et Git » of `agent/AGENT.md`, keyed on the start branch (`{{base}}` is `preprod` exactly on « sur mon accord »). No change to `scripts/sync.mjs`.

## Global Constraints

- Edit `agent/` for instructions. Never `.factory/` nor `.claude/skills/` (the sync commit regenerates them after merge).
- No UI change: no new element, text or style in `panel/index.html`; the refusal sentence stays `la section « Non publié » du CHANGELOG est vide : rien à publier.`
- Out of scope: Pulsar Wheel / Novae rules, guessing the version, release without a version number (touches nothing), projects without a « Non publié »/Unreleased section.
- Entry text is never modified. GitHub release notes stay `sectionOf(...)`: no change to `tagRelease`.
- Existing tests of `test/changelog.test.mjs` and the four version tests at the top of `test/relay.test.mjs` keep their assertions; only the `versionGh` helper may change.
- Code, comments and commits in English; texts for the owner and the agent in French (« vous » to the owner, « tu » to the agent). Owner-facing words: « fichier d'entrée du CHANGELOG », never « fragment ».

## Review Focus

1. A subheading with trailing spaces or `\r\n` line ends in a file joins the same subheading, not a second one (Task 1).
2. A blank or comment-only entry file alone is not « something to publish » (Task 1, Task 2).
3. `README.md`, `.gitkeep`, `notes.txt` and a sub-folder in `changelog.d` are never read nor removed (Task 1, Task 2).
4. A file holding a `## [1.2.3]` line is left out and left in place (Task 2).
5. The same version asked again after a cut: a file merged since is untouched (Task 2).

---

### Task 1: pure rules in `panel/changelog.mjs`

**Files:**
- Modify: `panel/changelog.mjs`
- Test: `test/changelog.test.mjs`

**Interfaces (Produces):**
- `entriesDir(changelogPath: string): string` — `'docs/CHANGELOG.md'` → `'docs/changelog.d'`, `'CHANGELOG.md'` → `'changelog.d'`.
- `isEntryFile(name: string): boolean`
- `sortEntryFiles(names: string[]): string[]` (new array)
- `hasEntry(text: string): boolean` — the written-line rule of `readChangelog` (extract it into one private helper used by both).
- `gatherEntries(text: string, files: Array<{ name: string, text: string }>): string` — files in any order (sorted inside); returns `text` itself when `files` is empty or there is no unreleased section.
- `versionProblem(text, version, files = 0)` — `files`: number of entry files that count; « rien à publier » only when `!log.entries && !files`.
- `cutVersion(text, version, date, files = [])` — `gatherEntries` then today's cut; still returns `text` unchanged when `log.last === version`.

- [ ] **Step 1: failing tests** (append to `test/changelog.test.mjs`, extend its import)

```js
const BASE = ['# Changelog', '', '## [Non publié]', '', '- Ligne déjà là', '', '## [1.3.0] - 2026-11-01', '', '- Avant', ''].join('\n');
const EMPTY = BASE.replace('- Ligne déjà là\n\n', '');
const f = (name, text) => ({ name, text });

test('the entry files folder sits beside the changelog', () => {
  assert.equal(entriesDir('docs/CHANGELOG.md'), 'docs/changelog.d');
  assert.equal(entriesDir('CHANGELOG.md'), 'changelog.d');
});
test('an entry file is a visible .md file other than the README', () => {
  assert.deepEqual(['12.md', 'note.md', 'README.md', 'readme.md', '.gitkeep', '.x.md', 'notes.txt', '12.md.bak'].filter(isEntryFile), ['12.md', 'note.md']);
});
test('entry files go by request number, then the unnumbered ones in alphabetical order', () => {
  assert.deepEqual(sortEntryFiles(['zeta.md', '20.md', '9.md', 'alpha.md', '100.md']), ['9.md', '20.md', '100.md', 'alpha.md', 'zeta.md']);
});
test('criterion 1: three files and a line already there give one « Ajouté » (12 then 20) and one « Corrigé » (15) under the version', () => {
  const out = cutVersion(BASE, '1.4.0', '2026-12-08', [f('20.md', '### Ajouté\n\n- Vingt\n'), f('15.md', '### Corrigé\n\n- Quinze\n'), f('12.md', '### Ajouté\n\n- Douze\n')]);
  assert.equal(out, ['# Changelog', '', '## [Non publié]', '', '## [1.4.0] - 2026-12-08', '', '- Ligne déjà là', '', '### Ajouté', '', '- Douze', '- Vingt', '', '### Corrigé', '', '- Quinze', '', '## [1.3.0] - 2026-11-01', '', '- Avant', ''].join('\n'));
  assert.equal(readChangelog(out).entries, 0);
  assert.equal(sectionOf(out, '1.4.0'), '- Ligne déjà là\n\n### Ajouté\n\n- Douze\n- Vingt\n\n### Corrigé\n\n- Quinze');
});
test('headings of « Non publié » keep their order and their entries first; new headings follow; lines without heading come before', () => {
  const text = BASE.replace('- Ligne déjà là', '### Fixed\n- old fix\n\n### Added\n\n- old add');
  const out = gatherEntries(text, [f('7.md', 'Free line\n\n### Changed\n\n- c7\n\n### Added\n\n- a7\n  second line\n'), f('3.md', '### Fixed  \r\n\r\n- f3\r\n')]);
  assert.match(out, /## \[Non publié\]\n\nFree line\n\n### Fixed\n- old fix\n- f3\r?\n\n### Added\n\n- old add\n- a7\n  second line\n\n### Changed\n\n- c7\n\n## \[1\.3\.0\]/);
  assert.equal(out.match(/### Fixed/g).length, 1);
});
test('without any file the changelog is cut exactly as before', () => {
  assert.equal(gatherEntries(BASE, []), BASE);
  assert.equal(cutVersion(BASE, '1.4.0', '2026-12-08', []), cutVersion(BASE, '1.4.0', '2026-12-08'));
});
test('a version is accepted with an empty « Non publié » and one file, refused with neither', () => {
  assert.equal(versionProblem(EMPTY, '1.4.0', 1), null);
  assert.match(versionProblem(EMPTY, '1.4.0', 0), /rien à publier/);
  assert.match(versionProblem(EMPTY, '1.4.0'), /rien à publier/);
  assert.match(versionProblem(EMPTY, '1.2.0', 1), /pas supérieur à la dernière version \(1\.3\.0\)/);
});
test('a blank or comment-only file holds no entry', () => {
  assert.equal(hasEntry('\n<!-- à remplir -->\n\n'), false);
  assert.equal(hasEntry('### Ajouté\n\n- x\n'), true);
  assert.equal(readChangelog(gatherEntries(EMPTY, [f('4.md', '\n\n')])).entries, 0);
});
test('a version already cut is left alone, whatever files are given', () => {
  const cut = cutVersion(BASE, '1.4.0', '2026-12-08');
  assert.equal(cutVersion(cut, '1.4.0', '2026-12-09', [f('30.md', '- plus tard\n')]), cut);
});
```

- [ ] **Step 2:** `node --test test/changelog.test.mjs` → the new tests FAIL (`entriesDir` is not exported).
- [ ] **Step 3:** implement the Interfaces above in `panel/changelog.mjs`, following « Merge layout » of the Decisions. Keep the file browser-safe (no Node import).
- [ ] **Step 4:** `node --test test/changelog.test.mjs` → all PASS (old tests untouched).
- [ ] **Step 5:** commit `feat: gather changelog entry files into the version section (pure rules)`.

### Task 2: the relay gathers and removes the files in the cut commit

**Files:**
- Modify: `scripts/relay/delivery.mjs` (`findChangelog`, `cutChangelog`, new `readEntryFiles`, import line 10)
- Test: `test/relay.test.mjs` (helper `versionGh`, lines 16-34, and new tests after line 76)

**Interfaces:**
- Consumes (Task 1): `entriesDir`, `isEntryFile`, `sortEntryFiles`, `hasEntry`, `versionProblem(text, version, files)`, `cutVersion(text, version, date, files)`.
- Produces: `readEntryFiles(changelogPath, ref): Promise<Array<{ name, path, text }>>` — `gh.getContent(entriesDir(changelogPath), ref)` (not an array or an error → `[]`); keeps `type === 'file'` and `isEntryFile(name)`; in `sortEntryFiles` order; reads each with `gh.getContent(path, ref)` (error or no content → skipped); drops and logs those matching `/^## \[/m` (sentence in Decisions).
- `cutChangelog(version, ref)`, same return contract. New order inside: `branch` as today → `parent = (await gh.getBranch(branch))?.object?.sha` → `cl = await findChangelog(parent)` → when `readChangelog(cl.text).last === version` skip the file read (`files = []`), else `files = await readEntryFiles(cl.path, parent)` → `versionProblem(cl.text, version, files.filter((f) => hasEntry(f.text)).length)` → tag check → `cutVersion(cl.text, version, date, files)` → unchanged text: return `null` → one `createTree` on the parent's tree: first `{ path: cl.path, mode: '100644', type: 'blob', content: text }`, then for each gathered file `{ path: f.path, mode: '100644', type: 'blob', sha: null }` → commit `chore(release): v${version}` → `updateRef(branch, commit.sha)`.

- [ ] **Step 1: adapt the helper, then failing tests**

`versionGh` gains `entries = {}` (name → text, or `null` for a sub-folder) and serves reads by branch name or by that branch's sha:

```js
const dir = 'docs/changelog.d';
gh.getContent = async (path, ref) => {
  gh.calls.push(['getContent', path, ref]);
  const on = files[ref] !== undefined ? ref : Object.keys(gh.branches).find((b) => gh.branches[b] === ref);
  if (on !== 'preprod' && on !== 'main') return null;
  if (path === 'docs/CHANGELOG.md') return files[on] ? { content: Buffer.from(files[on]).toString('base64') } : null;
  if (on !== 'preprod') return null;
  if (path === dir) return Object.keys(entries).length ? Object.entries(entries).map(([name, t]) => ({ name, path: `${dir}/${name}`, type: t === null ? 'dir' : 'file' })) : null;
  const name = path.startsWith(`${dir}/`) ? path.slice(dir.length + 1) : null;
  return typeof entries[name] === 'string' ? { content: Buffer.from(entries[name]).toString('base64') } : null;
};
```

(`files.main` is set by the `mergeBranches` mock as today; keep `files.cut = …[2][0].content`: the CHANGELOG stays first in the tree.)

New tests, with `const EMPTY_LOG = CHANGELOG.replace('- Ajout du mode sombre\n\n', '')`, `const removed = (gh) => gh.calls.find((c) => c[0] === 'createTree')[2].slice(1)` and `const gone = (name) => ({ path: \`docs/changelog.d/${name}\`, mode: '100644', type: 'blob', sha: null })`:

1. `'« Mise en production » with a version gathers the entry files under the version and removes them in the same commit'` (criteria 1, 2) — `entries: { '20.md': '### Ajouté\n\n- Vingt\n', '15.md': '### Corrigé\n\n- Quinze\n', '12.md': '### Ajouté\n\n- Douze\n' }`:
   - `files.cut` matches `/## \[Non publié\]\n\n## \[0\.18\.0\] - \d{4}-\d\d-\d\d\n\n- Ajout du mode sombre\n\n### Ajouté\n\n- Douze\n- Vingt\n\n### Corrigé\n\n- Quinze\n\n## \[0\.17\.0\]/`;
   - `assert.deepEqual(removed(gh), [gone('12.md'), gone('15.md'), gone('20.md')])`;
   - exactly one `createTree` and one `createGitCommit` call; `createTree[1] === 'tree-p1'`;
   - release notes: `['release', 'v0.18.0', '- Ajout du mode sombre\n\n### Ajouté\n\n- Douze\n- Vingt\n\n### Corrigé\n\n- Quinze']`.
2. `'an empty « Non publié » with one entry file is released'` (criterion 3) — `changelog: EMPTY_LOG, entries: { '12.md': '- Douze\n' }`: `mergeBranches` called, `files.cut` matches `/## \[0\.18\.0\] - [\d-]+\n\n- Douze\n\n## \[0\.17\.0\]/`, `removed` is `[gone('12.md')]`.
3. `'an empty « Non publié » and no entry file: refused, nothing to publish'` (criterion 4) — `changelog: EMPTY_LOG`, and again with `entries: { '4.md': '\n<!-- vide -->\n' }`: comment on #50 matches `/rien à publier/`, no `createTree`, `mergeBranches`, `tag`, `remove`.
4. `'a refused version number leaves the entry files where they are'` (criterion 5) — `body: 'Version : 0.16.0'` and `tags: ['v0.18.0']`, both with one file: no `createTree`, no `updateRef`.
5. `'without a version line, the entry files are not even read'` (criterion 6) — `body: 'Demandé depuis le tableau de bord.'` with one file: `mergeBranches` called; no `createTree`; no `getContent` call whose path starts with `docs/changelog.d`.
6. `'no entry file: the cut commit holds the CHANGELOG alone'` (criterion 7) — default `versionGh()`: `createTree[2].length === 1`.
7. `'the folder’s README, hidden files, other files and sub-folders are neither gathered nor removed; unnumbered entries follow the numbered ones'` — `entries: { 'README.md': '# Mode d’emploi', '.gitkeep': '', 'notes.txt': 'x', 'vieux': null, 'zeta.md': '- Z\n', 'alpha.md': '- A\n', '9.md': '- Neuf\n' }`: `removed` is `[gone('9.md'), gone('alpha.md'), gone('zeta.md')]`; `files.cut` matches `/- Ajout du mode sombre\n- Neuf\n- A\n- Z\n/`; no `getContent` call for `docs/changelog.d/README.md`.
8. `'a file holding a « ## [ » heading is left out and left in place'` — `entries: { '5.md': '## [9.9.9]\n\n- piège\n', '6.md': '- Six\n' }`: `removed` is `[gone('6.md')]`, `files.cut` does not match `/piège/`.
9. `'the same version asked again after a cut: a file merged since stays for the next version'` — changelog already cut (as the existing test at line 64) with `entries: { '30.md': '- Trente\n' }`: no `createTree`; `mergeBranches` called.
10. `'the CHANGELOG and the files are read at the commit the cut is built on'` — every `getContent` call made before `updateRef` whose path is `docs/CHANGELOG.md` or starts with `docs/changelog.d` has `ref === 'p1'` (with one entry file, so that the folder and the file are read).

- [ ] **Step 2:** `node --test test/relay.test.mjs` → the ten new tests FAIL, the four existing version tests still PASS.
- [ ] **Step 3:** implement `readEntryFiles` and the new `cutChangelog` order; export `readEntryFiles` in the part's return object (line 777). Update the comment above `cutChangelog`.
- [ ] **Step 4:** `npm test` → all PASS.
- [ ] **Step 5:** commit `feat: the release gathers and removes the changelog entry files in the cut commit`.

### Task 3: the release window counts the entry files

**Files:**
- Modify: `panel/screen-header.mjs` (`versionedChangelog` ~l.241, confirm handler ~l.292, comment l.221), `e2e/fixture.mjs` (~l.255)
- Test: `e2e/release.e2e.mjs` (after the test at l.220)

**Interfaces:**
- Consumes (Task 1): `entriesDir`, `isEntryFile`, `versionProblem(text, version, files)`.
- `versionedChangelog(repo)` returns `{ text, last, files }`: `files` = number of items of `cachedGet('/repos/${repo}/contents/${entriesDir(path)}?ref=preprod')` (failure or not an array → 0) with `type === 'file'` and `isEntryFile(name)`. The confirm handler calls `versionProblem(log.text, version, log.files)`.
- Fixture: in `withPanel`, a `files` value that is an array of names is a folder: answered as `[{ name, path: '<folder>/<name>', type: 'file', sha: 's' }]`.

- [ ] **Step 1: failing journeys**

```js
const emptyLog = { 'docs/CHANGELOG.md': '# Changelog\n\n## [Non publié]\n\n## [0.17.0] - 2026-11-01\n\n- Avant\n' };
test('« Non publié » vide et un fichier d\'entrée : la fenêtre accepte le numéro et la demande part', …)   // criterion 3
//   files: { ...emptyLog, 'docs/changelog.d': ['12.md', 'README.md'] } → fill '0.18.0', Confirmer →
//   one POST /issues whose body matches /^Version : 0\.18\.0$/m
test('« Non publié » vide et aucun fichier d\'entrée : la fenêtre refuse, rien à publier', …)              // criterion 4
//   files: { ...emptyLog, 'docs/changelog.d': ['README.md'] } then files: emptyLog → fill '0.18.0', Confirmer →
//   alert with text 'rien à publier', writes.length === 0
test('un numéro inférieur à la dernière version est refusé même avec des fichiers d\'entrée', …)          // criterion 5, panel side
//   files: { ...changelog, 'docs/changelog.d': ['12.md'] } → '0.16.0' → alert 'pas supérieur à la dernière version (0.17.0)', writes.length === 0
```

Write them on the model of the journeys at `e2e/release.e2e.mjs:187-232` (same locators).

- [ ] **Step 2:** `CHROMIUM_PATH=/opt/pw-browsers/chromium timeout 300 node --test e2e/release.e2e.mjs` → the first new journey FAILS (alert « rien à publier »); the two others may already pass (they pin the refusals).
- [ ] **Step 3:** fixture folder answer, then the panel change. No change to `panel/index.html`.
- [ ] **Step 4:** same command → all PASS; `npm test` → PASS (`test/panel-imports.test.mjs` included).
- [ ] **Step 5:** commit `feat: the release window counts the changelog entry files`.

### Task 4: the agent rule

**Files:**
- Modify: `agent/AGENT.md` (section « Code et Git », new bullet after the « Toujours à jour avec `{{base}}` » one), `agent/stages/build.md` (one sentence at the end of step « 6 quater »), `agent/stages/bugfix.md` (one sentence in step 2, the `code` sub-agent's brief)
- Test: create `test/changelog-entry-rule.test.mjs`

- [ ] **Step 1: failing test**

```js
// Issue #701: on a project released on approval with a versioned CHANGELOG, a request writes its own entry file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { render } from '../scripts/sync.mjs';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const rule = () => read('agent/AGENT.md').split('\n- ').find((b) => b.startsWith('**Entrée du CHANGELOG**')) || '';

test('the agent writes the request\'s entry in its own file and leaves the CHANGELOG alone (criterion 8)', () => {
  const r = rule().replace(/\s+/g, ' ');
  assert.match(r, /`changelog\.d\/<numéro de l'issue>\.md`/);
  assert.match(r, /à côté du CHANGELOG/);
  assert.match(r, /ne touche pas au CHANGELOG/);
  assert.match(r, /complète ce même fichier/);
  assert.match(r, /recrée-le/);
});
test('the rule only applies on approval with a « Non publié » / Unreleased section, and project rules come first', () => {
  const r = rule().replace(/\s+/g, ' ');
  assert.match(r, /`## \[Non publié\]` ou `## \[Unreleased\]`/);
  assert.match(render(r, { base: 'preprod' }), /sur mon accord[^.]*`preprod`/);
  assert.match(r, /Dans tout autre projet[^.]*comme aujourd'hui/);
  assert.match(r, /règles du projet.{0,40}passent toujours avant/);
});
test('the build and bugfix stages point to the rule', () => {
  for (const f of ['agent/stages/build.md', 'agent/stages/bugfix.md']) assert.match(read(f), /« Entrée du CHANGELOG »/, f);
});
```

- [ ] **Step 2:** `node --test test/changelog-entry-rule.test.mjs` → FAIL.
- [ ] **Step 3: write the texts.** AGENT.md bullet (exact copy, wrap at the file's line width):

> - **Entrée du CHANGELOG** : si le projet est en mise en production « sur mon accord » (sa branche de départ est alors `preprod` ; ici : `{{base}}`) et que son CHANGELOG (`docs/CHANGELOG.md`, sinon `CHANGELOG.md`) a une section `## [Non publié]` ou `## [Unreleased]`, ne touche pas au CHANGELOG : écris l'entrée de la demande dans son fichier d'entrée, `changelog.d/<numéro de l'issue>.md`, dans le dossier `changelog.d` à côté du CHANGELOG (crée le dossier s'il manque). Même forme que dans le CHANGELOG du projet : le sous-titre (`### Ajouté`, `### Corrigé`…) puis les lignes. Une autre PR de la même demande complète ce même fichier ; s'il a déjà été rassemblé dans une version, recrée-le. La factory rassemble ces fichiers dans la section de la version à la « Mise en production », puis les retire. Dans tout autre projet, écris dans le CHANGELOG comme aujourd'hui, si le projet le demande. Les règles du projet (son `CLAUDE.md`) passent toujours avant celle-ci.

  build.md and bugfix.md, one sentence each: `Si la PR ajoute une ligne au CHANGELOG du projet, applique la règle « Entrée du CHANGELOG » de \`.factory/AGENT.md\` (« Code et Git »).` In build.md keep the constraints of the existing text tests (no `6. ` inside step 5; steps keep their numbers).
- [ ] **Step 4:** `npm test` → all PASS (`test/sync.test.mjs`, `test/vouvoiement.test.mjs`, `test/proven-review.test.mjs`, `test/economy-instructions.test.mjs` unmodified).
- [ ] **Step 5:** commit `feat: agents write the changelog entry in the request's own file`. Do not regenerate `.factory/`.

### Task 5: final check

- [ ] `npm run typecheck && npm run lint && npm test && npm run build` → green.
- [ ] `CHROMIUM_PATH=/opt/pw-browsers/chromium timeout 300 npm run test:e2e` → green.
- [ ] `git status`: nothing under `.factory/` (journal aside) nor `.claude/skills/` changed.

## Acceptance criteria → tests

| # | Criterion | Test |
|---|---|---|
| 1 | three files + one line → one « Ajouté » (12, 20), one « Corrigé » (15), files gone, « Non publié » empty | Task 1 « criterion 1 »; Task 2 test 1 |
| 2 | release notes hold the same entries | Task 2 test 1 (`release` call); Task 1 `sectionOf` assertion |
| 3 | empty « Non publié » + one file: accepted and released | Task 1 `versionProblem`; Task 2 test 2; Task 3 journey 1 |
| 4 | empty + no file: refused | Task 1 `versionProblem`; Task 2 test 3; Task 3 journey 2 |
| 5 | refused number: files still there | Task 2 test 4; Task 3 journey 3 |
| 6 | no version: CHANGELOG and files intact | Task 2 test 5 (+ existing test l.71) |
| 7 | no file: as before | Task 1 « without any file »; Task 2 test 6; existing tests unmodified |
| 8 | agent instructions | Task 4 |
