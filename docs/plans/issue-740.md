# Contrôles : une seule réservation de la machine par passage, l'attente n'est jamais un échec (#740) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (tasks marked « parallélisable » may be built together, the others in order). TDD: failing test first in every task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** on the dev server, a checks pass reserves the machine once, before its first step, keeps it until its end (red re-run included), one pass at a time for all projects; waiting for the machine is never a red check, never counted, and is shown on the board.

**Architecture:** one self-contained CLI, `agent/scripts/machine-turn.mjs` (shipped to every project as `.factory/scripts/machine-turn.mjs` by the existing sync), queues FIFO, takes a `flock` on the machine lock and hands it to a small detached **holder** process that lives until the job ends (the kernel frees the lock when it dies). `relay.yml` calls it in **one** step named `Machine turn (PR #n)` right before the first pass; the `run` and `retry` steps are untouched, so their limits never include the wait. The panel reads the jobs of the in-progress runs (GitHub Actions API, owner's token) and deduces everything from that step: in progress = « En attente de la machine », done = pass started (card time restarts there); who holds the machine comes from the same read on the owner's other dev-server projects. Nothing about a project is written anywhere public.

**Tech Stack:** Node 22 ES modules without dependencies, `flock(1)` (util-linux, already on the dev server and on `ubuntu-24.04`), `node --test`, Playwright e2e through `e2e/fixture.mjs`, GitHub Actions.

**Spec:** issue #740, last `<!-- factory-spec -->` comment (`node .factory/scripts/thread.mjs 740`); ADR `docs/adr/0048-un-seul-passage-…`, `0049-…`, `0050-…`; `GLOSSARY.md` « Passage de contrôles », « Réservation de la machine », « Attente de la machine », « Suite de branche », « Nuit » (already written: use their words).

## Global Constraints

- Owner-visible texts (exact): « Réserver le serveur de dev pendant les contrôles » (checkbox, on by default) ; « Nuit des suites de branche » (general settings, 22 h → 7 h, heure de Paris) ; card: « En attente de la machine », « Contrôles automatiques en cours », « Attend la machine depuis 1 h 10, tenue par la PR #629 de Pulsar Wheel » ; board line: « La suite de main attend la machine depuis 2 h 10 : les PR passent d'abord ». Never « verrou », « lock », « sémaphore », « file d'attente », « timeout » in owner-visible text (glossary).
- Waiting: reported after 60 min, pass stopped and relaunched after 6 h (360 min). Never a red check, never a fix attempt, never the fix agent, never counted in « Durée maximale des contrôles ».
- Night default: 22 → 7, Europe/Paris, same for all projects.
- On GitHub's machines nothing is reserved (`RUNNER_ENVIRONMENT != self-hosted`). Box unticked: nothing reserved, nothing waited.
- A private project's name is never written to a public place (the factory's logs, the `factory-runners` branch, a step name). Step names carry only the job's own PR number.
- The checks job keeps its permissions (`contents: read`, `pull-requests: read`): no token is given to the reservation.
- Never edit `.factory/` nor `.claude/skills/`. No new dependency.
- Tests: no fixed sleeps; wait for the expected state with a generous limit (30 s); never assert a log or message wording other than the fixed texts above; tests that need `flock(1)` skip when it is missing, except on Linux where its absence fails the test.

## Decisions taken here (read before any task)

1. **No file descriptor can reach a project's scripts.** Checked on Node 22: a descriptor inherited by `node` is not passed to its children, so nothing survives `checks.mjs → npm run → script` (and two workflow steps never share a process). The reservation is therefore held by the holder process, and the projects are told by environment: `FACTORY_MACHINE_RESERVED=1` (written to `GITHUB_ENV`, so every later step and every npm script sees it). `PULSAR_SEMAPHORE_FD` is **not** set.
2. **The machine lock is the factory's own file: `/run/lock/factory-machine.lock`**, not `/run/lock/pulsar-suites.lock`. Holding the Pulsars' lock from the relay would make every step of today's Wheel/Novae scripts wait 10 min on a lock they can no longer get, then turn red, on every PR, the day the version ships. With its own file nothing regresses at delivery; Wheel and Novae then skip their own lock when `FACTORY_MACHINE_RESERVED=1` and plug their branch suites on the command (follow-up requests at the end). Until then their `main` suite can still slip between two steps as today: **this is weaker than the spec's « plus jamais au milieu d'un passage » for the interim and must be said to the owner in the end-of-build message.**
3. **State on the server** (tmpfs, emptied at reboot): `<lock>.d/queue/<arrivalMs>-<pid>.json` (one ticket per waiter) and `<lock>.d/holder/<id>.json`; each file is `flock`ed by its live owner, so a file whose lock can be taken is dead and ignored (unlinked when allowed). Directories are created `0o1777`, files `0o644`, the lock file is opened read-only (several unix accounts run runners).
4. **Order** (`nextInLine`): by day, PR tickets first (by arrival), a branch ticket only when no live PR ticket; by night, all tickets by arrival.
5. **Give-up after 6 h** is told by the job as `transient=machine`; the relay starts the checks again 2 min later through the existing outage retry (`writeOutage` + `retrySoon`/`retryOutages`) with a state restarted each time (`since: now`), so it never reaches the 3-hour block nor the « GitHub ou le réseau a un problème » sentence.
6. **The pass start** is the end of the `Machine turn` step: job output `started` becomes `steps.turn.outputs.started || steps.head.outputs.started`.
7. **Step name contract**: `Machine turn` (constant `TURN_STEP` in `panel/turn.mjs`), followed in `relay.yml` by ` (PR #<n>)`. A project's branch suite names its own step `Machine turn`; its branch is the run's `head_branch`.

## Review Focus

1. `flock` missing, or the lock folder not writable by this unix account → the checks still run, unreserved, with a warning (never a failed step). Test in Task 1.
2. The runner dies without cleaning (service unit has `KillMode=process`) → the holder ends by itself when its owner process is gone, and at its maximum life. Test in Task 1.
3. A pass waits longer than 80 min (`OUTAGE_LOST_MS`) after an outage retry → the tick must not start a second checks run, which would cancel the waiting one forever. Test in Task 3.
4. A waiting pass is cancelled (new push, same-commit replacement) → no report, no red (`started` empty). Test in Task 3.
5. The panel cannot read the runs (rate limit, key without Actions right, project whose steps carry no `Machine turn`) → the card says « Contrôles automatiques en cours » as today, no toast. Test in Task 5 and Task 7.

---

### Task 1: the command `machine-turn.mjs` — parallélisable

**Files:** Create `agent/scripts/machine-turn.mjs`, `test/machine-turn.test.mjs`.

**Interfaces (produces):**
- CLI: `reserve --kind pr|branch --label <text> [--hold-min <n>]`, `release`, `status` (prints JSON `{ holder: { id, kind, label, since, pid } | null, queue: [{ id, kind, label, since }] }`), internal `hold` (the detached holder).
- Env: `FACTORY_MACHINE_LOCK` (default `/run/lock/factory-machine.lock`), `FACTORY_MACHINE_POLL_MS` (3000), `FACTORY_MACHINE_MAX_WAIT_MS` (pr: 21 600 000; branch: none), `FACTORY_MACHINE_NIGHT` (`"22-7"`; unset: read `night` from `https://raw.githubusercontent.com/phoibe/factory/factory-runners/settings.json`, 5 s limit, re-read every 10 min, default 22-7), `FACTORY_MACHINE_OWNER_PID` (tests), `RUNNER_ENVIRONMENT`, `GITHUB_OUTPUT`, `GITHUB_ENV`.
- `reserve` results: reserved → exit 0, `reserved=true` and `started=<epoch s>` in `GITHUB_OUTPUT`, `FACTORY_MACHINE_RESERVED=1` and `FACTORY_MACHINE_HOLDER=<pid>` in `GITHUB_ENV`; nothing to reserve (`RUNNER_ENVIRONMENT` not `self-hosted`, or `FACTORY_MACHINE_RESERVED=1` already set, or review focus 1) → exit 0, no `reserved`; gave up → exit 1, `gaveup=true`.
- Exports (pure): `parseNight(value) -> { from, to }` (integers 0–23, `from !== to`, else `{ from: 22, to: 7 }`), `isNight(date, night) -> boolean` (Paris hour, window may cross midnight), `nextInLine(tickets, night: boolean) -> id | null`.

How it works (the only non-obvious part): Node has no `flock`; lock an open descriptor by passing it to `flock(1)`: `spawnSync('flock', ['-n', '3'], { stdio: ['ignore', 'ignore', 'ignore', fd] })` — the lock belongs to the open file, so the parent keeps it. `reserve` writes its ticket (locked the same way), polls until `nextInLine` names it **and** the machine lock is taken, then spawns `hold` detached with the lock descriptor and a holder file descriptor in `stdio`, and exits. `hold` exits (freeing the lock) on SIGTERM, when the owner pid is gone (default: nearest ancestor whose `/proc/<pid>/comm` starts with `Runner.Worker`; none found: only the maximum life), or after `--hold-min`. `release` stops the holder named by `FACTORY_MACHINE_HOLDER` only if its holder file exists, then waits until the lock is free. `reserve` never prints `--label` (it goes to the ticket/holder files only).

- [ ] **Step 1: failing tests** (`test/machine-turn.test.mjs`, a temp dir as `FACTORY_MACHINE_LOCK`, `FACTORY_MACHINE_POLL_MS=50`, `RUNNER_ENVIRONMENT=self-hosted`, `FACTORY_MACHINE_OWNER_PID` = a dummy `sleep` child; helper `until(fn, 30_000)`):
  1. `'night: 22-7 crosses midnight, Paris time, summer and winter'` — `isNight` true at 23:00 and 06:59 Paris, false at 07:00 and 21:59, for one January and one July date; `parseNight` rejects `{from: 25}`, `"7-7"`, garbage → 22/7.
  2. `'by day a branch suite lets every waiting PR pass; by night first come first served'` — `nextInLine([branch@1, pr@2, pr@3], false) === pr@2`; `(…, true) === branch@1`; `([branch@1], false) === branch@1`; `([], …) === null`.
  3. `'reserve takes a free machine and keeps it after the command has ended'` — `reserve` exits 0; `status().holder.kind === 'pr'`; `flock -n <lock> true` fails; outputs carry `reserved=true`, a numeric `started`, env file carries `FACTORY_MACHINE_RESERVED=1`.
  4. `'release frees the machine'` — after `release`, `until` `flock -n` succeeds and `status().holder === null`.
  5. `'two PRs: the second waits, then takes the machine when the first releases'` — second `reserve` still running while `status().queue.length === 1`; after `release` of the first, it exits 0 and `status().holder.label` is the second's.
  6. `'three waiters are served in arrival order'` — three `reserve` started one after the other (each seen in `status().queue` before the next starts); release in turn; holders' labels come out in order.
  7. `'a waiter that dies leaves the queue'` — kill a waiting `reserve`; `until` `status().queue` is empty; the next one gets the machine.
  8. `'the machine is given back when the job's process disappears'` — kill the dummy owner; `until` `flock -n` succeeds (review focus 2).
  9. `'a wait longer than the limit gives up without reserving'` — machine held, `FACTORY_MACHINE_MAX_WAIT_MS=200`: exit 1, `gaveup=true`, no `reserved`, queue empty afterwards.
  10. `'nothing is reserved on GitHub's machines, nor twice in the same pass'` — `RUNNER_ENVIRONMENT=github-hosted` → exit 0, lock file and `.d` folder never created; `FACTORY_MACHINE_RESERVED=1` → exit 0, `status().holder` unchanged.
  11. `'without flock or a writable folder the checks go on unreserved'` — `PATH` without `flock`, then lock under a `0o500` folder: exit 0, no `reserved`, no `gaveup` (review focus 1).
  12. `'the label is never printed'` — stdout+stderr of `reserve` and of a waiting `reserve` do not contain the label given.
- [ ] **Step 2:** `node --test test/machine-turn.test.mjs` → FAIL (module missing).
- [ ] **Step 3:** implement. The file imports only `node:` modules (it is copied alone into projects).
- [ ] **Step 4:** same command → PASS; `npm run lint && npm run typecheck` → PASS. Commit.

### Task 2: settings in the rules — parallélisable

**Files:** Modify `schema/factory.config.schema.json`, `defaults/factory.config.json`, `scripts/lib/config-core.mjs` (next to `checksMinutes`, lines 58–104), `scripts/lib/runners.mjs` (`readSettings`); Test `test/config.test.mjs`, `test/runners.test.mjs`.

**Interfaces (produces):** `config.reserveMachine: boolean` (default `true`; a non-boolean is dropped with a warning naming `reserveMachine`); `readSettings(raw).night -> { from, to }` (integers 0–23, `from !== to`, else `{ from: 22, to: 7 }`); `settings.json` field `night: { from, to }`.

- [ ] **Step 1: failing tests** — `'reserveMachine defaults to true and only a boolean is kept'` (`resolveConfig(undefined).config.reserveMachine === true`; `{ reserveMachine: false }` → `false`; `'non'`, `0` → `true` + warning); `'the night defaults to 22-7 and a wrong one falls back'` (`readSettings({}).night` deep-equals `{ from: 22, to: 7 }`; `{ night: { from: 23, to: 6 } }` kept; `{ from: 24, to: 7 }`, `{ from: 7, to: 7 }`, `'22'` → default); schema test: the schema accepts `reserveMachine: false` (follow the existing schema test pattern in `test/config.test.mjs`).
- [ ] **Step 2:** `node --test test/config.test.mjs test/runners.test.mjs` → FAIL. Implement. → PASS. Commit.

### Task 3: the relay engine — parallélisable

**Files:** Modify `scripts/relay/shared.mjs`, `scripts/relay.mjs` (lines 100 and 166), `scripts/relay/events.mjs` (`report` ~595–630, `onOutage` ~757), `scripts/relay/watch.mjs` (`retryOutages` ~277); Create `test/relay-machine.test.mjs`; Modify `test/relay-cli.test.mjs`, `test/checks-retry.test.mjs`.

**Interfaces (produces):**
- `shared.mjs`: `MACHINE_WAIT_MAX_MINUTES = 360`; `checksWaitJobMinutes(minutes) = checksJobMinutes(minutes) + MACHINE_WAIT_MAX_MINUTES + 10` (no 360 cap: only used on the dev server); `MACHINE_RETRY_MS = 2 * 60_000`.
- `decide` outputs (written at `relay.mjs:166`, both always present): `reserveMachine` (`'false'` only when `config.reserveMachine === false`, else `'true'`), `checksWaitJobMinutes`.
- `relay.mjs report --transient machine` → `relay.report({ transient: 'machine' })`.
- `report`: `result === 'failure' && transient === 'machine'` (and not timed out) → `onOutage(pr, nowMs, 'machine', …)`: writes `writeOutage(body, { sha, since: nowMs, tries: 1, next: nowMs + MACHINE_RETRY_MS + OUTAGE_LOST_MS, machine: true })`, sets `outputs.retryInMs = MACHINE_RETRY_MS` (from the tick: `next: nowMs + MACHINE_RETRY_MS`, no output), logs, returns. No comment, no label change, no `CHECKS_FAILED_MARKER`.
- `retryOutages`: before dispatching, skip the PR when `gh.checkRuns(pr.head.sha)` shows a `checks` job (same name test as `reportLost`) whose `status !== 'completed'`.

- [ ] **Step 1: failing tests** (`test/relay-machine.test.mjs`, with the fake GitHub the other `relay-*.test.mjs` use):
  1. `'a pass that gave up waiting for the machine is relaunched: no red, no attempt, no agent'` — PR in `factory:checks`; `report({ result: 'failure', transient: 'machine', pr, sha })`: labels unchanged, no comment posted on PR nor issue, no agent launch, no `factory:blocked`, `outputs.retryInMs > 0`, `readOutage(body).sha === sha`.
  2. `'ten give-ups in a row over days never block the card nor tell of an outage'` — loop 10 × with `now` advanced 6 h each: same assertions each time.
  3. `'a wait cancelled before the pass started reports nothing'` — `report({ result: 'cancelled', pr, sha, started: null })`: nothing written (review focus 4).
  4. `'a retry is not started on top of checks still waiting or running'` — outage state with `next` in the past, `checkRuns` returns `{ name: 'relay / checks', status: 'in_progress' }` → `retryOutages()` dispatches nothing; with `status: 'completed'` → dispatches once (review focus 3).
  5. `'a give-up read with a time limit stays a time limit'` — `report({ result: 'failure', transient: 'machine', timedOut: true })` follows the existing timed-out path.
  `test/relay-cli.test.mjs`: `decide` outputs contain `reserveMachine` = `true` and `checksWaitJobMinutes` = `440` for the default 30 min; `false` when the config says `reserveMachine: false`; `report --transient machine` is accepted. `test/checks-retry.test.mjs`: `checksWaitJobMinutes(30) === 440`, `checksWaitJobMinutes(180) === 730`.
- [ ] **Step 2:** `node --test test/relay-machine.test.mjs test/relay-cli.test.mjs test/checks-retry.test.mjs` → FAIL. Implement. → PASS; `npm test` → PASS. Commit.

### Task 4: `relay.yml` and the three contract checks — séquentielle (après les tâches 1 et 3)

**Files:** Modify `.github/workflows/relay.yml` (job `decide` outputs ~37–47; job `checks` 165–285), `test/relay-workflow.test.mjs`; Create `test/machine-contract.test.mjs`.

**Consumes:** Task 1 CLI; Task 3 outputs `reserveMachine`, `checksWaitJobMinutes`, `transient=machine`.

Changes in job `checks` (nothing else moves):
- `timeout-minutes: ${{ fromJSON(vars.FACTORY_RUNS_ON && needs.decide.outputs.reserveMachine != 'false' && needs.decide.outputs.checksWaitJobMinutes || needs.decide.outputs.checksJobMinutes || '70') }}`.
- outputs: `started: ${{ steps.turn.outputs.started || steps.head.outputs.started }}`; `transient: ${{ steps.turn.outputs.gaveup == 'true' && 'machine' || steps.run.outputs.transient || steps.retry.outputs.transient || steps.outage.outputs.transient }}`.
- new step right after `actions/setup-node`, before `- id: run`:
  ```yaml
  - id: turn
    name: 'Machine turn (PR #${{ needs.decide.outputs.pr }})'   # quoted: « #» after a space would start a YAML comment
    if: runner.environment == 'self-hosted' && needs.decide.outputs.reserveMachine != 'false'
    env:
      PR: ${{ needs.decide.outputs.pr }}
      HOLD: ${{ needs.decide.outputs.checksJobMinutes || '70' }}
    run: node .factory-src/agent/scripts/machine-turn.mjs reserve --kind pr --label "PR #$PR de ${GITHUB_REPOSITORY#*/}" --hold-min "$HOLD"
  ```
  (no `timeout-minutes`, no token in `env`).
- last step of the job: `- name: Give the machine back` / `if: always() && steps.turn.outputs.reserved == 'true'` / `run: node .factory-src/agent/scripts/machine-turn.mjs release`.
- `decide` job outputs: `reserveMachine`, `checksWaitJobMinutes` from `steps.relay.outputs`.

- [ ] **Step 1: failing tests.** `test/machine-contract.test.mjs` — the three checks of the spec, named in French (they show in the PR summary):
  1. `'un passage à plusieurs étapes ne réserve la machine qu\'une fois'` — (a) in the `checks` job of `relay.yml`, `machine-turn.mjs reserve` appears in exactly one step, placed before `- id: run`; the `run` and `retry` steps do not mention `machine-turn`; the release step is `always()`. (b) live: `reserve`, then two commands run one after the other as the two passes (each a `node -e` child that itself spawns a second-level `sh` child): in both, `FACTORY_MACHINE_RESERVED` is `1` and `flock -n <lock> true` fails; `status().holder.id` is the same before the first, between the two and after the second; a second `reserve` run inside (env already set) exits 0 without queueing; after `release`, `until` the lock is free.
  2. `'une attente longue ne rend jamais un contrôle rouge'` — (a) machine held, `reserve` with `FACTORY_MACHINE_MAX_WAIT_MS=200` → `gaveup=true`; (b) `relay.yml`: the job's `transient` output starts with `steps.turn.outputs.gaveup == 'true' && 'machine'`, the `turn` step has no `timeout-minutes`, the `run`/`retry` steps keep `checksMinutes` as their own limit, `started` reads `steps.turn.outputs.started` first; (c) `relay.report({ result: 'failure', transient: 'machine' })` → no `factory:blocked`, no comment, no agent, a retry planned (same fake GitHub as Task 3).
  3. `'un projet sur les machines GitHub ne réserve rien'` — (a) the `turn` step's `if` requires `runner.environment == 'self-hosted'` and `reserveMachine != 'false'`; (b) `reserve` with `RUNNER_ENVIRONMENT=github-hosted` exits 0 and creates neither the lock file nor its folder.
  `test/relay-workflow.test.mjs`: update `'each pass of the checks may run as long as the project allows, the job is a backstop'` to the new job `timeout-minutes` expression; add `'the machine turn step carries the name the panel reads'` — the step name starts with `TURN_STEP` imported from `panel/turn.mjs` (if Task 5 is not merged yet, assert the literal `Machine turn` and switch to the import in Task 7); `'the reservation gets no token'` — the `turn` and release steps have no `GH_TOKEN`/`github.token`.
- [ ] **Step 2:** `node --test test/machine-contract.test.mjs test/relay-workflow.test.mjs` → FAIL. Edit `relay.yml`. → PASS; `npm test` → PASS. Commit.

### Task 5: panel, pure reading of the runs — parallélisable

**Files:** Create `panel/turn.mjs`, `test/panel-turn.test.mjs`; Modify `panel/eta.mjs` (`situationStart`, line ~122), `test/panel-eta.test.mjs`.

**Interfaces (produces):**
- `TURN_STEP = 'Machine turn'`.
- `turnOf(run, jobs) -> { kind: 'pr' | 'branch', pr: number | null, branch: string | null, state: 'waiting' | 'holding', since: number } | null` — first in-progress job with a step whose name starts with `TURN_STEP`: step `in_progress`/`queued` → `waiting` since its `started_at` (else the job's); step `completed` + `success` and job in progress → `holding` since its `completed_at`; step skipped, failed, or no such step → `null`. `pr` from `PR #(\d+)` in the step name; `branch` = `run.head_branch` when no PR.
- `holderText(holder: { kind, pr, branch, project }) -> string` — « la PR #629 de Pulsar Wheel » / « la suite de main de Pulsar Novae ».
- `waitText({ since, holder, now }) -> string` — under 60 min: « En attente de la machine » + (holder ? `, tenue par ${holderText}` : ''); from 60 min: « Attend la machine depuis 1 h 10 » + same suffix (duration through `humanMinutes` of `eta.mjs`).
- `branchWaitText({ branch, since, now, night: boolean }) -> string` — « La suite de main attend la machine depuis 2 h 10 : les PR passent d'abord » (by night, without « : les PR passent d'abord »).
- `isNight(date, night)` — same rule as the CLI's (duplicated on purpose: the CLI is copied alone into projects).
- `situationStart(item, events, now, { …, turnAt })`: in column `checks`, a finite `turnAt <= now` later than the column stay replaces it.

- [ ] **Step 1: failing tests** (`test/panel-turn.test.mjs`): `'a pass whose turn step runs is waiting since that step began'`; `'a pass whose turn step is done holds the machine since then'`; `'a job on GitHub's machines (step skipped) and a job without the step say nothing'` (review focus 5); `'a branch suite is named by its branch'`; `'under an hour the card says who holds the machine when known'` (exact fixed texts, with and without holder); `'after an hour the card says since when'` (70 min → « Attend la machine depuis 1 h 10, tenue par la PR #629 de Pulsar Wheel »); `'the branch line'` (130 min, day → exact fixed text); `'the panel and the command agree on the night'` — for each hour 0–23 and nights 22-7, 1-5, 7-22: `isNight` of `panel/turn.mjs` equals that of `agent/scripts/machine-turn.mjs`. `test/panel-eta.test.mjs`: `'the time of a card in checks restarts when its pass starts'` — checks label 50 min ago, `turnAt` 3 min ago → `since` 3; without `turnAt` → 50.
- [ ] **Step 2:** `node --test test/panel-turn.test.mjs test/panel-eta.test.mjs` → FAIL. Implement. → PASS. Commit.

### Task 6: panel settings — séquentielle (après la tâche 2)

**Files:** Modify `panel/screen-rules.mjs` (fieldset « Contrôles automatiques », lines 192–203), `panel/screen-general.mjs` (`GENERAL_START`, `generalValue`, `generalFrom`, `writeGeneral`, `renderGeneral` ~141), `panel/style.css` if needed; Create `e2e/machine-turn-settings.e2e.mjs`.

**Consumes:** `config.reserveMachine`, `settings.json` `night` (Task 2).

- Checkbox `id="reserveMachine"`, label « Réserver le serveur de dev pendant les contrôles », after « Durée maximale des contrôles », rendered only when `effectiveMachine({ isPrivate, project: c.machine, general: machine.general }) === 'dev-server'`; `update(setPath(c, 'reserveMachine', on))`; checked unless `c.reserveMachine === false`.
- General page: `fieldset` with legend « Nuit des suites de branche », two number inputs `id="night-from"` (label « De », 0–23) and `id="night-to"` (label « à », 0–23), a hint « heure de Paris » ; invalid or equal values are refused with a toast and restored (pattern of `checksMinutes`); saved as `night: { from, to }` by `writeGeneral` with the other fields.

- [ ] **Step 1: failing e2e** (`e2e/machine-turn-settings.e2e.mjs`, `withPanel`):
  1. `'un projet privé sur le serveur de dev a la case, cochée ; l\'enregistrer décochée écrit reserveMachine: false'` (private repo, general machine dev-server; the write of `factory.config.json` decoded from `writes`).
  2. `'un projet public n\'a pas la case'` and `'un projet réglé sur les machines GitHub non plus'`.
  3. `'les réglages généraux affichent la nuit de 22 h à 7 h, modifiable et enregistrée'` — values 22 and 7; change to 23 / 6, save; the `settings.json` write carries `night: { from: 23, to: 6 }` and keeps the other fields; reopen → 23 / 6.
  4. `'une heure hors de 0–23 est refusée'` — value restored, nothing written.
- [ ] **Step 2:** `node --test e2e/machine-turn-settings.e2e.mjs` → FAIL. Implement. → PASS; `npm run test:e2e && npm run test:a11y` → PASS. Commit.

### Task 7: the board shows the wait — séquentielle (après les tâches 4, 5 et 6)

**Files:** Modify `panel/screen-board.mjs` (`live`/`BOARD_KEYS`/`blankBoard` lines 21–26, `refresh` ~76–245, `card` ~456, `drawBoard` ~746), `panel/screen-rules.mjs` (one `provide` giving the dev server status and this project's hash), `panel/style.css`, `e2e/fixture.mjs`, `DESIGN.md`, `test/relay-workflow.test.mjs` (the `TURN_STEP` import); Create `e2e/machine-turn.e2e.mjs`.

**Consumes:** Task 5 exports.

- `e2e/fixture.mjs`: new option `actions` (full name → `{ runs: [...], jobs: { <runId>: [...] } }`, read at each request) served at `/repos/<full>/actions/runs?status=in_progress…` (`{ workflow_runs }`) and `/repos/<full>/actions/runs/<id>/jobs` (`{ jobs }`); without it, empty lists.
- `refresh`: only when the last dev server check puts this project on the dev server (`status.projects[hash].machine === 'dev-server'`): `cachedGet` of its in-progress runs, then of each run's jobs; `live.turns = { byPr: Map<number, turn>, branches: turn[], holder }`. `holder` is looked for only while something of this project waits, at most every 30 s: this project's own `holding` turn, else the same two reads on the owner's other projects that the check puts on the dev server (`app.projects` + `repoKey`), first `holding` turn found, with that project's displayed name. Every failure of these reads leaves `live.turns` empty, silently (`soft`).
- `card()`: column `checks`, not running, with `live.turns.byPr.get(prNumber)` (the card's PR: its own number for a PR card, else the PR that delivers it, as `deliveredIssue` links them) in state `waiting` → the status line shows `waitText(…)` with the dot off; otherwise « Contrôles automatiques en cours » as today. `estimate(…, { …, turnAt: turn?.since })`.
- `drawBoard()`: above the lanes, one `p.machine-wait` (`role="status"`, discreet: muted text, no colour block) per waiting branch turn of this project with `branchWaitText(…)`; absent when none.
- `DESIGN.md`, cards section: one entry for « En attente de la machine » and one for the branch line.

- [ ] **Step 1: failing e2e** (`e2e/machine-turn.e2e.mjs`; projects `o/r` (private, dev server in `status.json`) and `o/wheel` named « Pulsar Wheel »):
  1. `'une carte dont le passage attend affiche « En attente de la machine » et qui la tient'` — `o/r` PR 12 in `factory:checks`, its run's turn step in progress; `o/wheel` run with turn step `Machine turn (PR #629)` completed, job in progress → card text contains « En attente de la machine, tenue par la PR #629 de Pulsar Wheel »; not in « À vous de jouer », no « Bloqué ».
  2. `'quand le passage démarre, la carte affiche « Contrôles automatiques en cours » et son temps repart de zéro'` — checks label 50 min ago, turn step completed 2 min ago → status text, `minutes(.since) < 10`.
  3. `'au-delà d\'une heure la carte le dit'` — step started 70 min ago → text matches `/^Attend la machine depuis 1 h 10/`.
  4. `'sans qui la tient connu, la carte dit seulement « En attente de la machine »'`.
  5. `'une suite de branche qui attend se voit au-dessus des colonnes'` — run on `head_branch: 'main'` with a step `Machine turn` in progress since 130 min → `.machine-wait` text is the fixed sentence; gone when the step is completed.
  6. `'un projet sur les machines GitHub ne lit pas les tâches'` — `reads` has no `/actions/runs` for it; and with `failing` on `/actions/runs` for a dev-server project the card says « Contrôles automatiques en cours », no toast (review focus 5).
- [ ] **Step 2:** `node --test e2e/machine-turn.e2e.mjs` → FAIL. Implement; switch the Task 4 test to the `TURN_STEP` import. → PASS; `npm test && npm run test:e2e && npm run test:a11y && npm run lint && npm run typecheck` → PASS. Commit.

### Task 8: guide of the dev server — séquentielle (après la tâche 4)

**Files:** Modify `docs/serveur-de-dev.md`; Test: the existing doc tests (`npm test`).

- [ ] New section before « Questions fréquentes », in plain French with the glossary's words: one passage at a time on the server, the box to untick, the night, what the card shows; in « Pour la technique »: the lock file `/run/lock/factory-machine.lock` and its `.d` folder, `node .factory/scripts/machine-turn.mjs status` to see who holds the machine, the env `FACTORY_MACHINE_RESERVED=1`, and how a project's branch suite takes its turn (the two steps of the follow-up below). `npm test` → PASS. Commit.

## Self-check before the PR

Spec « Critères d'acceptation » 1 ↔ Task 6 e2e 1–2; 2 ↔ Task 6 e2e 3; 3 ↔ `test/machine-contract.test.mjs`; 4 ↔ Task 7 e2e 1–2 (+ real run after delivery); 5 ↔ only after the Wheel follow-up (decision 2: say it); 6 ↔ section below. Rules: wait not counted ↔ Task 4 (limits on `run`/`retry` only) and Task 5 (`turnAt`); 6 h ↔ Tasks 1, 3; new push ↔ existing `concurrency` of the job + Task 1 test 7; server off while waiting ↔ unchanged (`scripts/runners.mjs` cancels and re-runs the stuck run; on GitHub's machines the step is skipped).

## To update at the end

- `STACK.md`: no technology changes (`flock` is part of the server's system); add nothing unless the build agent's stack rule asks for the `flock` mention under « Serveur de dev ».
- `GLOSSARY.md`, ADR 0048/0049/0050: already written, no change.
- `PRODUCT.md`: no change. `DESIGN.md`: Task 7. `docs/serveur-de-dev.md`: Task 8. Changelog entry and spec document: as the build stage asks.
- End-of-build message to the owner: decision 2 in plain words (until the two small requests are delivered, a `main` suite of Wheel or Novae can still slip between two steps, as today; nothing gets worse), plus the two texts below.

## Petites demandes à ouvrir ensuite (textes prêts à l'emploi)

**Pulsar Wheel — « Contrôles : laisser la factory réserver la machine »**

> La factory réserve maintenant le serveur de dev pour tout le passage de contrôles d'une modification. Deux changements ici :
> 1. Quand la variable `FACTORY_MACHINE_RESERVED` vaut `1`, les scripts ne prennent plus eux-mêmes la machine (`scripts/lib/semaphore_suite.sh`, `/run/lock/pulsar-suites.lock`) : la factory la tient déjà pour tout le passage. Plus aucune étape ne doit pouvoir finir rouge sur « attente dépassée » dans ce cas.
> 2. Les suites de branche (`main`, `preprod`) attendent leur tour avec la commande de la factory : première étape de leur tâche, nommée exactement `Machine turn`, qui lance `node .factory/scripts/machine-turn.mjs reserve --kind branch --label "suite de <branche> de Pulsar Wheel"` ; dernière étape, toujours jouée, `node .factory/scripts/machine-turn.mjs release`. Le jour, la suite passe après les modifications qui attendent ; la nuit, à son tour.
>
> À vérifier : une modification dont les contrôles tournent ne voit plus aucune étape attendre la machine ; une suite de `main` lancée pendant ce temps apparaît sur le tableau (« La suite de main attend la machine… ») et ne démarre qu'après.

**Pulsar Novae — « Contrôles : laisser la factory réserver la machine »**

> Même demande que pour Pulsar Wheel :
> 1. Quand `FACTORY_MACHINE_RESERVED` vaut `1`, les scripts de Novae ne prennent plus eux-mêmes la machine (`/run/lock/pulsar-suites.lock`).
> 2. Les suites de branche (`main`, `preprod`) commencent par une étape nommée exactement `Machine turn` qui lance `node .factory/scripts/machine-turn.mjs reserve --kind branch --label "suite de <branche> de Pulsar Novae"`, et finissent par une étape toujours jouée `node .factory/scripts/machine-turn.mjs release`.
>
> Quand les deux demandes (Wheel et Novae) sont livrées, l'ancienne réservation propre aux Pulsars ne sert plus : elle peut être retirée des deux projets.

(Magnetar, YoLiveSound, Yoldmewhen : la même demande seulement si le projet lance ses propres suites de branche ou prend lui-même la machine ; à vérifier dans chaque projet.)
