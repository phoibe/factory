# Toutes les suites de branche des projets passent par la file de la machine (#783) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (tasks marked « parallélisable » may be built together, the others in order). TDD: failing test first in every task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a project's own test suites on the dev server (push on `main`/`preprod`, schedule, dispatch) take their turn through `machine-turn.mjs` in a documented way; the factory flags in « Paramètres » those that do not yet, and opens once, in each concerned project, a ready-made alignment request that starts on its own.

**Architecture:** `agent/scripts/machine-turn.mjs` (already shipped to every project as `.factory/scripts/machine-turn.mjs`) learns two kinds for projects (`branch`, `deploy`), a per-suite key, rank inheritance and self-cancellation of a superseded waiter (checked against GitHub with the job's own token, so no other project can stop it). One pure shared module, `scripts/lib/machine-suites.mjs` (copied next to the panel by `SHARED`), says which recent runs of a project took the machine without their turn; the panel draws the warning from it, and the relay tick opens the alignment card from it (version-tag card pattern: state ref, once, retried). The panel button never writes the issue itself (a panel-made issue loses its factory notes): it dispatches the relay with `{"alignSuites":true}`, so both paths open the very same card, as `github-actions[bot]`.

**Tech Stack:** Node 22 ES modules without dependencies, `flock(1)`, `node --test`, Playwright e2e through `e2e/fixture.mjs`, GitHub Actions.

**Spec:** issue #783, comment « Spec (version 1) » (`node .factory/scripts/thread.mjs 783`); ADR `docs/adr/0061-toutes-les-suites-de-branche-des-projets-passent-par-la-file-de-la-machine.md` (and 0048–0050); `GLOSSARY.md` « Suite de branche », « Suite avant mise en ligne », « Nuit », « Attente de la machine » (already written: use their words). Builds on #740 (`docs/plans/issue-740.md`).

## Global Constraints

- Owner-visible texts (exact): warning line « Les tests « <nom du workflow> » de <branche> de ce projet prennent le serveur sans attendre leur tour » (one per suite) ; button « Demander la correction » ; link « Correction demandée : #<n> » ; after the click, until the card is seen: « La demande va s'ouvrir dans ce projet d'ici une minute. » ; card title « Faire attendre leur tour aux suites de tests sur le serveur de dev ». Board line unchanged (#740). Never « verrou », « lock », « sémaphore », « file d'attente », « timeout » in owner-visible text.
- Night: settings.json `night` (22 → 7, Paris), unchanged. By day `pr` and `deploy` tickets rank together by arrival, `branch` only when neither waits; by night all by arrival.
- A waiting suite never fails because of the wait: `branch`/`deploy` have no wait limit (only `pr` keeps its 6 h).
- Nothing reserved, nothing waited, nothing flagged, no card: on GitHub's machines (`RUNNER_ENVIRONMENT != self-hosted`), on a public project, when `reserveMachine === false`, for a workflow listed in `nonTestWorkflows`.
- A started suite is never stopped: supersession only between two **waiting** runs of the same key (repository + workflow file + job + branch); the older ends **cancelled** (never success, never failure).
- No project name in any file of the factory nor in a card of another project (CLAUDE.md, #732): the card says « ce projet », the own-lock paragraph is generic. Ticket labels stay on the server's tmpfs only and are never printed.
- GitHub lists: all pages, or `// one page: <reason>` on the line. Trusted authors only (`trustedCard`) for « Correction demandée ». Panel: project kept in a variable before the first `await` and checked after; every module-level memory emptied in `onReset`. Phone 320–390 px: no sideways scroll, nothing cut.
- Never edit `.factory/` nor `.claude/skills/`. No new dependency. Tests: no fixed sleeps (`until(fn, 30_000)`), French names for the spec's checks (they show in the PR summary).

## Decisions taken here (read before any task)

1. **Kinds.** `reserve --kind pr|branch|deploy`. `deploy` = « suite avant mise en ligne » (glossary). `nextInLine` by day picks the first `pr`/`deploy` by rank, else the first ticket; a superseded ticket never counts (decision 3).
2. **Key and rank.** For `branch`/`deploy` the ticket carries `key` = first 16 hex of sha256(`${GITHUB_WORKFLOW_REF}|${GITHUB_JOB}`) (the ref names repository, file and branch), `run` = `GITHUB_RUN_ID`, and `rank` = min(own arrival, `rank` of every live ticket with the same key) computed when the ticket is written. Ordering uses `rank ?? at` instead of `at`. Known small race, accepted: an older ticket that takes the machine in the same instant may hand its rank to the newer one (it then only goes first among the waiters).
3. **Supersession is self-cancellation.** A waiting `branch`/`deploy` reserve that sees a live ticket with its key and a later `at` asks GitHub, with the job's own token (`GITHUB_TOKEN` in the step's env, `GITHUB_API_URL` or `https://api.github.com`), `GET /repos/$GITHUB_REPOSITORY/actions/runs/<ticket.run>`: only if that run exists in its own repository, has the same `path` (file from `GITHUB_WORKFLOW_REF`), same `head_branch` (`GITHUB_REF_NAME`), a higher `run_number` than `GITHUB_RUN_NUMBER` and is not `completed`, it calls `POST …/actions/runs/$GITHUB_RUN_ID/cancel`, writes `superseded=true` to `GITHUB_OUTPUT`, and from then on never takes the machine; GitHub stops the job (grey). A forged ticket from another project (same unix account) fails the check: nothing happens. No token, a refusal (403) or no stop within `FACTORY_MACHINE_CANCEL_GRACE_MS` (default 300 000) → it goes back to waiting normally and tests later: never red, never green untested. A candidate's check is cached; a failed check is retried at most every 60 s.
4. **Respect of the settings inside the project job.** For `branch`/`deploy`, `reserve` goes on without waiting (`goOn`) when `factory.config.json` (option `--config`, default `./factory.config.json`) says `reserveMachine: false`, or when `$GITHUB_EVENT_PATH` says `repository.private === false`. A missing/unreadable file means « reserve ». `--kind pr` is unchanged (the relay decides).
5. **What the project inherits.** Unchanged from #740: `FACTORY_MACHINE_RESERVED=1` in `GITHUB_ENV` once reserved. A project's own lock checks it and skips its own queue (that is what the card asks of projects with their own lock). No file descriptor, no new variable.
6. **What tests nothing.** New config field `nonTestWorkflows: string[]` (workflow file names, e.g. `"deploy.yml"`, pattern `^[\w.-]+\.ya?ml$`; anything else dropped with a warning naming `nonTestWorkflows`; absent = `[]`). Set by the alignment card in each project; never shown in the panel.
7. **Detection rule (shared).** Eligible run: `event` in `push`, `schedule`, `workflow_dispatch`, `repository_dispatch`, `workflow_run`; `path` under `.github/workflows/` and not `factory.yml` nor `factory-sync.yml` (the factory's own); file name not in `nonTestWorkflows`; `event === 'schedule'` or `head_branch` in `main`, `preprod`, the default branch. A job **took the machine** when its `labels` contain `self-hosted` (any case), not `factory-cles`, and `runner_name` is set; it **took its turn** when one of its steps has a name starting with `Machine turn` and a conclusion other than `skipped`. Per workflow+branch, the newest eligible run with at least one job on the machine decides (at most 3 runs read per suite, newest first; runs on GitHub's machines are skipped): any job without its turn → flagged.
8. **The relay's « on the server » test is the facts**: private repository, `config.reserveMachine !== false`, `config.machine !== 'github'`, and detection finds a suite. The panel adds its usual rule: `effectiveMachine(...) === 'dev-server'` (same condition as the « Réserver… » box).
9. **Starting alone.** The card's description carries `<!-- factory-decided -->`. `agent/stages/grilling.md` step 0 and `agent/stages/spec.md` step 4 say: with this note, no questions, a short spec taken from the description published for information, never to validate (even with « validation de chaque spec » on, even if it looks sensitive), labels `factory:spec-review` + `factory:auto-go`. Trust is already held: only a trusted author's notes reach the agent (`thread.mjs`) and only a trusted author's issue starts (`decide`).
10. **Once, retried, never two.** State ref `machine-suites` (`gh.getState/setState`): `{ card: 'opening' }` written before `createIssue`; `{ card: n }` after; `{ card: null, checked: <iso> }` when the check found nothing. On a failed create: look (all pages of `gh.listIssues({ labels: L.feature, state: 'all' })`) for an issue with `ALIGN_MARKER` by a trusted author; found → `{ card: n }`, else state cleared and the error rethrown (next tick retries). A closed card is never reopened. The panel's ask (`alignSuites`) skips the state but opens nothing while a trusted open card with the marker exists.

## Review Focus

1. The job's token cannot cancel (no `actions: write`, 403) or GitHub never stops the job → the older suite goes back in line and tests later, never red, never green untested. Test in Task 1.
2. Another project's process writes a ticket with my key (same unix account) → my suite never cancels itself, never calls `cancel`. Test in Task 1.
3. A project whose latest suite ran on GitHub's machines (server off, fallback) → it is neither flagged nor cleared by that run: the previous run on the machine decides. Test in Task 2.
4. The relay's issue creation answers an error although GitHub opened the card → never a second card at the next tick. Test in Task 3.
5. The owner switches project (or logs out) while the panel reads the runs or dispatches the ask → nothing drawn on the other project, no toast for it. Test in Task 4.

---

### Task 1: `machine-turn.mjs` for the projects' suites — parallélisable

**Files:** Modify `agent/scripts/machine-turn.mjs`, `test/machine-turn.test.mjs`; Create `test/branch-suites-contract.test.mjs`.

**Interfaces (produces):**
- CLI: `reserve --kind pr|branch|deploy --label <text> [--hold-min <n>] [--config <path>]`; new output `superseded=true`.
- Env read: `GITHUB_WORKFLOW_REF`, `GITHUB_JOB`, `GITHUB_RUN_ID`, `GITHUB_RUN_NUMBER`, `GITHUB_REF_NAME`, `GITHUB_REPOSITORY`, `GITHUB_TOKEN`, `GITHUB_API_URL`, `GITHUB_EVENT_PATH`, `FACTORY_MACHINE_CANCEL_GRACE_MS`, `FACTORY_MACHINE_WAITED_MS` (test only: added to the measured wait, so it can only make its own process give up sooner; never to rank).
- Pure exports: `nextInLine(tickets, night) -> id | null` (now `rank ?? at`, `deploy` = `pr` by day); `suiteKey(env) -> string | null` (null when `GITHUB_WORKFLOW_REF` is missing); `inheritedRank(tickets, key, at) -> number`; `waitLimit(kind, env) -> number` (`Infinity` for `branch`/`deploy` unless `FACTORY_MACHINE_MAX_WAIT_MS` is set; `pr`: 21 600 000); `newerRun(own, run) -> boolean` (decision 3's checks on a run object and the own env).

- [ ] **Step 1: failing tests.** `test/machine-turn.test.mjs` (pure): `nextInLine` with `[branch@1, deploy@2, pr@3]` by day → deploy@2, by night → branch@1; `[pr@2, deploy@1]` by day → deploy@1 (never ahead of an earlier PR: `[pr@1, deploy@2]` → pr@1); `rank` wins over `at`; `suiteKey` differs when file, job or branch differ and is equal for two runs of the same; `newerRun` false for another `path`, another `head_branch`, a lower `run_number`, `status: 'completed'`. `test/branch-suites-contract.test.mjs` (live, a temp lock, `FACTORY_MACHINE_POLL_MS=50`, a local fake GitHub on `GITHUB_API_URL` that records calls and, on `cancel`, kills the matching child — as GitHub would; helper `until`):
  1. `'une suite et une PR arrivent en même temps le jour : la PR d\'abord'` (`FACTORY_MACHINE_NIGHT` set so the current hour is day).
  2. `'la nuit : ordre d\'arrivée'`.
  3. `'une suite qui échoue rend la machine'` — the job's dummy owner process exits with code 1 → `until` `flock -n` succeeds; and `release` after a failure frees it.
  4. `'une suite avant mise en ligne passe au rang des PR le jour'` — `deploy@1` and `pr@2` waiting, the holder releases → deploy gets the machine; `branch@0` still waits.
  5. `'de deux lancements de la même suite qui attendent, seul le plus récent teste, et l\'ancien n\'est jamais vu comme réussi'` — older (run 10) and newer (run 11) same key behind a holder, a PR between them: the fake GitHub got exactly one `cancel`, for run 10; the older's `GITHUB_OUTPUT` has `superseded=true` and never `reserved`; by night, after the holder releases, the newer gets the machine before the PR (inherited rank).
  6. `'une attente de plus de 6 heures ne fait jamais échouer une suite'` — `branch` with `FACTORY_MACHINE_WAITED_MS=25200000` (7 h) still waits, no `gaveup`; after release it reserves, exit 0. Same env on `pr` → `gaveup=true` (the hook works).
  7. `'un autre projet ne peut pas arrêter une suite'` — a ticket with my key and a later `at` whose `run` the fake GitHub answers 404 (or another `path`): no `cancel` call, I keep waiting and get the machine after release (review focus 2).
  8. `'sans droit d\'annuler, l\'ancienne suite reprend sa place'` — `cancel` answers 403, then a second case where it answers 202 but kills nothing with `FACTORY_MACHINE_CANCEL_GRACE_MS=300`: in both, the older exits neither red nor with `reserved` before the newer has released, then reserves and exits 0 (review focus 1).
  9. `'case décochée, projet public : rien n\'attend'` — `--config` file with `reserveMachine: false` → exit 0 at once, no ticket; event file with `repository.private: false` → same.
- [ ] **Step 2:** `node --test test/machine-turn.test.mjs test/branch-suites-contract.test.mjs` → FAIL.
- [ ] **Step 3:** implement in `machine-turn.mjs` (still only `node:` modules and global `fetch`). The token is never printed; `--label` still never printed.
- [ ] **Step 4:** same command → PASS; `npm test` (also runs #740's `machine-contract`), `npm run lint && npm run typecheck` → PASS. Commit.

### Task 2: shared detection, texts and the `nonTestWorkflows` setting — parallélisable

**Files:** Create `scripts/lib/machine-suites.mjs`, `test/machine-suites.test.mjs`; Modify `scripts/stamp-panel.mjs` (`SHARED`), `scripts/lib/config-core.mjs` (next to `reserveMachine`, ~line 108), `schema/factory.config.schema.json`, `test/config.test.mjs`.

**Interfaces (produces), all pure, importing nothing:**
- `TURN_STEP = 'Machine turn'`, `KEY_LABEL = 'factory-cles'` (held equal to `panel/turn.mjs` and `scripts/lib/runners.mjs` by a test), `ALIGN_MARKER = '<!-- factory-machine-suites -->'`, `DECIDED_MARKER = '<!-- factory-decided -->'`, `ALIGN_PAYLOAD = '{"alignSuites":true}'`, `ALIGN_TITLE = 'Faire attendre leur tour aux suites de tests sur le serveur de dev'`.
- `eligibleRun(run, { defaultBranch, nonTest }) -> boolean`, `jobVerdict(job) -> 'turn' | 'no-turn' | null` (decision 7).
- `async unqueuedSuites(runs, jobsOf: (runId) => Promise<job[]>, { defaultBranch, nonTest }) -> [{ name, file, branch }]` — `runs` newest first; at most 3 runs read per workflow+branch.
- `suiteWarning({ name, branch }) -> string` (exact text of Global Constraints).
- `alignCard(issues, owner) -> issue | null` — first open issue with `ALIGN_MARKER` in its body and `trustedCard(issue, owner)` (import `./trust.mjs`, shared too).
- Config: `config.nonTestWorkflows: string[]` (decision 6).

- [ ] **Step 1: failing tests** (`test/machine-suites.test.mjs`): `'une suite de main sans son tour est signalée, nommée par son workflow et sa branche'` (push on main, job on `['self-hosted']` with `runner_name`, no turn step → `[{ name: 'Tests', file: 'tests.yml', branch: 'main' }]`, and `suiteWarning` gives « Les tests « Tests » de main de ce projet prennent le serveur sans attendre leur tour »); `'une suite qui a attendu son tour n\'est plus signalée'`; `'ce qui ne teste rien, les PR, les workflows de la factory et les machines des clés ne sont jamais signalés'` (`nonTest: ['deploy.yml']`, `event: 'pull_request'`, `path: '.github/workflows/factory.yml'`, labels with `factory-cles`); `'une branche de travail n\'est pas une suite de branche, une suite à heure fixe en est une'`; `'une suite passée sur les machines GitHub ne décide pas : la précédente sur le serveur compte'` (review focus 3); `'au plus trois lancements lus par suite'` (counts `jobsOf` calls); `'seule une demande d\'un auteur de confiance compte comme correction demandée'` (`alignCard` ignores an outsider's issue with the marker, keeps the owner's, `github-actions[bot]`'s); `'les constantes restent celles du panneau et du serveur'` (`TURN_STEP` === `panel/turn.mjs`'s, `KEY_LABEL` === `runners.mjs`'s); `'le module part avec le panneau'` (`SHARED` contains `scripts/lib/machine-suites.mjs`). `test/config.test.mjs`: `nonTestWorkflows` kept when valid, `['../x', 3]` dropped with a warning naming it, absent → `[]`; schema accepts `["deploy.yml"]`.
- [ ] **Step 2:** `node --test test/machine-suites.test.mjs test/config.test.mjs` → FAIL. Implement. → PASS; `npm test && npm run lint && npm run typecheck` → PASS. Commit.

### Task 3: the relay opens the alignment card — séquentielle (après la tâche 2)

**Files:** Create `scripts/relay/suites.mjs`, `test/relay-suites.test.mjs`, `test/agent-decided.test.mjs`; Modify `scripts/lib/github.mjs` (one reader), `scripts/relay/watch.mjs` (`heal`, after `syncVersionTag`), `scripts/relay/events.mjs` (`eventFromPayload` + routing next to `preview-check`), the place `ctx` is assembled for watch/events (same as `syncVersionTag`), `agent/stages/grilling.md` (step 0), `agent/stages/spec.md` (step 4), `test/outsider-notes.test.mjs` (the two new markers).

**Consumes:** Task 2 exports.

**Interfaces (produces):**
- `github.mjs`: `recentRuns() -> run[]` = `GET /repos/{repo}/actions/runs?exclude_pull_requests=true&per_page=100` `// one page: only the newest run of each suite counts, the 100 newest hold them`; `runJobs` reused (`per_page=100` `// one page: a test workflow has far fewer than 100 jobs`).
- `suites.mjs`: `alignBody(suites) -> string` = `[AGENT_MARKER, ALIGN_MARKER, DECIDED_MARKER, French part, '### For the agent', …].join('\n')` — the French part lists the flagged suites with `suiteWarning`, and says what changes in « ce projet » (spec point 5); the agent part says: add the two steps of `docs/serveur-de-dev.md` (Task 5) to each flagged job, `--kind deploy` for the suite a deployment waits on, `nonTestWorkflows` for what tests nothing, job `timeout-minutes: 2880` with the test steps keeping their own limits, `permissions: actions: write` on the job and `GITHUB_TOKEN` in the turn step's env only, and « if this project has its own lock for its suites, keep it as a memory guard but skip waiting on it when `FACTORY_MACHINE_RESERVED=1` »; acceptance: next run shows the `Machine turn` step, the « Paramètres » warning is gone. No project name anywhere.
- `ensureSuitesCard({ asked = false } = {})` — decision 8 conditions, then decision 10; opens with `[L.feature, L.kept]`, then `handle({ kind: 'issue', event: 'issues', action: 'opened', number, labels, fromOwner: true, fromAgent: false, openedRecently: false })` like `ensureVersionTagCard`; skipped while `framingUnderWay`. Logs never print a workflow name nor the repository.
- `eventFromPayload`: payload `{"alignSuites":true}` → `{ kind: 'align-suites', number: null, labels: [] }`, handled by calling `ensureSuitesCard({ asked: true })` and nothing else (treated like `preview-check` in the lists of `events.mjs` lines ~294–313).

- [ ] **Step 1: failing tests** (`test/relay-suites.test.mjs`, fake `gh` as in the version-tag tests of `test/relay.test.mjs` ~3313): `'un projet du serveur dont la suite de main prend la machine reçoit une demande, une seule fois'` (two ticks → one `createIssue`, title `ALIGN_TITLE`, labels feature+kept, body with the three markers, started through `handle`); `'la demande ne nomme aucun projet'` (body contains neither the repo name nor the owner's other projects passed in the fake); `'rien pour un projet sans suite, public, case décochée ou réglé sur GitHub'` (no `createIssue`; no `recentRuns` call for the last three); `'si GitHub échoue, la factory réessaie au passage suivant sans jamais en ouvrir deux'` — make each GitHub call of the path fail once in turn (relay-chaos style): never two cards, the card exists after the following tick; and `createIssue` throwing after GitHub opened it → found by marker, no second (review focus 4); `'une demande fermée n\'est pas rouverte'`; `'le bouton du panneau ouvre la même demande, jamais une seconde'` (`alignSuites` with state `{ card: 5 }` and #5 closed → a new card with the same body; with a trusted open card → nothing; with only an outsider's open card with the marker → a new one). `test/agent-decided.test.mjs`: `grilling.md` and `spec.md` name `factory-decided`, say no questions and never a validation. `test/outsider-notes.test.mjs`: add both markers to its list.
- [ ] **Step 2:** `node --test test/relay-suites.test.mjs test/agent-decided.test.mjs test/outsider-notes.test.mjs` → FAIL. Implement. → PASS; `npm test` (includes `relay-chaos`, `github-lists`, `plan-limit-text`, `relay-trust`) and `npm run lint && npm run typecheck` → PASS. Commit.

### Task 4: the warning in « Paramètres » — séquentielle (après la tâche 2), parallélisable avec la tâche 3

**Files:** Create `panel/suites.mjs`, `e2e/machine-suites.e2e.mjs`; Modify `panel/screen-rules.mjs` (`renderRules`, the `Ce projet` section: the box goes after `parallel`, before `...alert`), `panel/screen-board.mjs` (one `provide('openIssues', …)` returning `live.issues` for the project on screen, else `null`), `panel/style.css` only if the existing `.runner-alert` box needs a rule, `e2e/phone-widths.e2e.mjs` (rules screen fixture shows the warning), `DESIGN.md` (one entry under the settings warnings).

**Consumes:** Task 2 exports (`./machine-suites.mjs`, `./trust.mjs` next to the panel); `provide('machineStatus')` and `repoKey` of #740.

**Interfaces (produces):**
- `panel/suites.mjs`: `suitesBox(project) -> HTMLElement | null` (sync, from memory; `null` when nothing to say) and `refreshSuites(project) -> Promise<void>` (reads at most every 5 min per project: `/actions/runs?exclude_pull_requests=true&per_page=100` with its `// one page:` reason, then jobs through `unqueuedSuites`; calls `renderRules()` when the result changes and `app.current === project`). Module memory: `seen: Map<full_name, { at, suites }>`, `asked: Set<full_name>` — both emptied in `onReset`.
- Shown only when: private, `config.reserveMachine !== false`, `effectiveMachine(...) === 'dev-server'`, the last check puts the project on the dev server (`machineStatus().status.projects[hash].machine === 'dev-server'`), and suites found. Box: the orange `.runner-alert` with `role="status"`, one `p` per `suiteWarning`, then: `alignCard(call('openIssues') || [], owner)` → link « Correction demandée : #n » (`href` its `html_url`); else `asked.has(repo)` → muted « La demande va s'ouvrir dans ce projet d'ici une minute. »; else button « Demander la correction » → `POST /repos/<full>/actions/workflows/factory.yml/dispatches` `{ ref: default_branch, inputs: { payload: ALIGN_PAYLOAD } }` (project kept before the `await`; on error a toast only if it is still on screen).
- `loadMachine` (screen-rules) calls `refreshSuites(project)` after its own reads, without awaiting it for the render.
- Every read failure leaves the box absent, silently (never blocks anything).

- [ ] **Step 1: failing e2e** (`e2e/machine-suites.e2e.mjs`, `withPanel`, `actions` fixture with completed runs and jobs; private `o/r` on the dev server in `status.json`):
  1. `'une suite de main qui prend le serveur sans son tour est signalée dans « Ce projet », avec le bouton'` — exact line text, button visible; clicking it posts the dispatch with payload `{"alignSuites":true}` and shows the waiting sentence.
  2. `'une correction déjà demandée remplace le bouton par son lien ; celle d\'un inconnu non'`.
  3. `'aucun avertissement pour un projet public, case décochée, sur les machines GitHub, ou dont la suite a attendu son tour'` — and no `/actions/runs` read for the first three.
  4. `'changer de projet pendant la lecture n\'affiche rien sur l\'autre projet'` (`slowReads` on `/actions/runs`, switch project; review focus 5).
  5. `'sur téléphone, de 320 à 390 px, l\'avertissement et son bouton se lisent en entier'` — at each of `WIDTHS`: no sideways scroll, the box's text not cut.
  `e2e/phone-widths.e2e.mjs`: the rules screen's fixture gets one flagged suite so the box is part of its checks.
- [ ] **Step 2:** `node --test e2e/machine-suites.e2e.mjs` → FAIL. Implement. → PASS; `npm test` (`panel-session`, `panel-after-await`, `phone-widths`, `github-lists`), `npm run test:e2e && npm run test:a11y && npm run lint && npm run typecheck` → PASS. Commit.

### Task 5: the dev server help — séquentielle (après les tâches 1 et 2)

**Files:** Modify `docs/serveur-de-dev.md` (section « Un passage de contrôles à la fois », and the « Suite de branche d'un projet » bullet of « Pour la technique », which today says the Pulsars may still slip in); Create `test/branch-suites-doc.test.mjs`.

- [ ] **Step 1: failing test** `'l\'aide du serveur de dev dit comment une suite prend son tour'` — the doc contains a YAML block with a step named exactly `Machine turn` running `node .factory/scripts/machine-turn.mjs reserve --kind branch`, the variant `--kind deploy`, `GITHUB_TOKEN: ${{ github.token }}` in that step only, `actions: write`, a job `timeout-minutes: 2880`, a last step with `if: always()` running `… release`, and `nonTestWorkflows`; every `--kind` it shows is accepted by `machine-turn.mjs` (run `reserve --kind <k>` with `RUNNER_ENVIRONMENT=github-hosted` → exit 0); no `uses:` in the block without a 40-character sha.
- [ ] **Step 2:** FAIL → write, in plain French with the glossary's words: in the owner part, a few lines (« les suites que vos projets lancent eux-mêmes attendent leur tour ; la suite avant mise en ligne passe au rang des PR le jour ; l'avertissement de « Paramètres » et son bouton ») ; in « Pour la technique », the ready-to-copy block and decisions 3–6 in one line each. Replace the « peut encore se glisser » sentence. → PASS; `npm test` → PASS. Commit.

## Self-check before the PR

Spec « Vérifications automatiques ajoutées » ↔ `test/branch-suites-contract.test.mjs` 1–7. Acceptance 1–2 ↔ Task 4 e2e 1, 3, 5 (the factory itself is public: no warning); 3 ↔ the contract test in the PR summary; 4 ↔ Task 3 (+ real ticks after delivery); 5–7 ↔ only once the cards are built in the projects (say it in the end-of-build message). Rules: started suite never stopped ↔ decision 3 (only waiting tickets); a superseded deploy suite ↔ cancelled run, so its deployment does not start (project side, in the card).

## To update at the end

- `GLOSSARY.md`, ADR 0061: already written, no change. `PRODUCT.md`: no change. `DESIGN.md`: Task 4. `STACK.md`: nothing new. Changelog entry and spec document as the build stage asks.
- End-of-build message to the owner: the alignment cards open by themselves at the first tick after the new version reaches each project; until each one is built, its suites keep being flagged (never blocked).

## Sensitivity

**Sensible : oui.** The change makes the relay open requests that skip the spec validation, decides whose open issue counts as « correction demandée » (trust), and asks projects to give their test job a token that can cancel its own runs (`actions: write`).
