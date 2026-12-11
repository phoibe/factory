# Issue #801: Simplification 5/5, the factory no longer grows without the owner's "ok"

**Goal:** the engine has a recorded ceiling, the PRs that grow it wait for the owner, whatever the factory imagines by itself
(hunt, security findings, ideas) waits for « Garder », and the board shows the mean duration of a traversal.
**Decisions:** ADR 0066 and GLOSSARY (already merged in #802). STACK unchanged. No CHANGELOG at the root nor in `docs/`:
the factory gets no changelog entry (AGENT.md, « Entrée du CHANGELOG »).
**Order:** tasks 1 → 7, one commit each, tests written first (`npm test -- test/<file>`; never a bare `node --test`).

## Task 1: traversal chrono (pure), `scripts/lib/traversal.mjs`
- `test/traversal.test.mjs` already exists (untracked): make it pass. Exports `traversalMinutes({ events, mergedAt })`,
  `addTraversal(state, entry)` (one entry per issue, last `TRAVERSAL_KEEP = 20`), `meanTraversal`, `traversalLine` → `{ text, tone }`
  (« Traversée moyenne : 42 min · objectif < 30 min », `ok` under 30, `warn` above, `null` without entry).
- Waits taken out: union of intervals of `factory:visual-review` / `factory:acceptance` (issue and PR events merged by the caller);
  a wait still open ends at `mergedAt`. Start: first `labeled factory:building`.
- The panel loads it next to itself: add `scripts/lib/traversal.mjs` to `SHARED` (scripts/stamp-panel.mjs) and to `paths` of
  .github/workflows/pages.yml (test/stamp-panel.test.mjs and test/panel-imports.test.mjs must stay green).

## Task 2: engine size and ceiling
- `scripts/lib/engine-size.mjs` (pure): `measure({ files, read })` → `{ lines: { scripts, agent, panel, workflows }, labels, settings,
  stages, repairs }`; `compare(now, ceiling)` → lines above; `prSection(now, ceiling, base)` → the French section
  « Ajouts / retraits / effet sur la durée ». Text files only; panel excludes `panel/vendor/`, fonts, images.
  - labels = `LABEL_DEFS.length` (scripts/lib/labels.mjs); stages = `agent/stages/*.md`;
  - settings = leaves of schema/factory.config.schema.json + general settings: machine + 2 × `MODEL_ROLES`
    (**scripts/lib/models.mjs**, not panel/models.mjs, which is only the published copy);
  - repairs = new `export const REPAIRS = ['R1 relaunch', 'R2 merge', 'R3 stale lock']` in scripts/lib/stuck.mjs, cited by the
    comment of `repairOf` in scripts/relay/stuck.mjs.
- `scripts/engine-size.mjs` (CLI): file list from `git ls-files` (tracked only, so a local untracked file never counts);
  `--base <ref>` reads `git ls-tree -r --name-only <ref>` + `git show <ref>:<path>`; prints current / ceiling / base.
- `engine-ceiling.json` at the root, written by `node scripts/engine-size.mjs --write` at the end of this PR (see Risk 1).
- `test/engine-ceiling.test.mjs`: fails when any measure is above the ceiling, names it; unit cases for `measure` on fake files.

## Task 3: a growing PR waits for the owner
- scripts/lib/labels.mjs: `ENGINE_GROWS_MARKER = '<!-- factory-engine-grows -->'`.
- scripts/lib/decide.mjs `afterChecks`: new input `grows` → `'acceptance'` on success even for a bug or acceptance off.
- scripts/relay/events.mjs (checks success, ~l.765): `grows` = PR files include `engine-ceiling.json` (one `listFiles` read,
  paginated per CLAUDE.md « Une liste GitHub se lit sur toutes ses pages ») or body has the marker. When `grows`, skip the
  NOTHING_TO_TEST shortcut **and** the « no preview → merge » shortcut (the factory has `checks.preview: false`, so without
  this the PR would still merge alone, Risk 2): label `factory:acceptance` + message « Cette modification agrandit la factory :
  répondez « ok » pour la fusionner ». The owner's « ok » then merges through the existing acceptance path (delivery.mjs).
- Tests: test/decide.test.mjs (afterChecks), a relay case in the events tests (bug PR + marker → acceptance, no merge call;
  `engine-ceiling.json` in files → acceptance). Run test/relay-chaos.test.mjs.
- Agent: agent/stages/build.md step 8 and bugfix.md PR step, two lines: in the factory itself, paste the output of
  `node scripts/engine-size.mjs --base origin/main` and the expected effect on a traversal's duration; the marker when the PR
  adds a setting or a mechanism. Never edit `.factory/` (regenerated).

## Task 4: the hunt and security findings become ideas
- scripts/relay/hunt.mjs `ensureHunt`: `createIssue(HUNT_TITLE, HUNT_BODY, [L.hunt])` (no `kept`), no `startHuntCard`.
  `startStranded`: `bare` requires `L.kept` among the labels (an unsorted idea is never started). Update header comments and
  the `L.hunt` description in LABEL_DEFS (« lancée seule toutes les 50 » → « proposée toutes les 50 demandes livrées »).
- panel/lib.mjs `IDEA_KINDS`: add `'factory:hunt'`; check `columnFor` gives no column to a bare hunt card.
- agent/stages/audit.md « Passe de sécurité » point 2: each finding becomes an issue « Sécurité : … » (label `factory:bug`,
  agent marker, no `kept`), not fixed in the hunt PR; PR section « Sécurité » lists them. agent/stages/hunt.md likewise.
- agent/AGENT.md « Ouvrir une issue » (l.119): last line « Ajoute : … · Retire : … · Durée d'une traversée : … »; an idea that
  adds a mechanism without removing one, or that names one particular project, is not proposed. « Se conformer au contrat »
  (contract.mjs) and « Réparer la suite complète » keep `kept`: untouched.
- Tests to update: test/relay-hunt.test.mjs (l.80 « opens … kept, and starts it » → opens an idea, no launch; a hunt+kept card
  starts at the next tick; a bare hunt idea never starts), test/hunt.test.mjs, test/error-hunt.test.mjs, test/security-pass.test.mjs
  (point 2 wording), test/panel-proposals.test.mjs (a hunt card is an idea).

## Task 5: the relay records each traversal
- scripts/relay/delivery.mjs `mergePr`, after `closeIssue`: `recordTraversal(issue, pr).catch((e) => log(...))` — best effort,
  outside `inPlace`, never retried nor replayed, only when `isDelivery` (feature/bug). Reads `gh.listEvents` of the issue and of
  the PR (already paginated), then `gh.setState('traversal', addTraversal(await gh.getState('traversal'), entry))`.
- No state yet: backfill from the last 20 merged PRs of claude/ branches (`gh.paginate` of closed pulls, stopping at 20
  delivered, `// one page:` comment if a single page is read).
- Tests: a relay case (state written after a merge; a failed `listEvents` leaves the merge and its messages intact);
  test/relay-chaos.test.mjs must stay green (its six traversals now make extra calls: check its call counts).

## Task 6: the panel line
- New `panel/traversal-state.mjs` (reader, like panel/suite.mjs `readState`): reads `refs/factory/state-traversal`
  (404 → hidden), `traversalLine` from `./traversal.mjs`. A `<p id="traversal-line" data-may-cut hidden>` under `#suite-line`
  in panel/index.html, drawn by screen-header.
- Rules: project kept in a variable before the first `await`, checked after (« Pièges connus », after-await,
  test/panel-after-await.test.mjs); any module memory cleared in `onReset` (test/panel-session.test.mjs); token only through
  `api()`; 320–390 px (e2e/phone-widths.e2e.mjs, test/phone-widths.test.mjs). Test: a panel unit test (hidden with no entry,
  stale project ignored).

## Task 7: no project names, then the ceiling
- `test/fixtures/project-keys.json`: 16-hex keys (`repoKey` of panel/machine.mjs) of the owner's repos, from
  `gh api --paginate /users/phoibe/repos`, the factory's own key left out; no name written anywhere.
- `test/no-project-names.test.mjs`: `git ls-files` under scripts, agent, panel, .github, test, e2e, a11y, tools, **outils**,
  defaults, schema + CLAUDE.md; tokens `[A-Za-z0-9._-]+`, hash `phoibe/<token>`, fail with file + line (not the name). Fix hits.
- Branch suites (#794): verify only (`git grep -n "branch-suite"` outside tests/docs; test/branch-suites-*.test.mjs green).
- Last: `node scripts/engine-size.mjs --write`, `npm test`, PR body with the section of `--base origin/main`.

## Risks
1. **Ceiling value.** ADR 0066 says « fixé à sa taille après l'étape 4 », but this PR itself adds code (traversal, engine-size,
   panel line). With the step-4 values `test/engine-ceiling.test.mjs` fails on this very PR. Proposal: ceiling = size at the end
   of this PR, and the ADR sentence amended (« après l'étape 5 »), or the owner accepts it in the PR.
2. **No preview in the factory** (`checks.preview: false`): the acceptance branch of events.mjs merges directly when there is
   no preview, and the NOTHING_TO_TEST marker merges too; `grows` must bypass both or nothing waits.
3. A project name that is also a common code word would make the names test fail on innocent text: the fixture step must
   report such a key (without the name) and leave it out with a count in the test.
4. relay-chaos counts GitHub calls per traversal: the post-merge record must not be on its replayed path.
