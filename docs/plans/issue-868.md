# Issue #868: the « Déployer » command of a private project runs under its own deploy account

> **For agentic workers:** use superpowers:executing-plans or subagent-driven-development. Steps are `- [ ]`.

**Goal:** on the dev server, the `deploy` job of `relay.yml` runs only on the project's own deploy runner (one account per
project, created by `scripts/dev-server.sh`), waits for it when it is off or not installed, and never falls back elsewhere.
**Architecture:** a third runner family. The 15-minute check (`scripts/runners.mjs`) sets a new project variable
`FACTORY_RUNS_ON_DEPLOY` = `["factory-mise-en-ligne"]` from the project's *setting* only (private + wants the dev server),
never from whether a runner is online, so a queued deploy waits on that label; public projects keep `ubuntu-24.04`. The
check never cancels a job asking for that label. The install command adds account `factory-ml-<repo id>` and its runner
(label `factory-mise-en-ligne` only) for a project whose rules have `commands.deploy`, proves nobody else can enter it, and
prints the folder for the keys. The tick's guard posts one « Mise en ligne en attente… » message on the open release
request while a deploy job waits for that label.
**Tech:** Node 22 `node:` modules, `node --test`, bash, GitHub Actions. **Spec:** issue #868 (validated), `docs/adr/0070-un-compte-de-mise-en-ligne-par-projet.md`,
GLOSSARY.md « Compte de mise en ligne », « Runner de mise en ligne ». **Order:** tasks 1 → 5, test first, commit after each.

## Global constraints
- Never write a followed project's name anywhere (files, test titles, commits). The account name uses the repo's numeric id,
  never its name: `factory-ml-<id>`. Test fixtures keep the existing fake names (`phoibe/prive`…).
- Run tests with `npm test` or `node --test "test/<file>.test.mjs"`, never a bare `node --test`.
- Names, exactly: variable `FACTORY_RUNS_ON_DEPLOY`, label `factory-mise-en-ligne`, account prefix `factory-ml-`, runner name
  `<host>-<project>-mise-en-ligne`, folder `<deploy home>/<owner>-<project>-mise-en-ligne`.
- The `deploy` job's runs-on, exactly: `${{ vars.FACTORY_RUNS_ON_DEPLOY && fromJSON(vars.FACTORY_RUNS_ON_DEPLOY) || 'ubuntu-24.04' }}`.
- Exact card copy: « Mise en ligne en attente : installez (ou rallumez) le runner de mise en ligne de ce projet sur le serveur. Elle repart toute seule dès qu'il est connecté. »
- Registration key held by root only (reuse `add_runner`); the deploy runner is registered `--no-default-labels --labels "$DEPLOY_LABEL"`.
- A marker read in a comment counts only from a trusted author (`trustedAuthor`); a release card counts only if `trustedCard`.
- The PR summary carries « Ajouts / retraits / effet sur la durée » from `node scripts/engine-size.mjs --base origin/main`, and
  `<!-- factory-engine-grows -->` (one variable and one guard step added, none removed): it waits for the owner's « ok ».

## Review focus (each gets a test in its task)
1. Code runners go offline (or the disk is full) while a deploy waits: the check cancels nothing asking for `factory-mise-en-ligne` (Task 2).
2. A private project on the server whose deploy runner was never installed: deploy stays queued, the card says so once, not at every heartbeat (Tasks 2, 4).
3. Stable `dev-server.sh` cannot install deploy runners yet (right after merge): the variable is not set, deploys keep running on GitHub's form (Task 2).
4. A code job writing a fake `.runner` that names the deploy runner in its own folder: never taken for it (Task 3).
5. A deploy that waited 24 h and was cancelled by GitHub: the release ends with the runner sentence, no « Réparer le déploiement » bug card (Task 4).

---

### Task 1: the job-family guard and the workflow (rule « Pièges connus »)

**Files:** Modify `scripts/lib/job-families.mjs`, `.github/workflows/relay.yml` (job `deploy`, its comment), `CLAUDE.md`
(« Pièges connus »). Test: `test/job-families.test.mjs`.

**Interfaces — Produces:** `export const DEPLOY_VAR = 'FACTORY_RUNS_ON_DEPLOY'`, `export const DEPLOY_RUNS_ON` (the exact string
above), `export function isDeployJob(body: string): boolean` (`/\.factory-src\/scripts\/deploy-version\.mjs\b/`), new rule
`'deploy-runner'` in `familyProblems`: a deploy job whose `runsOn !== DEPLOY_RUNS_ON`, or any other job whose `runsOn`
includes `DEPLOY_VAR`. `isCodeJob` keeps deploy-version (still a code job: no key).

- [ ] **Step 1: failing tests** in `test/job-families.test.mjs`:
  - `test('the deploy command runs only on its deploy runner, never on a code or key runner nor plain GitHub')`:
    `const deployBody = '    permissions:\n      contents: read\n    steps:\n      - run: node .factory-src/scripts/deploy-version.mjs\n'`;
    `rules(oneJob(DEPLOY_RUNS_ON, deployBody))` → `[]`; for each of codeRunner, keysRunner, `'ubuntu-24.04'`, `'self-hosted'`,
    `"${{ vars.FACTORY_RUNS_ON_DEPLOY && fromJSON(vars.FACTORY_RUNS_ON_DEPLOY) || vars.FACTORY_RUNS_ON && fromJSON(vars.FACTORY_RUNS_ON) || 'ubuntu-24.04' }}"` → `['j:deploy-runner']`.
  - `test('no other job may ask for the deploy runner')`: `rules(oneJob(DEPLOY_RUNS_ON, runsChecks))` → `['j:deploy-runner']`.
  - `test('relay.yml sends its deploy job to the deploy runner')`: the `deploy` job of `relay.yml` has `runsOn === DEPLOY_RUNS_ON`; `DEPLOY_VAR === 'FACTORY_RUNS_ON_DEPLOY'`.
  - Change `'the jobs that run project code are the code jobs'`: same list, but the `FACTORY_RUNS_ON` assertions skip `deploy`.
- [ ] **Step 2:** `node --test "test/job-families.test.mjs"` → FAIL (`DEPLOY_RUNS_ON` undefined, relay.yml deploy on `FACTORY_RUNS_ON`).
- [ ] **Step 3:** implement; set the `deploy` job's `runs-on` to `DEPLOY_RUNS_ON`; its comment says the project's credentials
  live in its deploy account. Update the header comment of `job-families.mjs` (third family).
- [ ] **Step 4:** add the rule to `CLAUDE.md` « Pièges connus », held by this test file:
  « **La commande « Déployer » d'un projet (la tâche qui lance deploy-version.mjs) ne tourne que sur le runner de mise en ligne de ce projet (`vars.FACTORY_RUNS_ON_DEPLOY`, sinon les machines GitHub pour un projet qui n'est pas sur le serveur), jamais sur un runner du code ni des clés, aucune autre tâche ne lit cette variable, et la vérification du quart d'heure la pose d'après le réglage du projet seul et n'annule jamais une tâche qui attend ce runner.** Tenue par : les tests test/job-families.test.mjs et test/runners-check.test.mjs. Cas : #868. »
- [ ] **Step 5:** `node --test "test/job-families.test.mjs" "test/relay-workflow.test.mjs" "test/key-runners-docs.test.mjs"` → PASS. Commit.

### Task 2: the 15-minute check sets the variable and never cancels a waiting deploy

**Files:** Modify `scripts/lib/runners.mjs`, `scripts/runners.mjs`. Test: `test/runners.test.mjs`, `test/runners-check.test.mjs`.

**Interfaces — Produces:** in `lib/runners.mjs`: `DEPLOY_LABEL = 'factory-mise-en-ligne'`, `DEPLOY_VAR` (re-exported from
job-families or same literal; `test/key-runners-docs.test.mjs` asserts they are equal), `decideDeploy({ isPrivate, project, general }): boolean`
= private and (project setting, else general) is `'dev-server'` — no key, online, or disk argument. `stuckJobs` returns no job whose labels include `DEPLOY_LABEL`.

- [ ] **Step 1: failing tests.**
  - `runners.test.mjs` `test('a deploy waits for its own runner: decided by the setting only')`: `decideDeploy({isPrivate:true, project:'default', general:'dev-server'})` → true; public → false; project `'github'` → false.
  - `runners.test.mjs` `test('a job waiting for the deploy runner is never stuck')`: `stuckJobs([{ status:'queued', labels:['factory-mise-en-ligne','self-hosted'] }])` → `[]`, also with labels `['factory-dev']`.
  - `runners-check.test.mjs` (fake `account`, other vars kept as `repo:NAME`):
    `'a private project on the server gets its deploy variable even with every runner offline'` → POST variables `{ name:'FACTORY_RUNS_ON_DEPLOY', value:'["factory-mise-en-ligne"]' }`;
    `'the deploy variable waits until the stable install command can add deploy runners'` (`stableScript: async () => 'register factory-cles runners'`) → no such POST;
    `'a project set to GitHub, or public, loses its deploy variable'` → DELETE when present, nothing when absent;
    `'a run waiting for the deploy runner is never cancelled when the code or key runners go'` (vars had code and keys set, runners now `[]`, a queued run whose job asks `['factory-mise-en-ligne']`) → no `/cancel` call; the variable stays.
- [ ] **Step 2:** `node --test "test/runners.test.mjs" "test/runners-check.test.mjs"` → FAIL.
- [ ] **Step 3:** implement. In `checkRunners`, after the key-runners block, inside the same `try`: `want = decideDeploy(...)`;
  `want && await canInstallDeploy()` (same cached pattern as `canInstallKeys`, test `t.includes(DEPLOY_LABEL)`) → POST/PATCH to
  `runsOnValue([DEPLOY_LABEL])`; `!want` and present → DELETE. No `moveStuck` for this label, ever. Explicit
  `if (has.includes(DEPLOY_LABEL)) return false;` in `stuckJobs`. Update the header comments (third family).
- [ ] **Step 4:** same command → PASS; `STABLE_READY` in `runners-check.test.mjs` becomes a text holding both labels. Commit.

### Task 3: the install command adds the deploy account and runner, proves the separation, says where the keys go

**Files:** Modify `scripts/dev-server.sh`, `test/fixtures/fake-dev-server/{gh,key-access.bash,id}` as needed. Test: `test/dev-server.test.mjs`.

**Interfaces — Produces (bash):** `DEPLOY_LABEL=factory-mise-en-ligne`, `DEPLOY_PREFIX=factory-ml-`,
`DEPLOY_BASE=${DEV_SERVER_DEPLOY_BASE:-/home}`; after `check_project` (which now also reads `.id` into `REPO_ID`):
`DEPLOY_USER=$DEPLOY_PREFIX$REPO_ID`, `DEPLOY_HOME=$DEPLOY_BASE/$DEPLOY_USER/actions-runners`,
`DEPLOY_WANTED` = 1 when `gh api -H 'Accept: application/vnd.github.raw+json' "repos/$REPO/contents/factory.config.json" --jq '.commands.deploy // empty | strings'`
prints something (a failed read stops the command, never guessed). Functions `deploy_named`, `deploy_name`, `deploy_dir`,
`ensure_deploy_user`, `ensure_deploy_runner`, `verify_deploy_separation`, `deploy_keys_message`.

- [ ] **Step 1: failing tests** (fake gh: env `FAKE_DEPLOY=1` answers the raw config with `{"commands":{"deploy":"./deploy.sh"}}`
  and `.id` `4242`; run env gains `DEV_SERVER_DEPLOY_BASE: join(fake, 'deploy')`):
  - `'a project with a « Déployer » command gets a third runner under its own deploy account'`: log has `useradd .*factory-ml-4242$`,
    exactly one `config.sh .*--no-default-labels --labels factory-mise-en-ligne `, its unit `User=factory-ml-4242`, folder `.owner` `factory-ml-4242`; a rerun adds nothing.
  - `'a project without a « Déployer » command gets no deploy account'`: no `factory-ml-` in log; output unchanged.
  - `'the code, key and other deploy accounts cannot enter the deploy account: checked and said'`: out has « Séparation vérifiée » naming the deploy account; with the fake opening the deploy home to `factory-runner` (new `FAKE_DEPLOY_OPEN=1`) or to another `factory-ml-1` → exit ≠ 0, no « C'est prêt ».
  - `'a deploy account in a shared or admin group is never reused'` (users file `factory-ml-4242 docker`, and `factory-ml-4242 factory-runner`).
  - `'the deploy runner is never taken for a code runner, nor the deploy account for the code account'` (Review focus 4): a `.runner` naming `devbox-prive-mise-en-ligne` under `runners/` is ignored; a folder owned by `factory-ml-4242` is neither counted, labelled `factory-dev`, nor picked by `pick_user`.
  - `'the end says where to put the project keys and to delete the old ones'`: out contains the deploy account's home path and « supprimez » with the code account's home.
  - Extend `'every runner is registered by root alone'` to the deploy runner.
- [ ] **Step 2:** `node --test "test/dev-server.test.mjs"` → FAIL.
- [ ] **Step 3:** implement, mirroring the key family: `ensure_deploy_user` (= `ensure_key_user`, plus `shares_group` against
  `KEY_USER` and every other `factory-ml-*` account from `getent passwd`); a `deploy-add` line in `plan_runners` (counted by
  `count_additions deploy` in `check_space`); `ensure_deploy_runner` after `ensure_key_runners`; `runner_files`: a deploy-named
  runner is looked for only under `$DEPLOY_HOME`, every other search drops paths under `$DEPLOY_BASE/$DEPLOY_PREFIX`;
  `plan_runners` skips labels with `$DEPLOY_LABEL` and folders owned by `factory-ml-*`; `pick_user` skips `factory-ml-*`;
  `dead_runners` also prunes a deploy-named runner. `own_family` is NOT extended (drop_family_extras would remove it). A
  project whose command was removed: its deploy runner is left as is. `verify_separation` calls `verify_deploy_separation`:
  `isolated`, no shared group, then as `RUNNER_USER`, `KEY_USER` and each other `factory-ml-*`: `test -r|-w|-x` on the deploy
  home and runner folder must fail (control: each can read its own home first). Final lines, after « C'est prêt »:
  `say "Clés de mise en ligne de ${REPO#*/}"`, the deploy home as the exact folder (with a `sudo cp -r … && sudo chown -R
  $DEPLOY_USER: …` example), then a `warn` to delete the copies left in the code account's home. Header comment: 3 runners.
- [ ] **Step 4:** same command → PASS, then `npm test`. Commit.

### Task 4: the release card says the deploy waits, and a never-started deploy is not a bug

**Files:** Modify `scripts/relay/delivery.mjs` (new `deployWaiting`, `deployReport`), `scripts/relay/watch.mjs` (`heal`),
`scripts/lib/labels.mjs` (marker). Test: create `test/deploy-waiting.test.mjs`.

**Interfaces — Produces:** `export const DEPLOY_WAIT_MARKER = '<!-- factory-deploy-waiting -->'` (labels.mjs);
`deployWaiting(ownerLogin): Promise<void>` returned by `deliveryPart`: reads `gh.openRuns(PROJECT_WORKFLOW)` + `gh.runJobs`;
a job named `/(^|\/ )deploy$/`, `status === 'queued'`, labels including `DEPLOY_LABEL`, `created_at` older than 2 min →
each open `trustedCard` issue labelled `L.production` without a trusted comment holding the marker gets
`gh.comment(n, say(`${DEPLOY_WAIT_MARKER}\n<exact copy>`))`. Called in `heal` with `.catch(goOn('deploy waiting'))`.

- [ ] **Step 1: failing tests** (drive `deliveryPart` with a fake gh, as `test/relay-stuck-part.test.mjs` does):
  `'a deploy waiting for its runner is told once on the release request'` (2 heartbeats → 1 comment with the exact copy);
  `'a deploy queued for less than 2 minutes, running, or on another label says nothing'`;
  `'a stranger's request or a stranger's marker neither gets nor stops the message'`;
  `'a deploy cancelled before it started ends the release without a bug card'` (`deployReport({ result: 'cancelled', … })`
  → no `createIssue`, the closing message holds « runner de mise en ligne »).
- [ ] **Step 2:** `node --test "test/deploy-waiting.test.mjs"` → FAIL.
- [ ] **Step 3:** implement. In `deployReport`, `result === 'cancelled'` → `endRelease` with « La mise en ligne n'a pas
  démarré : le runner de mise en ligne de ce projet n'était pas connecté. Rien n'a changé en ligne ; rallumez-le (ou
  installez-le), puis recliquez sur « Mise en production ». » and `{ state: 'failed', … }`; other non-success unchanged.
- [ ] **Step 4:** `node --test "test/deploy-waiting.test.mjs" "test/relay-chaos.test.mjs" "test/relay-stuck-part.test.mjs"` → PASS. Commit.

### Task 5: the guide

**Files:** Modify `docs/serveur-de-dev.md`. Test: `test/key-runners-docs.test.mjs`.

- [ ] **Step 1: failing test** `'the guide describes the deploy account and no longer puts the deploy among the key tasks'`:
  guide matches /compte de mise en ligne/i, `FACTORY_RUNS_ON_DEPLOY`, `factory-mise-en-ligne`, « Mise en ligne en attente »;
  the bullet that starts « celles qui utilisent **vos clés** » does not contain « mettre en ligne »; the script's `DEPLOY_LABEL`
  equals `runners.DEPLOY_LABEL`, and `families.DEPLOY_VAR === runners.DEPLOY_VAR`.
- [ ] **Step 2:** `node --test "test/key-runners-docs.test.mjs"` → FAIL.
- [ ] **Step 3:** rewrite in plain French: a third family (« Déployer » of one private project), its own account per
  project that no other account can enter, 3 runners for a project with a « Déployer » command, steps 2/5/6 of the install
  (account, separation proof, the keys folder and deleting the old copies), the waiting message, and in the technical
  section the variable (set from the project's setting, never removed when the server is off), label, account name.
- [ ] **Step 4:** `npm test` → PASS; `node scripts/engine-size.mjs --base origin/main` for the PR summary. Commit.
