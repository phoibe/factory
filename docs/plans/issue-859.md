# Issue #859: a release does not replay the tests already green on the deployed commit

> **For agentic workers:** use superpowers:executing-plans or subagent-driven-development. Steps are `- [ ]`.

**Goal:** the project's « Déployer » command skips its own tests only when the factory's full suite is green on the exact commit deployed.
**Architecture:** `releaseToProduction` adds `tested` (or `untested: <code>`) to the deploy job output; `scripts/deploy-version.mjs --shortcut`
checks the 4 conditions in the checked-out project and hands `FACTORY_TESTED_SHA` to the Deploy step; the contract card (new revision) tells
each project's command to honour that variable. Without it (run by hand) the command always replays its tests. No time limit.
**Tech:** Node 22 `node:` modules only, `node --test`, GitHub Actions. **Spec:** issue #859 (decided). **Order:** tasks 1 → 4, test first, commit after each.

## Global constraints
- Never write the name of a followed project anywhere (files, test titles, commits): say « the project cited in the request ».
- Run tests with `npm test` or `node --test <pattern>`, never a bare `node --test`. The deploy job keeps no token in the Deploy step, actions pinned on 40-char shas.
- Exact copy: « Tests déjà verts sur cette version (`abc1234`), non rejoués. » ; reasons « dernière suite verte sur une autre version »,
  « aucune suite verte », « la dernière suite était rouge », « dossier modifié ». Codes: `other-version`, `none`, `red`, `dirty`.

## Review focus (each gets a test in its task)
1. Suite green on an older commit of main, release on the new head: `untested: 'other-version'`, never `tested` (Task 1).
2. `DEPLOY` output from an old run (no `tested`) or `tested` not 40-hex: `deployTarget(...).tested === null`, shortcut refused (Task 2).
3. Checkout dirty after install (`git status --porcelain` non-empty): refused with « dossier modifié », nothing written to GITHUB_OUTPUT (Task 2).
4. `checks: false` (no suite ever runs): `untested: 'none'`, the release still deploys (Task 1).
5. A project already conformed (old card closed) gets exactly one new card; a second heartbeat opens none (Task 4).

### Task 1: delivery output and card line — `scripts/relay/delivery.mjs` (~l. 340, `if (deploy)`)
**Files:** modify `scripts/relay/delivery.mjs`; test `test/relay-delivery.test.mjs` (and `test/relay.test.mjs` if it asserts `outputs.deploy` exactly).
**Produces:** `ctx.outputs.deploy` JSON = `{ version, sha, release, tested: head }` or `{ version, sha, release, untested: 'other-version'|'none'|'red' }`.
- [ ] Failing tests: suite `{state:'pass', sha: head}` → `tested === head` and the comment contains « Tests déjà verts sur cette version (`<7 chars>`), non rejoués. »;
  `{state:'pass', sha: other}` → `untested 'other-version'` + « Votre commande rejoue ses tests : dernière suite verte sur une autre version. »;
  `{state:'fail', sha: head}` → `'red'`; `getState` null or throws → `'none'`.
- [ ] Implement: read `gh.getState('suite').catch(() => null)` once inside `if (deploy)`, after `head` is known; a tiny `testedOrWhy(suite, head)` helper.
- [ ] `node --test test/relay-delivery.test.mjs` green, then `npm test`; commit.

### Task 2: `shortcut` and `--shortcut` — `scripts/deploy-version.mjs`
**Files:** modify `scripts/deploy-version.mjs` (header comment too); create `test/deploy-version.test.mjs`.
**Produces:** `deployTarget(raw)` → `{ version, sha, tested: string|null }` (`tested` kept only if `/^[0-9a-f]{40}$/`);
`shortcut({ tested, sha, head, dirty }) → { skip: boolean, line: string }`, `skip` only when `tested === sha && head === sha && !dirty`.
- [ ] Failing tests: skip with the « Tests déjà verts… (`sha7`), non rejoués. » line; `tested` null → « aucune suite verte »; `tested !== sha` →
  « dernière suite verte sur une autre version »; `head !== sha` → same; `dirty` → « dossier modifié ». Old JSON without `tested` still parses.
- [ ] Implement CLI `--shortcut` (cwd = project): `DEPLOY` env → `deployTarget`; `git rev-parse HEAD`, `git status --porcelain` via `execFileSync`;
  prints `line` (prefixed « Votre commande rejoue ses tests : » when refused); appends `tested=<sha>` to GITHUB_OUTPUT only when `skip`. Git failing = refused, exit 0.
  The `untested` code from Task 1 picks the reason text when `tested` is absent ('red' → « la dernière suite était rouge »).
- [ ] `node --test test/deploy-version.test.mjs` green; commit.

### Task 3: deploy job — `.github/workflows/relay.yml` (~l. 681-724)
- [ ] After « Command from the default branch », add step `id: shortcut`, `working-directory: project`, `env: DEPLOY: <same expr as step what>`,
  `run: node ../.factory-src/scripts/deploy-version.mjs --shortcut` (no token). Deploy step env adds `FACTORY_TESTED_SHA: ${{ steps.shortcut.outputs.tested }}`.
- [ ] `npm test` green (test/workflow-pins, test/job-families, test/relay-job-results, test/branch-suites-contract); commit.

### Task 4: contract card revision — `scripts/relay/contract.mjs`, `scripts/lib/contract.mjs`
- [ ] `AGENT_PART` « Deployment » line: the `deploy` command skips its own tests only when `FACTORY_TESTED_SHA` equals `git rev-parse HEAD` and
  `git status --porcelain` is empty, otherwise runs them, and prints which. `OWNER_PART`: one plain-French line (« Votre commande de déploiement ne rejoue
  plus des tests déjà verts sur la même version. »).
- [ ] `CONTRACT_MARKER = '<!-- factory-contract-2 -->'` (it must not contain the old marker's text) and `STATE = 'contract-2'` in scripts/relay/contract.mjs.
- [ ] Test in `test/relay-contract.test.mjs`: a project with a closed card carrying the old `<!-- factory-contract -->` marker gets one new card; then none.
  Fix what breaks in test/contract.test.mjs, test/relay-contract.test.mjs, e2e/contract.e2e.mjs, test/outsider-notes.test.mjs (add the new marker),
  (the panel's copy is made at build time by SHARED of scripts/stamp-panel.mjs: nothing to copy). `npm test` + `node --test e2e/contract.e2e.mjs` green; commit.

### Docs
- The factory keeps no CHANGELOG (no `docs/CHANGELOG.md`, `CHANGELOG.md`, `changelog.d/`): none to write. No ADR (nothing refused).
- PR summary: section « Ajouts / retraits / effet sur la durée » from `node scripts/engine-size.mjs --base origin/main`; effect: a release
  skips the project's own test run when the suite is already green on that commit (shorter deploy).
