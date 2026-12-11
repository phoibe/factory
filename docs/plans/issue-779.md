# Skip the extra checks pass when the target moved only in files without effect — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Before merging a green PR whose target branch moved since its checks, merge at once when every file changed on the target is « sans effet sur les contrôles » and the new mix has no conflict; otherwise rerun the checks as today, saying why (on the PR and on the board card).

**Architecture:** `mergePr` (scripts/relay/delivery.mjs) already compares the `factory-checked` note's `base` with the target tip. It now reads the comparison `note.base...tip` (new client method `compareAll`, every page) and the target's `factory.config.json` at `note.base`, and asks a pure function `mixVerdict` (new scripts/lib/mix.mjs) whether to merge or rerun with a reason (`why`). The reason is written in the note (`why`) and in the PR comment; the panel reads it from the note to draw the card line; the checks report drops it.

**Tech Stack:** Node ESM, `node --test`, Playwright e2e (e2e/fixture.mjs), panel in plain browser modules.

**Spec:** issue #779 (validated spec), ADR `docs/adr/0060-une-cible-qui-n-a-bouge-que-dans-des-fichiers-sans-effet-ne-relance-pas-les-controles.md`, GLOSSARY.md « Fichiers sans effet sur les contrôles ». Today's behaviour: ADR 0043, plan `docs/plans/issue-706.md`.

## Global Constraints

- Default list (every project, the factory too): `.factory/`, `.claude/skills/`, `.claude/settings.json`, `.claude/settings.local.json` (all that scripts/sync.mjs writes besides the config), plus the glossary and decisions (`GLOSSARY.md`, `GLOSSARY-MAP.md`, `docs/adr/*.md`, today's `isDocFile`). Not the rest of `docs/`, not `CLAUDE.md`, not code.
- `factory.config.json` is NEVER without effect, whatever a project line says.
- Config keys: `noEffectPaths: string[]` (absent when empty) and `checksReadDocs: true` (absent when unchecked). Checked → glossary/decisions leave the list.
- A line covering the whole project (only `.`, `/`, `*` and spaces: `/`, `.`, `*`, `./`, `**`, `/**`…) is refused; blank lines are ignored.
- Settings are read in the target's config **at the tested commit** (`note.base`).
- Unreadable = no comparison, status other than `ahead` (history rewritten), fewer commits read than `total_commits`, or 300 files or more (GitHub's cap) → rerun.
- Reason priority: `unreadable` > `settings` (factory.config.json changed) > `requests` (PR numbers found) > `outside`.
- Comment texts (exact):
  - requests, one: `La n° 12 a été intégrée depuis les derniers contrôles : je les relance sur le nouveau mélange avant d'intégrer celle-ci. Rien à faire de votre côté.`
  - requests, several: `Les n° 12 et 15 ont été intégrées depuis les derniers contrôles : …` (three: `Les n° 12, 15 et 18 ont été intégrées …`), same ending.
  - settings: `Les réglages du projet ont changé depuis les derniers contrôles : je les relance avant d'intégrer celle-ci. Rien à faire de votre côté.`
  - outside: `Une modification faite hors de la factory est arrivée depuis les derniers contrôles : je les relance sur le nouveau mélange avant d'intégrer celle-ci. Rien à faire de votre côté.`
  - unreadable: `Je n'ai pas pu lire en entier ce qui a changé depuis les derniers contrôles : je les relance sur le nouveau mélange avant d'intégrer celle-ci. Rien à faire de votre côté.`
- Card lines (exact): `Contrôles relancés : la n° 12 est passée` / `Contrôles relancés : les n° 12 et 15 sont passées` / `Contrôles relancés : réglages du projet changés` / `Contrôles relancés : modification hors factory` / `Contrôles relancés : changements illisibles`.
- Direct merge: no extra message, only the usual « C'est fusionné ✅ … » (or the « Mise en production » one).
- Panel copy (Règles, inside « Avancé »): legend `Fichiers sans effet sur les contrôles`; hint `Un dossier ou un fichier par ligne. Si seuls ces fichiers ont changé sur la version du projet, une modification déjà verte est intégrée sans relancer ses contrôles. Déjà compris : les fichiers de la factory, le glossaire et les décisions.`; checkbox `Mes tests lisent le glossaire et les décisions`; refusal `« / » couvre tout le projet : indiquez un dossier ou un fichier précis. Rien n'est enregistré tant que cette ligne reste.` (the line quoted as typed).
- Project rules (CLAUDE.md « Pièges connus »): every new GitHub read happens before the first write of the step and lets an outage/rate-limit error through (the command is replayed, retriedLater); lists read on all pages (`page=${page}` loop until an empty page); no module-level memory added to the panel; phone layout checked 320–390 px; never a project name in messages; run tests with `npm test` / `node --test <pattern>`.
- Nothing holds factory syncs or doc PRs today (sync.yml pushes on its own schedule; `mergeDocsPr` merges at once; the only hold, `versionWaiting`, is about the factory's stable version): no change for point 3.

## Review Focus

1. A rerun after a red pass or a conflict must not leave an old « Contrôles relancés » line on the card: `reportStep` drops `why` before its `conflict` return (test in Task 4).
2. GitHub's `mergeable` is `null` while it recomputes after the target moved: only `true` merges directly, anything else reruns (test in Task 4).
3. On « Sur mon accord » the target is `preprod`: « bring main into preprod » merge commits (several parents) are not counted as « hors factory »; the main commits they bring are listed and classified (test in Task 2).
4. A renamed file counts by both names: `docs/x.md` renamed from `.factory/x.md` is not without effect (test in Task 2).
5. The comparison or the config read failing with a GitHub outage stops the step before any write (replayed), and with any other error counts as unreadable (tests in Task 4, chaos passages in Task 5).

Note for the pilot: the factory's own `test/readme-rule.test.mjs` reads `docs/adr/0010-…`, so Task 1 checks « Mes tests lisent le glossaire et les décisions » in the factory's own `factory.config.json`. `test/thread-lock-tools.test.mjs` reads `.claude/settings.json`, which only the sync writes (its code changes arrive as code, which reruns): left in the default list as the spec says.

---

### Task 1: Settings in the project config

**Files:**
- Modify: `scripts/lib/config-core.mjs` (new helpers + `resolveConfig`)
- Modify: `schema/factory.config.schema.json` (two properties)
- Modify: `factory.config.json` (the factory's own: `"checksReadDocs": true`)
- Test: `test/config.test.mjs`

**Interfaces — Produces (all exported from `scripts/lib/config-core.mjs`, shared with the panel):**
- `wholeProjectLine(line: string) -> boolean` — trimmed non-empty and `/^[\s./*]+$/`.
- `noEffectPath(line: string) -> string` — trims, strips leading `./` and `/`, trailing `/**`, `/*`, `/` (repeatedly); `'notes/**'` → `'notes'`.
- `noEffectProblem(lines: string[]) -> string | null` — the refusal text (Global Constraints) for the first whole-project line, else null.
- `parseNoEffectPaths(input, warnings) -> string[]` — array of strings kept trimmed as typed; blank skipped; non-array, non-string or whole-project → warning (`… couvre tout le projet, ignoré`) and dropped; duplicates dropped.
- `noEffectSettings(raw) -> { paths: string[], checksReadDocs: boolean }` — from a raw parsed config (no catalog needed).
- `resolveConfig` sets `config.noEffectPaths` only when non-empty and `config.checksReadDocs = true` only when `input.checksReadDocs === true` (warning when present and not a boolean).

- [ ] **Step 1: Write the failing tests** in `test/config.test.mjs`:
  - `test('a line covering the whole project is refused, a folder or a file is kept', …)`: `wholeProjectLine` true for `'/'`, `'.'`, `'*'`, `'./'`, `'**'`, `'/**'`, `' / '`; false for `''`, `'docs'`, `'.github/'`, `'notes/**'`. `noEffectPath('./notes/**') === 'notes'`, `noEffectPath('/a/b/') === 'a/b'`.
  - `test('the refusal names the line and says nothing is saved', …)`: `noEffectProblem(['notes', '/'])` equals the exact refusal text with `« / »`; `noEffectProblem(['notes'])` is null.
  - `test('no-effect files and the docs box are absent by default and kept when set', …)`: `resolveConfig({}, catalog).config` has neither key; `{ noEffectPaths: ['notes/', '', '/', 'notes/'], checksReadDocs: true }` → `noEffectPaths` `['notes/']`, `checksReadDocs` true, one warning containing `couvre tout le projet`; `checksReadDocs: 'oui'` → absent + warning.
  - `test('noEffectSettings reads the two settings from a raw config', …)`: `noEffectSettings({})` → `{ paths: [], checksReadDocs: false }`.
- [ ] **Step 2:** `node --test test/config.test.mjs` → FAIL (exports missing).
- [ ] **Step 3:** Implement the helpers and the `resolveConfig` lines (after `extraChecks`); add `noEffectPaths` (`array` of `string`, `maxLength` 200) and `checksReadDocs` (`boolean`) with French descriptions to the schema; add `"checksReadDocs": true` to the factory's `factory.config.json`.
- [ ] **Step 4:** `node --test test/config.test.mjs` → PASS.
- [ ] **Step 5:** Commit `feat(config): files without effect on the checks (#779)`.

### Task 2: The verdict and its texts (pure)

**Files:**
- Create: `scripts/lib/mix.mjs`
- Create: `panel/checked.mjs` (the note helpers move here from `scripts/lib/checked.mjs`, like panel/frozen.mjs)
- Modify: `scripts/lib/checked.mjs` → `export { CHECKED_MARKER, readChecked, writeChecked, rerunText, rerunCardText } from '../../panel/checked.mjs';` plus `MIX_MOVED`, which Task 4 removes with its last users
- Modify: `scripts/relay/shared.mjs` → `isDocFile` re-exported from `../lib/mix.mjs` (same regex, now defined there)
- Test: `test/mix.test.mjs`

**Interfaces — Produces:**
- `scripts/lib/mix.mjs`:
  - `FACTORY_FILES = ['.factory/', '.claude/skills/', '.claude/settings.json', '.claude/settings.local.json']`, `CONFIG_FILE = 'factory.config.json'`, `COMPARE_MAX_FILES = 300`.
  - `isDocFile(path) -> boolean` (unchanged regex `^(GLOSSARY(-MAP)?\.md|docs\/adr\/[^/]+\.md)$`).
  - `noEffectFile(path, { paths = [], checksReadDocs = false }) -> boolean` — false for `CONFIG_FILE`; true under a `FACTORY_FILES` entry (prefix for those ending in `/`, equality otherwise); true for `isDocFile` unless `checksReadDocs`; true when `path === p || path.startsWith(p + '/')` for `p = noEffectPath(line)` of a project line (empty `p` ignored).
  - `requestsOf(commits) -> number[]` — sorted unique `N` from a first message line ending in `(#N)`; commits with 2+ parents skipped.
  - `mixReason(compare) -> why` — `why` is one of `{ kind: 'unreadable' }`, `{ kind: 'settings' }`, `{ kind: 'requests', prs: number[] }`, `{ kind: 'outside' }`, with the Global Constraints priority (unreadable test, then `CONFIG_FILE` among the files, then `requestsOf`, else `outside`). Input `compare = { status, total_commits, commits, files } | null`; each file counts by `filename` and `previous_filename`.
  - `mixVerdict(compare, settings) -> { merge: true } | { merge: false, why }` — `merge: true` only when readable and every name of every file passes `noEffectFile`; otherwise `why = mixReason(compare)`.
- `panel/checked.mjs`: `CHECKED_MARKER`, `readChecked`, `writeChecked` (moved as is), `rerunText(why) -> string` (comment, exact texts), `rerunCardText(why) -> string | null` (card line, exact texts; null for an unknown kind). Numbers joined `12`, `12 et 15`, `12, 15 et 18`.

- [ ] **Step 1: Write the failing tests** in `test/mix.test.mjs` (use a helper `cmp(files, { commits, status = 'ahead', total })`):
  - `test('only .factory/ changed: merged directly', …)` → `{ merge: true }` for `['.factory/AGENT.md', '.claude/skills/tdd/SKILL.md', '.claude/settings.json']`.
  - `test('one code file changed: rerun, naming the merged request', …)` → `src/app.js` with commit `'Ajoute X (#12)'` → `{ merge: false, why: { kind: 'requests', prs: [12] } }`.
  - `test('a factory update and code in the same interval: rerun', …)` → `.factory/AGENT.md` + `src/app.js`, commits `'chore(factory): sync skills and agent instructions'` and `'Y (#15)'` → `requests [15]`.
  - `test('unreadable: rerun', …)` → each of `null`, `status: 'diverged'`, `status: 'behind'`, 2 commits read of `total_commits: 3`, 300 `.factory/` files → `unreadable`.
  - `test('a folder added in the project settings: merged directly', …)` → `notes/a.md` with `{ paths: ['./notes/'] }` → merge; without → rerun.
  - `test('the factory settings file always reruns', …)` → `factory.config.json` with `{ paths: ['factory.config.json'] }` → `settings`; also `settings` when mixed with `src/app.js` and `(#12)`.
  - `test('the glossary reruns when the tests read it', …)` → `GLOSSARY.md` merges with defaults, reruns with `checksReadDocs: true`; `docs/guide.md` and `CLAUDE.md` always rerun.
  - `test('a renamed file counts by both names', …)` → `{ filename: 'src/x.js', previous_filename: '.factory/x.js', status: 'renamed' }` → rerun.
  - `test('no request number: a change made outside the factory; merge commits do not count', …)` → commit `'fix typo'` → `outside`; commits `'Merge main into preprod'` (2 parents) + `'Z (#18)'` → `requests [18]`.
  - `test('the reason alone, for a merge refused by a conflict', …)` → `mixReason` of a `.factory/AGENT.md` change with commit `'X (#12)'` → `{ kind: 'requests', prs: [12] }`.
  - `test('the texts said on the request and on the card', …)`: every exact comment and card text from Global Constraints, including `[12, 15]` and `[12, 15, 18]`.
- [ ] **Step 2:** `node --test test/mix.test.mjs` → FAIL.
- [ ] **Step 3:** Implement `scripts/lib/mix.mjs`, `panel/checked.mjs`, the re-exports in `scripts/lib/checked.mjs` and `scripts/relay/shared.mjs`.
- [ ] **Step 4:** `node --test test/mix.test.mjs test/relay-mix.test.mjs test/relay.test.mjs` → PASS (nothing in the relay changed yet).
- [ ] **Step 5:** Commit `feat(relay): tell which target changes leave the checks valid (#779)`.

### Task 3: Read a whole comparison

**Files:**
- Modify: `scripts/lib/github.mjs` (next to `compare`)
- Test: `test/github.test.mjs`

**Interfaces — Produces:** `gh.compareAll(base, head) -> Promise<{ status, total_commits, commits, files } | null>` — loops `request('GET', \`/repos/{repo}/compare/${enc(base)}...${enc(head)}?per_page=100&page=${page}\`)` from page 1 until a page with no commits (or 20 pages at most: what is left unread then shows as fewer commits than `total_commits`, i.e. unreadable); `status`, `total_commits`, `files` from page 1 (GitHub lists files on the first page only); `null` when page 1 is a 404. Errors are thrown as the client throws them.

- [ ] **Step 1: Write the failing test** `test('a comparison is read on all its pages, files from the first one', …)`: a fake fetch answering by URL (`page=1` → 100 commits, `status: 'ahead'`, `total_commits: 150`, 2 files; `page=2` → 50 commits; `page=3` → `[]` commits) → 150 commits, 2 files, `status` `'ahead'`, three GET calls; and a 404 on page 1 → `null`.
- [ ] **Step 2:** `node --test test/github.test.mjs` → FAIL.
- [ ] **Step 3:** Implement `compareAll` (comment on the 300-file cap and the page loop).
- [ ] **Step 4:** `node --test test/github.test.mjs test/github-lists.test.mjs` → PASS.
- [ ] **Step 5:** Commit `feat(github): read a comparison on all its pages (#779)`.

### Task 4: The merge decides, the report forgets the reason

**Files:**
- Modify: `scripts/relay/delivery.mjs` `mergePr` (the `if (!already && config.stages.checks)` block)
- Modify: `scripts/relay/events.mjs` `reportStep` (before `if (conflict)`)
- Test: `test/relay-mix.test.mjs`

Also remove `MIX_MOVED` from `scripts/lib/checked.mjs` and from `test/relay-mix.test.mjs` (its first test's last assertion, `movedSaid`).

**Interfaces — Consumes:** `gh.compareAll` (Task 3), `mixVerdict`, `mixReason`, `CONFIG_FILE` (Task 2), `noEffectSettings`, `parseRawConfig` (Task 1), `readChecked`, `writeChecked`, `rerunText` (Task 2).

Behaviour of the block when `note.sha` matches and `tip && note.base !== tip`:
1. `compare = gh.compareAll ? await gh.compareAll(note.base, tip) : null`; on an error, rethrow when `isGitHubDown(e) || isRateLimited(e)`, else `compare = null`.
2. Only if `compare` is readable and has no `CONFIG_FILE` change: `file = await gh.getContent(CONFIG_FILE, note.base)` (same error rule; an error that is not an outage → verdict `unreadable`); `settings = noEffectSettings(parseRawConfig(text).raw)` (no file → defaults).
3. `verdict = mixVerdict(compare, settings)`; if `verdict.merge && pr.mergeable === true` → log `PR #n: ${base} moved only in files without effect on the checks, merged on its green checks` and fall through to the merge.
4. Else as today, with `why = verdict.merge ? mixReason(compare) : verdict.why` (a direct merge refused only because `mergeable !== true` still names what moved the target). Body `writeChecked(pr.body, { ...note, merging: true, why })`, labels, dispatch, then `gh.comment(prNumber, say(rerunText(why)))`.

`reportStep`: right before `if (conflict)`, when `readChecked(pr.body)?.why` exists, write the note back without `why` (one `updateIssue`, `pr` updated in place). The later success write already builds a note without `why`.

- [ ] **Step 1: Write the failing tests** in `test/relay-mix.test.mjs`. Extend `fakeGh` with `compareAll: async (b, h) => state.compare?.(b, h) ?? null`, `getContent: async (path, ref) => { calls.push(['content', path, ref]); return state.config ? { content: base64(JSON.stringify(state.config)) } : null; }`, and PRs `mergeable: true` by default in `world()`. Replace `movedSaid` by `said(gh, text)`. Cases (`world({ labels: [L.acceptance], note: { sha: 'abc', base: 'm1' }, tips: { main: 'm2' } })` + `handle(okOn10)`):
  - `test('the target changed only in .factory/: merged on the green checks, nothing more said', …)` → `merged`, `checksAsked` `[]`, no comment containing `depuis les derniers contrôles`, one `C'est fusionné ✅`.
  - `test('one code file changed: checks again, naming the request merged', …)` → not merged, `checksAsked` `[{ checksFor: 10 }]`, comment with `La n° 12 a été intégrée depuis les derniers contrôles`, note `{ sha: 'abc', base: 'm1', merging: true, why: { kind: 'requests', prs: [12] } }`.
  - `test('a factory update and code merged in the same interval: checks again', …)`.
  - `test('a comparison that cannot be read in full: checks again', …)` → `state.compare` returns 300 `.factory/` files → `Je n'ai pas pu lire en entier`; and `compareAll` missing → same.
  - `test('a folder of the project settings, read at the tested version: merged', …)` → `state.config = { noEffectPaths: ['notes'] }`, change `notes/a.md` → merged, and `['content', 'factory.config.json', 'm1']` in `calls`.
  - `test('the factory settings changed: checks again', …)` → `Les réglages du projet ont changé`.
  - `test('the glossary changed and the tests read it: checks again', …)` → `state.config = { checksReadDocs: true }`, `GLOSSARY.md` → rerun; `test('… and without the box: merged', …)`.
  - `test('a conflict on the new mix: checks again', …)` → only `.factory/`, `pr: { mergeable: null }` → rerun with `La n° 12` (from the commit).
  - `test('GitHub down while comparing: nothing written, the step is replayed', …)` → `compareAll` throws `markGitHubDown(new Error('502'))` → `handle` rejects, `gh.calls` has no write.
  - `test('the checks report drops the reason, green or red', …)` → note with `why`, `report({ result: 'failure', … })` → `readChecked(body).why` undefined; same with `conflict: true`.
  - Update the existing « another change was merged » and « moved again » tests: give them `state.compare` with `src/app.js` and `(#12)`, and expect the `why` in the note.
- [ ] **Step 2:** `node --test test/relay-mix.test.mjs` → FAIL.
- [ ] **Step 3:** Implement the block in `mergePr`, `mixReason` in `scripts/lib/mix.mjs`, and the `reportStep` clearing.
- [ ] **Step 4:** `node --test test/relay-mix.test.mjs test/mix.test.mjs test/relay.test.mjs test/relay-delivery.test.mjs` → PASS.
- [ ] **Step 5:** Commit `feat(relay): merge directly when the target moved only in files without effect (#779)`.

### Task 5: Simulated GitHub, rehearsal and chaos

**Files:**
- Modify: `test/sim/world.mjs` — a `history` of target commits: `merge` pushes `{ message: \`${i.title} (#${i.number})\`, files: i.files.map((f) => f.path), parents: 1 }` before `tip += 1`; new world API `land(files, message = 'chore(factory): sync skills and agent instructions')` (a direct commit: history + `tip += 1`, then `settle()`); `gh.compareAll(base, head)` from `history` between the two `main<k>` indexes (`status` `'ahead'` or `'behind'`, `total_commits`, `commits: [{ sha, commit: { message }, parents }]`, `files: [{ filename, status: 'modified' }]`, deduplicated); `asPr` adds `mergeable: !i.dirty`.
- Modify: `test/rehearsal.test.mjs` (the #706 test now expects `La n° ${pa} a été intégrée depuis les derniers contrôles`; new test)
- Modify: `test/relay-chaos.test.mjs` (two passages)

- [ ] **Step 1: Write the failing tests:**
  - rehearsal `test('rehearsal: a factory update lands between the checks and the « ok »: merged without a second checks pass', …)`: feature A, `go`, `await w.land(['.factory/AGENT.md'])`, `ok` → merged, no comment matching `/depuis les derniers contrôles/`, `healthy(w)`.
  - chaos passages: `'two features built together: the second is checked again on the new mix'` (A, B, go both, ok A, ok B, with `previews: true`) and `'a factory update lands before the « ok »: merged on the green checks'` (feature, go, `w.land(['.factory/AGENT.md'])` inside a `step`, ok).
- [ ] **Step 2:** `node --test test/rehearsal.test.mjs test/relay-chaos.test.mjs` → the new rehearsal test and the updated #706 assertion FAIL until the sim has `compareAll`.
- [ ] **Step 3:** Implement the sim changes. If a chaos passage then reports a lost step, fix the relay (a read after a write, or an error swallowed), never the test.
- [ ] **Step 4:** `node --test test/rehearsal.test.mjs test/relay-chaos.test.mjs` → PASS.
- [ ] **Step 5:** Commit `test(relay): rehearse and shake the direct merge (#779)`.

### Task 6: The card line

**Files:**
- Modify: `panel/live.mjs` (new `rerunLine`)
- Modify: `panel/screen-board.mjs` `card()` (a `<p class="muted small rerun">` right after `diskLine(c, lane)`)
- Test: `test/panel-rerun-card.test.mjs`

**Interfaces — Produces:** `rerunLine(item, { lane, running }) -> string | null` in `panel/live.mjs`: `rerunCardText(readChecked(item.body).why)` only when `item.pull_request`, `item.column === 'checks'`, `lane === 'working'`, `!running`, and the note has `merging` and `why`; else null. No module state.

- [ ] **Step 1: Write the failing tests:** `test('a checks card sent back by the merge says why', …)` → `Contrôles relancés : la n° 12 est passée` for `why: { kind: 'requests', prs: [12] }` (and the three other kinds); `test('no line once the checks reported, outside the checks, or while an agent works', …)` → null without `why`, with `column: 'fixing'`, with `running: true`, with `lane: 'yours'`, for an issue (no `pull_request`).
- [ ] **Step 2:** `node --test test/panel-rerun-card.test.mjs` → FAIL.
- [ ] **Step 3:** Implement `rerunLine` and its use in `card()`.
- [ ] **Step 4:** `node --test test/panel-rerun-card.test.mjs test/panel-live.test.mjs test/panel-session.test.mjs test/panel-imports.test.mjs` → PASS.
- [ ] **Step 5:** Commit `feat(panel): say on the card why the checks run again (#779)`.

### Task 7: The Règles field, and the browser journeys

**Files:**
- Modify: `panel/screen-rules.mjs` — `noEffectFieldset(c, update)` placed after `extras` in « Avancé »; `saveRules` refuses with `toast(noEffectProblem(...))` before `savingRules`, like the extra checks.
- Modify: `panel/style.css` only if the textarea needs `width: 100%; box-sizing: border-box` and a `.field-error` style (reuse an existing error class if one exists).
- Create: `e2e/no-effect-files.e2e.mjs`

Field: `<label for="no-effect-paths">` (legend text), `<p id="no-effect-hint" class="muted small">` (hint), `<textarea id="no-effect-paths" rows="3" spellcheck="false" autocapitalize="off" class="mono" aria-describedby="no-effect-hint">` with `(c.noEffectPaths || []).join('\n')`; on change: trimmed non-blank lines → `noEffectPaths` (deleted when empty). While `noEffectProblem(lines)` is non-null: `aria-invalid="true"` and `<p id="no-effect-error" role="alert">` with the text (added to `aria-describedby`). Checkbox `#checks-read-docs` → `checksReadDocs: true` or deleted.

- [ ] **Step 1: Write the failing journeys** (French names, `withPanel`, open « Paramètres » then « Avancé » as in e2e/extra-checks.e2e.mjs):
  - `test('le champ des fichiers sans effet est vide et la case des tests du glossaire décochée par défaut', …)` → `#no-effect-paths` value `''`, `#checks-read-docs` not checked.
  - `test('« / » est refusé avec un message et rien n\'est enregistré', …)` → fill `docs/notes\n/`, Tab → `#no-effect-error` has the exact refusal text; « Enregistrer » → no PUT of factory.config.json (`savedRules(writes) === undefined`).
  - `test('un dossier et la case cochée sont enregistrés dans les réglages du projet', …)` → `notes/` + checkbox → saved `noEffectPaths: ['notes/']`, `checksReadDocs: true`.
  - `test('une carte relancée par une autre demande dit « Contrôles relancés : la n° 11 est passée »', …)` → PR 12 with `factory:checks` and `body: writeChecked('Corrige #3', { sha, base: 'm1', merging: true, why: { kind: 'requests', prs: [11] } })` → `.ticket[data-number="12"]` contains the line.
  - `test('le champ et la ligne de carte tiennent de 320 à 390 px', …)` → for `[320, 360, 375, 390]` (same list as `WIDTHS`, not imported: see e2e/dev-disk.e2e.mjs), `document.documentElement.scrollWidth <= innerWidth` on the board with that card and on Paramètres with « Avancé » open and the error shown.
- [ ] **Step 2:** `node --test e2e/no-effect-files.e2e.mjs` → FAIL.
- [ ] **Step 3:** Implement the fieldset and the save refusal.
- [ ] **Step 4:** `node --test e2e/no-effect-files.e2e.mjs e2e/extra-checks.e2e.mjs e2e/advanced-settings.e2e.mjs e2e/phone-widths.e2e.mjs` → PASS.
- [ ] **Step 5:** Commit `feat(panel): choose the files without effect on the checks (#779)`.

### Task 8: Docs and full run

**Files:**
- Modify: `README.md` lines 33-34 → « … Si la cible a bougé depuis, ils repartent sur le nouveau mélange avant l'intégration (ADR 0043), sauf si elle n'a bougé que dans des fichiers sans effet sur les contrôles et que le mélange se fait sans conflit (ADR 0060). »

- [ ] **Step 1:** Edit README.md.
- [ ] **Step 2:** `npm test` → all PASS; `npm run test:e2e` → all PASS.
- [ ] **Step 3:** Commit `docs: direct merge when the target moved only in files without effect (#779)`.
