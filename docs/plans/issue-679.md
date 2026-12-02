# Passe design et captures proportionnées (issue #679) Implementation Plan

> **For agentic workers:** executed inline with superpowers:executing-plans, in one go. Steps use checkbox syntax.

**Goal:** no design critique for a « petite retouche », and before/after captures only of the screens the request
touches, in 2 sizes (phone + desktop, or phone + tablet for a tablet-first project).

**Architecture:** the agent classifies the request at first read and declares it with one Bash command,
`node .factory/scripts/design-scope.mjs retouche|critique`. The journal hook (and the transcript fallback) turns that
command into a journal entry `{kind:'design', scope}`; `fabrication.mjs` stops expecting the `impeccable` skill when the
latest declaration of the PR is `retouche`, which relaxes at once the agent-side lock (`journal-check.mjs`, `gate.mjs`)
and the relay-side alert and `skills-fix` catch-up (both read `missingSkills`). `shots.mjs` gains a tablet size
(`--second tablet`), an `--also` line and the new no-change sentence. Everything else is stage instructions.

**Tech Stack:** plain JS modules, `node --test` (`npm test`), Markdown stage files.

**Spec:** issue #679, last `<!-- factory-spec -->` comment (version 1), read with `node .factory/scripts/thread.mjs 679`.
Decision: `docs/adr/0039-…md`. Terms: « Écran touché », « Petite retouche » in `GLOSSARY.md`.

## Global Constraints

- Sources live in `agent/` (`agent/AGENT.md`, `agent/stages/*.md`, `agent/scripts/*.mjs`) and `scripts/relay/`.
  **Never edit `.factory/`** : it is regenerated from `agent/` by `scripts/sync.mjs`, run by the « Factory sync »
  workflow on `main` (bot commit « chore(factory): sync… »). The PR does not regenerate it. `sync.mjs` copies every
  `agent/scripts/*.mjs`, so a new script needs no registration.
- `agent/stages/audit.md` and `agent/stages/ui-polish.md` are **not edited**; their lock expectations do not change.
- Models and effort per role untouched. No panel change, no new setting.
- Always 2 sizes, never 3; the first is always `mobile`. File names stay English (`--desktop`, `--mobile`, `--tablet`):
  set-aside keys and existing pictures depend on them. Only the tablet **label** is French: « tablette ».
  The labels « desktop » / « mobile » shown today are left as they are (out of scope).
- Tablet viewport: `{ width: 768, height: 1024 }`.
- Exact copy (French, vouvoiement where it addresses the owner):
  - « Petite retouche : pas de critique design »
  - « Critique design faite sur l'écran … »
  - « Même élément aussi présent sur : … »
  - « J'ai comparé les écrans touchés par la demande, en clair et en sombre : aucun n'a changé d'apparence. »
- No em dash in any French text. Stage files keep their existing pinned phrases (see the tests named in each task).

## Review Focus

- A `retouche` declared first, then the owner writes « fais quand même la critique design » and the agent declares
  `critique` in a later run: the latest declaration wins and the lock asks for the pass again (Task 1 test).
- UI change with no declaration at all: the pass is still demanded, as today (Task 1 test).
- `audit` and `ui-polish` runs carrying a `retouche` entry still demand `impeccable` (Task 1 test).
- A command that only mentions `design-scope.mjs` (`cat`, `grep`, a heredoc), or that failed, records nothing
  (Task 2 test).
- `--second` with an unknown value is refused, never silently « desktop »; a route whose slug is `tablet` keeps its
  name in the label (Task 3 tests).
- `--also` text with Markdown or HTML characters cannot break the italic line the bot posts (Task 3 test).

---

### Task 1: the lock reads the classification (`fabrication.mjs`, `journal-check.mjs`)

**Files:**
- Modify: `agent/scripts/fabrication.mjs` (`parseJournal`, `expectations`, `missingSkills`)
- Modify: `agent/scripts/journal-check.mjs` (`HOW.impeccable`)
- Test: `test/fabrication.test.mjs`, `test/journal-check.test.mjs`

**Interfaces:**
- Consumes: journal entries `{ t, kind: 'design', scope: 'retouche' | 'critique' }` (written in Task 2).
- Produces: `parseJournal` runs carry `design: { scope, t } | null` (last entry of the run);
  `export function designScope(runs): 'retouche' | 'critique' | null` (the entry with the greatest `t` over all runs);
  `expectations(stage, stages, ui, { small, retouche })`.

- [ ] **Step 1: failing tests** in `test/fabrication.test.mjs` (same `j`, `stages` helpers as the file):

```js
test('a petite retouche needs no design pass; the latest declaration wins (issue #679)', async () => {
  const { designScope, missingSkills } = await import('../scripts/lib/fabrication.mjs');
  const base = [{ t: '1', kind: 'run', stage: 'bugfix' }, { t: '2', kind: 'skill', name: 'systematic-debugging' }, { t: '3', kind: 'skill', name: 'requesting-code-review' }];
  const retouche = parseJournal([j(...base, { t: '4', kind: 'design', scope: 'retouche' })]);
  assert.equal(designScope(retouche), 'retouche');
  assert.deepEqual(missingSkills(retouche, { stages, ui: true }), []);
  assert.ok(!summarize(retouche, { stages, ui: true }).missing.includes('impeccable'));
  // no declaration: demanded as today
  assert.deepEqual(missingSkills(parseJournal([j(...base)]), { stages, ui: true }).map((m) => m.skill), ['impeccable']);
  // the owner contests in a later run
  const later = parseJournal([j(...base, { t: '4', kind: 'design', scope: 'retouche' }), j({ t: '5', kind: 'run', stage: 'visual-fix' }, { t: '6', kind: 'design', scope: 'critique' })]);
  assert.equal(designScope(later), 'critique');
  assert.deepEqual(missingSkills(later, { stages, ui: true }).map((m) => m.skill), ['impeccable']);
  // an unknown scope is ignored
  assert.equal(designScope(parseJournal([j(...base, { t: '4', kind: 'design', scope: 'nimporte' })])), null);
});

test('general review and « Amélioration UI » keep their design pass even with a retouche entry (issue #679)', async () => {
  const { missingSkills } = await import('../scripts/lib/fabrication.mjs');
  for (const stage of ['audit', 'ui-polish']) {
    const runs = parseJournal([j({ t: '1', kind: 'run', stage }, { t: '2', kind: 'design', scope: 'retouche' })]);
    assert.ok(missingSkills(runs, { stages, ui: true }).some((m) => m.skill === 'impeccable'), stage);
  }
});
```

  and in `test/journal-check.test.mjs`:

```js
test('the lock no longer asks for the design pass on a declared petite retouche, and says how to declare it (issue #679)', () => {
  const files = ['app/page.tsx', '.factory/journal/s1.jsonl'];
  const done = [{ t: '1', kind: 'run', stage: 'build' }, ...['test-driven-development', 'requesting-code-review'].map((name, i) => ({ t: `${i + 2}`, kind: 'skill', name }))];
  assert.match(report(files, () => j(...done), stages), /passe design : suis `.factory\/stages\/design-pass.md`[^\n]*design-scope\.mjs retouche/);
  assert.match(report(files, () => j(...done, { t: '9', kind: 'design', scope: 'retouche' }), stages), /rien ne manque/);
});
```

- [ ] **Step 2:** `node --test test/fabrication.test.mjs test/journal-check.test.mjs` → the 3 new tests FAIL.
- [ ] **Step 3: implement.**
  - `parseJournal`: each run starts with `design: null`; `if (e.kind === 'design' && ['retouche', 'critique'].includes(e.scope)) run.design = { scope: e.scope, t: e.t }`.
  - `designScope(runs)` as in Interfaces.
  - `expectations`: the last branch becomes `if (on('designPass') && ui && !retouche)`. The `audit` and `ui-polish`
    early returns stay above it, untouched.
  - `missingSkills`: computes `retouche = designScope(runs) === 'retouche'` itself and passes it to `expectations`
    (its signature does not change, so `summarize` and the relay follow without edit).
  - `HOW.impeccable` in `journal-check.mjs`: append
    `` ; si la demande est une petite retouche (« Petite retouche ou critique design » dans ce fichier), déclare-la à la place : `node .factory/scripts/design-scope.mjs retouche` ``.
- [ ] **Step 4:** same command → PASS; `node --test test/gate.test.mjs test/relay.test.mjs` still PASS.
- [ ] **Step 5:** commit `feat(lock): no design pass demanded for a declared petite retouche (#679)`.

### Task 2: declaring the classification (`design-scope.mjs`, journal hook, transcript fallback)

**Files:**
- Create: `agent/scripts/design-scope.mjs`
- Modify: `agent/scripts/journal.mjs` (`entryFor`), `agent/scripts/transcript.mjs` (`fromTranscript`)
- Test: create `test/design-scope.test.mjs`; modify `test/transcript.test.mjs`, `test/sync.test.mjs`

**Interfaces:**
- Produces: `export function designEntry(cmd): { kind: 'design', scope } | null` in `journal.mjs`;
  CLI `node .factory/scripts/design-scope.mjs retouche|critique`.

- [ ] **Step 1: failing tests** in `test/design-scope.test.mjs`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { designEntry, entryFor } from '../agent/scripts/journal.mjs';

const now = new Date('2026-12-02T10:00:00Z');
const bash = (command, ev = 'PostToolUse', tool_response = { stdout: 'ok' }) => ({ hook_event_name: ev, tool_name: 'Bash', tool_input: { command }, tool_response });

test('the classification command is journaled as a design entry', () => {
  assert.deepEqual(entryFor(bash('node .factory/scripts/design-scope.mjs retouche'), now), { t: now.toISOString(), kind: 'design', scope: 'retouche' });
  assert.deepEqual(designEntry('cd /p && node /p/.factory/scripts/design-scope.mjs critique'), { kind: 'design', scope: 'critique' });
});

test('a mention, a wrong word or a failed call records nothing', () => {
  for (const cmd of ['cat .factory/scripts/design-scope.mjs', 'grep retouche agent/scripts/design-scope.mjs', 'node .factory/scripts/design-scope.mjs refonte',
    "cat > note.md <<'EOF'\nnode .factory/scripts/design-scope.mjs retouche\nEOF"]) assert.equal(designEntry(cmd), null, cmd);
  assert.equal(entryFor(bash('node .factory/scripts/design-scope.mjs retouche', 'PostToolUseFailure'), now), null);
  assert.equal(entryFor(bash('node .factory/scripts/design-scope.mjs retouche', 'PostToolUse', { exitCode: 2 }), now), null);
});

test('the command confirms in French and refuses anything else', () => {
  const run = (...a) => spawnSync(process.execPath, [new URL('../agent/scripts/design-scope.mjs', import.meta.url).pathname, ...a], { encoding: 'utf8' });
  assert.match(run('retouche').stdout, /Petite retouche : pas de critique design/);
  assert.match(run('critique').stdout, /critique design/i);
  assert.equal(run('refonte').status, 2);
  assert.equal(run().status, 2);
});
```

  in `test/transcript.test.mjs` (reuse the file's `prompt` and `use` helpers):

```js
test('the classification command read from the transcript gives the same design entry (issue #679)', () => {
  const out = fromTranscript([prompt, use('d', 'Bash', { command: 'node .factory/scripts/design-scope.mjs retouche' })].map((o) => JSON.stringify(o)));
  assert.deepEqual(out.filter((e) => e.kind === 'design').map((e) => [e.scope, e.id]), [['retouche', 'd']]);
});
```

  in `test/sync.test.mjs`, next to the `shot-frames.mjs` assertion:
  `assert.ok(existsSync(join(dir, '.factory/scripts/design-scope.mjs')), 'the design classification command (#679)');`

- [ ] **Step 2:** `node --test test/design-scope.test.mjs test/transcript.test.mjs test/sync.test.mjs` → FAIL.
- [ ] **Step 3: implement.**
  - `designEntry(cmd)`: strip heredocs the way `isTestCommand` does, then match
    `/(?:^|[\s;&|(])node\s+\S*design-scope\.mjs\s+(retouche|critique)(?=[\s;&|)]|$)/`.
  - `entryFor`: in the Bash branch, only for `ev === 'PostToolUse'` and `!responseFailed(input.tool_response)`, return
    `{ t, ...designEntry(cmd) }` when it matches, before the `isTestCommand` check.
  - `fromTranscript`: a Bash `tool_use` whose command gives a `designEntry` pushes `{ t, ...entry, id: b.id }`.
  - `design-scope.mjs`: no file written (the hook and the transcript do the journaling). `retouche` prints
    « Classement noté : Petite retouche : pas de critique design. » ; `critique` prints « Classement noté : critique
    design à faire (`.factory/stages/design-pass.md`). » ; anything else prints
    `usage: design-scope.mjs retouche|critique` on stderr and exits 2. Header comment in English saying who reads it.
- [ ] **Step 4:** same command → PASS.
- [ ] **Step 5:** commit `feat(journal): the agent declares petite retouche or critique design (#679)`.

### Task 3: `shots.mjs`: tablet size, « Même élément… » line, new sentence

**Files:**
- Modify: `agent/scripts/shots.mjs`
- Modify: `scripts/relay/events.mjs:186-198` (pass `also` from `shots.json` to `markdownTable`)
- Test: `test/shots.test.mjs`, `test/relay.test.mjs` (next to the `shots.json` helper, line ~3343)

**Interfaces:**
- Produces: `TABLET_VIEWPORT = { width: 768, height: 1024 }`;
  `viewportsFor(second = 'desktop')` → `VIEWPORTS` for `'desktop'`, `{ tablet: TABLET_VIEWPORT, mobile: VIEWPORTS.mobile }`
  for `'tablet'`, throws `Deuxième taille inconnue « x » : desktop ou tablet.` otherwise (`VIEWPORTS` itself is unchanged);
  `capture({ …, second })` and CLI `capture --second tablet`;
  `markdownTable({ …, also })`, `shotsMeta({ …, also })`, CLI `publish --also "<écrans>"`;
  `NO_CHANGE_SENTENCE` = the Global Constraints sentence.

- [ ] **Step 1: failing tests** in `test/shots.test.mjs`:

```js
test('the second size is the desktop, or the tablet when asked; never a third, never an unknown one (issue #679)', async () => {
  const { viewportsFor, VIEWPORTS, TABLET_VIEWPORT } = await import('../agent/scripts/shots.mjs');
  assert.deepEqual(viewportsFor(), VIEWPORTS);
  assert.deepEqual(viewportsFor('tablet'), { tablet: { width: 768, height: 1024 }, mobile: VIEWPORTS.mobile });
  assert.deepEqual(TABLET_VIEWPORT, { width: 768, height: 1024 });
  assert.throws(() => viewportsFor('tv'), /Deuxième taille inconnue « tv »/);
  assert.throws(() => viewportsFor(true), /Deuxième taille inconnue/); // « --second » without a value
});

test('a tablet capture is titled « tablette », a route called tablet keeps its name', () => {
  const md = markdownTable({ repo: 'o/r', dir: 'pr-1/t', files: ['tablet--tablet.png', 'tablet--tablet--sombre.png'] });
  assert.match(md, /\| tablet · tablette \|/);
  assert.match(md, /\| tablet · tablette · sombre \|/);
  assert.match(md, /compare\/tablet--tablet\.png\?raw=true/);
});

test('the shared-element line names the other screens, cleaned, with or without a changed screen', () => {
  const md = markdownTable({ repo: 'o/r', dir: 'pr-1/t', files: ['a--mobile.png'], also: 'Réglages, _Profil_ <!-- x' });
  const line = md.split('\n\n').at(-1);
  assert.match(line, /^_Même élément aussi présent sur : Réglages, Profil [^_<]*\._$/);
  assert.match(markdownTable({ repo: 'o/r', dir: 'pr-1/t', files: [], also: 'Réglages' }), /Même élément aussi présent sur : Réglages\./);
  assert.doesNotMatch(markdownTable({ repo: 'o/r', dir: 'pr-1/t', files: ['a--mobile.png'], also: '  ' }), /Même élément/);
  assert.equal(JSON.parse(shotsMeta({ files: ['a--mobile.png'], also: 'Réglages' })).also, 'Réglages');
  assert.ok(!('also' in JSON.parse(shotsMeta({ files: ['a--mobile.png'] }))));
});

test('with no change, the sentence speaks of the screens touched by the request', async () => {
  const { NO_CHANGE_SENTENCE } = await import('../agent/scripts/shots.mjs');
  assert.equal(NO_CHANGE_SENTENCE, "J'ai comparé les écrans touchés par la demande, en clair et en sombre : aucun n'a changé d'apparence.");
});
```

  One real capture test, modelled on the existing « a real small change is still shown » test (same local server
  helper): `await capture({ baseUrl, routes: ['/'], out, toggle: null, second: 'tablet' })` then
  `assert.deepEqual(readdirSync(out).sort(), ['accueil--mobile.png', 'accueil--tablet.png'])`.

  In `test/relay.test.mjs`, in the group that posts captures from `shots.json`: with `meta = { files, unchanged: [], also: 'Réglages' }`
  the posted comment matches `/_Même élément aussi présent sur : Réglages\._/`; with no `also` it does not.

- [ ] **Step 2:** `node --test test/shots.test.mjs test/relay.test.mjs` → new tests FAIL.
- [ ] **Step 3: implement.**
  - `capture` iterates `Object.entries(viewportsFor(second))`; the CLI passes `second: args.second` (absent → desktop).
  - `label(f)`: split on `--`, translate `tablet` → `tablette` for every part **after the first**, join with ` · `.
  - `also`: cleaned with the existing `cleanReason`; when non-empty, a last note
    `_Même élément aussi présent sur : <also>._` after the unchanged and set-aside notes. `publish({ …, also })` passes
    it to `shotsMeta` and `markdownTable`; `shotsMeta` writes the key only when non-empty.
  - `events.mjs`: `also = typeof parsed.also === 'string' ? parsed.also : ''`, passed to `markdownTable`.
  - Update the comment above `sameScreens` (« Every main screen is captured… ») to say only the touched screens are.
- [ ] **Step 4:** same command → PASS, plus `node --test test/shots-stable.test.mjs test/shot-frames.test.mjs`.
- [ ] **Step 5:** commit `feat(shots): tablet size, shared-element line, touched-screens sentence (#679)`.

### Task 4: stage instructions

**Files:**
- Modify: `agent/stages/design-pass.md`, `screenshots.md`, `build.md`, `bugfix.md`, `visual-fix.md`,
  `acceptance-fix.md`, `skills-fix.md`, `readme.md`; `agent/AGENT.md` (« Taille d'une demande », line ~187)
- Not modified: `agent/stages/audit.md`, `agent/stages/ui-polish.md`
- Test: create `test/design-proportion.test.mjs`; modify `test/design-score.test.mjs`, `test/readme-rule.test.mjs`

- [ ] **Step 1: failing test** `test/design-proportion.test.mjs` (`read(f)` = `agent/stages/<f>`, whitespace collapsed to one space):

```js
test('design-pass.md says what a petite retouche is, how to declare it and what the closing message says', () => {
  const md = read('design-pass.md');
  const section = md.split('## Petite retouche ou critique design')[1]?.split(' ## ')[0];
  assert.ok(section, 'missing section');
  for (const term of ["bugs d'affichage", 'un texte, une couleur, un espacement', 'nouvel écran', 'refonte', 'nouveau bloc important',
    'une fenêtre, un panneau, un formulaire', 'ne porte que sur cet écran', 'fais quand même la critique design', "c'est une simple retouche",
    'design-scope.mjs retouche', 'design-scope.mjs critique', 'Petite retouche : pas de critique design', "Critique design faite sur l'écran",
    'ni score', 'ni section « Design »', 'review générale', 'Amélioration UI']) assert.ok(section.includes(term), term);
});

test('build and bugfix classify at first read and state it in their closing message', () => {
  for (const f of ['build.md', 'bugfix.md']) {
    assert.match(read(f), /design-scope\.mjs/, f);
    assert.match(read(f), /Petite retouche ou critique design/, f);
    assert.match(read(f), /message de fin[^.]*classement|classement[^.]*message de fin/i, f);
  }
});

test('captures: only the touched screens, 3 at most for a shared element, 2 sizes', async () => {
  const { NO_CHANGE_SENTENCE } = await import('../agent/scripts/shots.mjs');
  const s = read('screenshots.md');
  assert.doesNotMatch(s, /tous les écrans/);
  assert.match(s, /seulement les écrans touchés par la demande/i);
  assert.match(s, /au plus 3 écrans/);
  assert.match(s, /--also/);
  assert.match(s, /Même élément aussi présent sur : …/);
  assert.match(s, /PRODUCT\.md[^.]*surtout sur tablette[^.]*--second tablet/);
  assert.match(s, /toujours deux tailles, jamais trois/i);
  assert.ok(s.includes(NO_CHANGE_SENTENCE));
  assert.match(s, /seulement les écrans touchés par cette retouche/);
});

test('retouches after the captures or in acceptance retake only what the retouch touched', () => {
  for (const f of ['visual-fix.md', 'acceptance-fix.md']) assert.match(read(f), /seulement les écrans touchés par cette retouche/, f);
});

test('general review and « Amélioration UI » are untouched', () => {
  for (const f of ['audit.md', 'ui-polish.md']) {
    assert.match(read(f), /tous les écrans/, f);
    assert.doesNotMatch(read(f), /design-scope\.mjs|petite retouche/i, f);
  }
});

test('AGENT.md no longer says the design pass and captures are the same for every request', () => {
  const md = readFileSync(new URL('../agent/AGENT.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.doesNotMatch(md, /passe design et captures sont les mêmes pour toutes/);
  assert.match(md, /Petite retouche ou critique design/);
});
```

  `test/design-score.test.mjs`, test « the score line is scoped » : the scope regex becomes
  `/Seulement pour une feature\s+\(`build\.md`\), une amélioration UI \(`ui-polish\.md`\), une review générale \(`audit\.md`\)\s+ou une correction de bug qui a eu sa critique design \(`bugfix\.md`\)/`,
  `bugfix.md` leaves the `doesNotMatch(/Score design/)` list and joins the `s'il y a eu une passe design, la ligne` list.
  `test/readme-rule.test.mjs` line 57: also `assert.match(s, /accueil--tablet\.png/)`.

- [ ] **Step 2:** `node --test test/design-proportion.test.mjs test/design-score.test.mjs test/readme-rule.test.mjs` → FAIL.
- [ ] **Step 3: write the instructions** (French, for the agent; keep every phrase pinned by `test/design-rule.test.mjs`,
  `design-score.test.mjs`, `design-layouts.test.mjs`, `shots-stable.test.mjs`, `no-empty-review.test.mjs`, `release.test.mjs`).
  - **`design-pass.md`**: new section `## Petite retouche ou critique design`, placed just before `## Étapes`:
    the two classes exactly as the spec's « Règles et cas limites » (list in the test above); the agent classifies at
    its first read of the request; the owner's words in the request win (« fais quand même la critique design »,
    « c'est une simple retouche »), at any stage; declare it once with `node .factory/scripts/design-scope.mjs retouche`
    or `… critique` (a later declaration replaces the earlier one; without one the lock asks for the critique);
    petite retouche = the fix follows `DESIGN.md` and « Textes à l'écran », no critique, ni score, ni section « Design »
    in the PR; new important block = critique on that screen only; the closing message carries one line, « Petite
    retouche : pas de critique design » or « Critique design faite sur l'écran … » (screen named as on screen);
    the review générale and « Amélioration UI » are not classified and always critique every screen.
    Intro line: « quand un écran est créé ou modifié » becomes « … et que la demande n'est pas une petite retouche ».
    Step 1: the two sizes are those of the captures (`screenshots.md`: phone + desktop, or phone + tablet).
    Step 7: scope sentence as in the updated test; « Sans passe design (aucun écran touché, ou petite retouche), pas de ligne de score ».
  - **`screenshots.md`**: step 1 rewritten: list **seulement les écrans touchés par la demande** (glossary: created or
    modified by it), with their most telling state; no sweep of the other screens (ADR 0039: a screen damaged by
    ricochet is left to the tests and the general review). **Élément commun** (header, menu, a button or label present
    everywhere): au plus 3 écrans, the most representative; name the others with `--also "<écrans>"` on `publish`, which
    writes « Même élément aussi présent sur : … » under the captures. **Deux tailles** (toujours deux tailles, jamais
    trois): phone, plus desktop by default; si `PRODUCT.md` dit que l'appli sert surtout sur tablette, ajoute
    `--second tablet` aux commandes `capture` (avant comme après); no `PRODUCT.md` or nothing about devices: desktop.
    **Retouche** (captures redone after a remark on the captures or in acceptance): seulement les écrans touchés par
    cette retouche, and say in the comment that the screens already shown did not move. Dark theme paragraph unchanged.
    Step 3 bis: copy only when the home page is among the captured screens (`accueil--desktop.png`, or
    `accueil--tablet.png` on a tablet project); if the README has no capture yet and the home page is not touched,
    take it apart with `capture --routes / --out /tmp/shots/readme` (never published). Step 4 bis: keep, reworded for
    a captured screen whose only difference is self-changing data. Step 5: add `--also`. Step 6: the new sentence.
  - **`build.md`**: new step `0 ter. Classement design` (only if the request changes the interface): classify per
    « Petite retouche ou critique design » of `design-pass.md` and run the `design-scope.mjs` command. Step 3: « les mêmes
    tests et contrôles ; passe design et captures selon ce classement ». Step 6: « si active, si l'interface change et
    si ce n'est pas une petite retouche » ; the « Mises en page » paragraph is unchanged. Step 10: add « et, si
    l'interface change, la ligne de classement dans ton message de fin ».
  - **`bugfix.md`**: step 3: classify the same way (a display bug is a petite retouche: no design pass, declare it);
    design pass only otherwise. Step 4: touched screens only; the closing message carries the classement line and,
    s'il y a eu une passe design, la ligne « Score design : … » (that phrase on one line: `design-score.test.mjs` reads the raw file).
  - **`visual-fix.md`** step 4 and **`acceptance-fix.md`** step 4: « seulement les écrans touchés par cette retouche »
    (pointer to `screenshots.md`). `visual-fix.md` step 3 and `acceptance-fix.md` step 3: if the owner asks for the
    critique after all, declare `critique` and follow `design-pass.md`; `acceptance-fix.md` design pass « si
    l'interface change et que ce n'est pas une petite retouche ».
  - **`skills-fix.md`** step 2: before the catch-up critique, check the classification; a petite retouche the run
    forgot to declare is declared instead of critiqued.
  - **`readme.md`** (capture paragraph): desktop size, or tablet on a tablet project; pointer to step 3 bis.
  - **`AGENT.md`** « Taille d'une demande »: « Relecture finale, tests et contrôles sont les mêmes pour toutes. La passe
    design et les captures ne dépendent pas de la taille mais de ce qui change à l'écran (« Petite retouche ou critique
    design » dans `stages/design-pass.md`). »
- [ ] **Step 4:** `npm test` → all PASS (`vouvoiement`, `issue-language`, `stack-neutral`, `sync` included).
  `git status` shows nothing under `.factory/` except the run's journal.
- [ ] **Step 5:** commit `feat(stages): design pass and captures follow what the request changes (#679)`.
