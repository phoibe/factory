# Issue #906: a dry run of the deployment before each release

> **For agentic workers:** use superpowers:executing-plans or subagent-driven-development. Steps are `- [ ]`.

**Goal:** a project with `commands.deployCheck` runs it (publishing nothing) just before its « Déployer » command; red, nothing goes live.
**Architecture:** the deploy job of relay.yml writes `deploy-check.sh` beside `deploy.sh`, runs it in a step `id: check` before Deploy
(same runner, same env, no token) and exposes `outputs.check` (its outcome); `deployReport` reads `check === 'failure'` and opens
« Réparer l'essai du déploiement » through the existing failure branch. The contract card (revision 3) asks self-deploying projects to declare it.
**Tech:** Node 22 `node:` modules only, `node --test`, GitHub Actions. **Spec:** issue #906 (decided). **Order:** tasks 1 → 5, test first, commit after each.

## Global constraints
- Never write the name of a followed project anywhere (files, test titles, commits): say « a project that deploys itself ».
- Run tests with `npm test` or `node --test <pattern>`, never a bare `node --test`. TDD: each test seen failing before the code.
- Tests check state (labels, issues opened, release note state), not wording, except the spec's exact copy:
  title « Réparer l'essai du déploiement »; reason « L'essai du déploiement a échoué : rien n'a été mis en ligne. »;
  « Elle est d'abord essayée sans rien publier. »; setting label « Tester le déploiement ».
- The check step gets no token; a code job's output is fixed-shape data: only the exact string `failure` counts. Actions stay pinned on 40-char shas.
- A project without `commands.deployCheck` deploys exactly as today (rollback, cancelled path, failure path unchanged).

## Review focus (each gets a test in its task)
1. An old `DEPLOY` run / no `--check` (or `check` = `''`, `skipped`, `'FAILURE'`, junk) with `result: 'failure'` → unchanged « Réparer le déploiement » path (Task 3).
2. `check: 'failure'`, `result: 'failure'` → one « Réparer l'essai du déploiement » card (bug, urgent, kept, started), `awaitingProd` back on every PR, release state `failed`, no live check, no « En production » (Task 3).
3. `check: 'failure'` with `result: 'cancelled'` → cancelled path unchanged; with `result: 'success'` (impossible, but) → success path (Task 3).
4. No `deployCheck` in the rules: `--command f --check` prints nothing, exit 0; the step is a no-op, outcome `success` (Tasks 1, 2).
5. Contract: a project with an earlier card (rev 1 or 2, any state) and no `commands.deploy` gets no card; a never-conformed project still gets it; a self-deploying one gets exactly one (Task 5).

### Task 1: setting and `--check` — `schema/factory.config.schema.json`, `scripts/deploy-version.mjs`
**Produces:** `deployCheckCommand(text) → string|null` (beside `deployCommand`); CLI `--command <file> --check` prints it + `\n`, or nothing (exit 0);
without `deploy` in the rules, `--check` fails exactly like `--command` (exit 1).
- [ ] Failing tests in `test/deploy-shortcut.test.mjs` (or a new `test/deploy-check.test.mjs`): helper returns the command / `null`; CLI via `execFileSync` on a temp config: with deployCheck, without it (empty stdout, exit 0), without deploy (exit 1).
- [ ] Schema: `"deployCheck"` same shape as `deploy`; `commands.description` adds « tester le déploiement (essai sans rien publier, juste avant déployer, mêmes $1 et FACTORY_VERSION) ». Header comment of deploy-version.mjs updated. No panel field.
- [ ] `node --test test/deploy-*.test.mjs test/config*.test.mjs` green; commit.

### Task 2: deploy job — `.github/workflows/relay.yml` (~l. 685-770)
- [ ] « Command from the default branch » also runs `node .factory-src/scripts/deploy-version.mjs --command "$RUNNER_TEMP/factory.config.json" --check > "$RUNNER_TEMP/deploy-check.sh"`.
- [ ] New step after `shortcut`, before Deploy: `id: check`, `name: Deploy dry run`, `working-directory: project`, `shell: bash`, same `timeout-minutes` and `env`
  as Deploy (`FACTORY_VERSION`, `FACTORY_TESTED_SHA`), no token; `run: if [ -s "$RUNNER_TEMP/deploy-check.sh" ]; then bash "$RUNNER_TEMP/deploy-check.sh" "$FACTORY_VERSION"; else echo "Pas d'essai du déploiement déclaré."; fi`.
- [ ] Job `outputs: check: ${{ steps.check.outcome }}`; deploy-report step env `CHECK: ${{ needs.deploy.outputs.check }}`, run `... deploy-report --result "$RESULT" --check "$CHECK"`.
- [ ] `npm test` green (test/job-families, test/workflow-pins, test/relay-job-results, test/branch-suites-contract; extend relay-job-results if it lists the code jobs' outputs read by key jobs); commit.

### Task 3: `deployReport` — `scripts/relay/delivery.mjs` (~l. 423), `scripts/relay.mjs` (~l. 214)
**Consumes:** `--check` from Task 2. **Produces:** `deployReport({ release, version, sha, result, check = null, runId })`.
- [ ] Failing tests in `test/deploy-waiting.test.mjs` for review focus 1-3 (state: created issue title/labels, `addLabels` with `awaitingProd`, the release note `state: 'failed'`, issue closed).
- [ ] Implement: `const dry = result !== 'success' && result !== 'cancelled' && check === 'failure'`; the existing failure branch takes its title, card body
  (the dry run `commands.deployCheck` failed for version X, nothing was published; fix it and check the dry run passes), end text and reason from `dry`
  (todo: « Recliquez sur « Mise en production » avec un nouveau numéro, une fois l'essai du déploiement réparé. »). No second branch.
- [ ] relay.mjs passes `check: arg('check')`; its header line 9 gains `[--check success|failure|…]`. `node --test test/deploy-waiting.test.mjs test/relay.test.mjs` green; commit.

### Task 4: release comment — `scripts/relay/delivery.mjs` (`releaseToProduction`, ~l. 385)
- [ ] Failing test (test/relay-delivery.test.mjs): with `config.commands.deployCheck` the « Je lance votre commande de déploiement… » comment contains « Elle est d'abord essayée sans rien publier. »; without it, it does not.
- [ ] Implement (sentence right after « …pour la version X. »); test green; commit.

### Task 5: contract card revision 3 — `scripts/lib/contract.mjs`, `scripts/relay/contract.mjs`
- [ ] `CONTRACT_MARKER = '<!-- factory-contract-3 -->'`, `STATE = 'contract-3'`; `EARLIER_MARKER` becomes `EARLIER_MARKERS = ['<!-- factory-contract-2 -->', '<!-- factory-contract -->']`
  (an open card of either revision still makes the new one wait; loop `contractCards(m, 'open')`).
- [ ] Gate in `ensureContractCard`, after the open-card wait: if `!ctx.config?.commands?.deploy` and an earlier card exists (any state) → `setState(STATE, { skipped: 'no-deploy' })`, log, return.
  At the top: `state?.skipped` and still no `commands.deploy` → return at once (no listing each heartbeat); `deploy` added later → goes on.
- [ ] `AGENT_PART` « Deployment » line: declare `"deployCheck"`: prepares the version, checks its keys/credentials and that the target answers, publishes nothing;
  run by bash with the version as `$1` and `FACTORY_VERSION`, on the same deploy runner, just before `deploy`; show it passing. « Commands » line names it.
  `OWNER_PART`: « Avant chaque mise en ligne, la factory essaie votre déploiement sans rien publier : s'il échoue, rien ne part en ligne. »
- [ ] Tests (test/relay-contract.test.mjs): focus 5 (three cases) + a second heartbeat opens none. Fix test/contract.test.mjs, e2e/contract.e2e.mjs,
  test/outsider-notes.test.mjs (new marker). Panel copy is made by SHARED of scripts/stamp-panel.mjs. `npm test` + `node --test e2e/contract.e2e.mjs` green; commit.

### Docs and PR
- GLOSSARY.md already has « Essai du déploiement ». The factory keeps no CHANGELOG (checked: none). No ADR.
- Before pushing: `npm test`, `npm run test:a11y`, `npm run test:e2e` on the final tree (`set -o pipefail`).
- PR: `<!-- factory-engine-grows -->`, ceiling raised with `node scripts/engine-size.mjs --write`; section « Ajouts / retraits / effet sur la durée » from
  `node scripts/engine-size.mjs --base origin/main`; effect: one more step before deploying (the project's dry run, usually under a minute); a broken deploy stops before going live.
