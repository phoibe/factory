# Issue #905: settings copy, monthly check, manual rebuild

> **For agentic workers:** use superpowers:executing-plans (or subagent-driven-development). Checkbox steps, TDD.

**Goal:** each project (and the factory) keeps a weekly copy of its non-secret settings, a monthly job checks the copies, and a manual workflow recreates what is missing.

**Architecture:** one script `scripts/settings-copy.mjs`: pure helpers (exported) + three commands `save | check | rebuild`. `save` runs inside the reusable `sync.yml` with the project's own token; `check` and `rebuild` run in the factory with the owner's key (`keyClient` of scripts/runners.mjs).

**Tech stack:** Node 22, no dependency, `node --test` (`npm test`). **Spec:** issue #905 (validated by the owner).

## Global constraints
- No followed project's name in logs, commits or test titles: logs show `repoKey(String(repo.id))` (scripts/lib/runners.mjs) and HTTP status codes only; names go only into the ntfy message (private channel).
- Never a secret value: secrets are names scanned from workflow files. Never overwrite anything that exists; never touch secrets.
- Lists read on all pages (labels `per_page=100`, variables `per_page=30`, loop until an empty page) or `// one page: <reason>`.
- An error is never an answer: an unreadable copy/label list is a problem "illisible (status)", never "nothing missing".
- Actions pinned on 40-char SHAs (reuse the checkout/setup-node pins of runners.yml). A step that gets a secret installs nothing.
- Text copied from the project into a message goes through `plainField` (scripts/relay/shared.mjs).
- No new permission in `sync.yml` (a reusable workflow cannot get more than the caller's `contents: write, issues: write`).

## Review focus
1. Copy older than 14 days or `copiedAt` unparsable → problem "trop ancienne" (test with `now` injected).
2. Variables listing refused by the project token (403) in `save`: copy written from `FACTORY_VARS` only, the step still green.
3. `rebuild` label POST answers 422 (exists past page 1) → counted as present, never PATCHed.
4. Key cannot write variables/labels on one project (403) → goes to "à faire à la main", the other projects continue.
5. `FACTORY_VARS` empty or invalid JSON → `variables: {}` and `incomplete: ['variables']`, never a crash.

---

### Task 1: pure helpers (test/settings-copy.test.mjs)
**Produces** (all exported from `scripts/settings-copy.mjs`):
- `SETTINGS_BRANCH = 'factory-settings'`, `MAX_AGE_MS = 14 * 24 * 3600_000`, `RECOMPUTED_VARS = ['FACTORY_RUNS_ON','FACTORY_RUNS_ON_KEYS','FACTORY_RUNS_ON_DEPLOY','FACTORY_DEV_DISK']` (reuse `RUNS_ON_VAR`, `KEYS_VAR`, `DEPLOY_VAR`, `DISK_VAR`).
- `secretNames(files: {path,text}[]) -> {name, where}[]`: matches `secrets\.([A-Za-z_][A-Za-z0-9_]*)`, excludes `GITHUB_TOKEN`, dedups, `where` = file basename list; sorted.
- `usedFactoryWorkflows(text) -> string[]`: basenames from `uses: phoibe/factory/.github/workflows/<f>@…`.
- `buildCopy({labels, vars, secrets, environment, general, now}) -> copy` with `version: 1`, `copiedAt`, labels `{name,color,description}`, `variables` minus `RECOMPUTED_VARS`, `general` minus `quota`, `routines: ROUTINE_STEPS` (fixed French lines), `incomplete: string[]` for parts that could not be read.
- `copyProblems(copy, {labels, variables}, now) -> string[]`: `'absente'`, `'illisible'`, `'incomplète (…)'`, `'trop ancienne'`, `'étiquettes absentes de la copie : …'`, `'variables absentes de la copie : …'` (live names not in the copy, minus `RECOMPUTED_VARS`).
- `rebuildPlan(copy, live) -> {labels: [], variables: [], byHand: []}`: only missing items; `byHand` = secrets to re-enter + environment rules + routines.
- `rebuildMessage(results) -> string`: per project "recréé : … / à la main : …", names through `plainField`.
- [ ] Write failing tests: one per helper, incl. review focus 1, 5; `buildCopy` never keeps a value of `secrets`; `FACTORY_RUNS_ON` dropped; `quota` dropped.
- [ ] Run `npm test -- test/settings-copy.test.mjs` → FAIL; implement; → PASS; commit.

### Task 2: `save` + sync.yml
**Consumes:** Task 1; `github()` of scripts/lib/github.mjs (`paginate`, `getContent`, `getBranch`, `createOrphanBranch`, `request`). Store: generalise `branchStore(gh)` of scripts/runners.mjs to `branchStore(gh, branch = STATUS_BRANCH, readme)` rather than copying it.
- `saveCopy({gh, env, readFile, now, log}) -> {ok, incomplete}`: labels (paginate), `JSON.parse(env.FACTORY_VARS || '{}')`, secrets from `.github/workflows/*.yml` + `.factory-src/.github/workflows/<used>`, environment `GET /repos/{repo}/environments/github-pages` (404/403 → `incomplete`), general from `settings.json` of `factory-runners` when present. Writes `settings.json` on `factory-settings` (README on creation). CLI catches everything, logs status codes, exits 0.
- [ ] Failing tests with a fake `gh` (pattern of test/runners-check.test.mjs): first write creates the orphan branch with README; second write PUTs with sha; review focus 2; environment 403 → `incomplete`.
- [ ] Implement; add step after labels-setup in `.github/workflows/sync.yml`: `if: github.event_name == 'schedule'`, `continue-on-error: true`, before `rm -rf .factory-src`, env `GITHUB_TOKEN`, `FACTORY_VARS: ${{ toJSON(vars) }}`.
- [ ] Extend test/job-families.test.mjs or add an assertion that sync.yml permissions are unchanged; `npm test` → PASS; commit.

### Task 3: `check` + update-skills.yml
- `checkCopies({keyApi, ownGh, topic, now, fetchImpl, log}) -> {problems: {key, name, list}[]}`: targets = factory + `keyApi.repos()` having `factory.config.json`; reads copy from `factory-settings`, live labels and `/actions/variables`. Key refused / GitHub down → one alert "copie non vérifiée", never "tout va bien". `sendAlert` (scripts/lib/notify.mjs) once, only if problems. Writes nothing.
- [ ] Failing tests: no problem → no alert; two projects with problems → one alert naming both, logs contain only keys; key 401 → alert, no crash; review focus 1.
- [ ] Implement; job `settings-check` in update-skills.yml (own `permissions: contents: read`, checkout `persist-credentials: false`, env GITHUB_TOKEN, FACTORY_RUNNERS_TOKEN, NTFY_TOPIC). Check test/job-families.test.mjs and test/workflow-pins.test.mjs still pass; commit.

### Task 4: `rebuild` + rebuild.yml
- `rebuildAll({keyApi, ownGh, topic, log}) -> results`: per target, `rebuildPlan`, POST labels (422 → present, review focus 3), POST variables (409 → present), 403 → `byHand` (review focus 4); one `sendAlert(rebuildMessage(results))`.
- [ ] Failing tests for the above, plus "never PATCH/PUT an existing label or variable" (fake records methods).
- [ ] New `.github/workflows/rebuild.yml` « Reconstruction des réglages », `workflow_dispatch` only, `permissions: contents: read`, `ubuntu-24.04`, pinned actions; `npm test` → PASS; commit.

### Task 5: docs, size, PR
- [ ] docs/serveur-de-dev.md: the key needs Variables R/W and Issues R/W (labels) for the rebuild; CHANGELOG per `.factory/AGENT.md`.
- [ ] `node scripts/engine-size.mjs --write`; PR body with the `engine-size --base origin/main` section and `<!-- factory-engine-grows -->`.
- [ ] `npm test` and `npm run test:a11y` (trust rules untouched? run anyway) with `set -o pipefail`.

## Risks
- `toJSON(vars)` in a reusable workflow gives the caller repo's variables: verify on the factory's own Monday run.
- The project token cannot read `/actions/variables` nor some environment rules: hence `FACTORY_VARS` and `incomplete`.
- Copy branch is public on public projects: only names, colors, non-secret variables (variables are already non-secret by GitHub's design); say so in the docs.
