# No more frozen cards (issue #754) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a machine stage announced on a card while nothing runs is seen within 10 minutes, relaunched by the factory up to 3 times per PR head, then blocked with a one-sentence cause, by a guard (« gardien ») that is woken reliably.

**Architecture:** a pure library (`scripts/lib/frozen.mjs`, marker shared with the panel through `panel/frozen.mjs`) decides wait / retry / redo / confirm / block from a note kept in the card's description; a new relay part (`scripts/relay/frozen.mjs`) runs it inside the existing guard pass (`heal`, under the queue lock) for every machine stage. The guard gets two new wake-ups: any event of the project dispatches a tick at most once per 5 minutes, and a Modal scheduled function dispatches a new factory workflow (`wake.yml`) every 5 minutes, which dispatches `{"tick":true}` to every project.

**Tech Stack:** Node 22 ESM, zero dependency; GitHub Actions; Python 3.12 + Modal 1.6.3 (chat server folder); tests with `npm test` (never a bare `node --test`).

**Spec:** issue #754, last `<!-- factory-spec -->` message (version 1, validated « go »; answers Q1–Q5 « oui à tout »). Vocabulary: `GLOSSARY.md` (Gardien, Étape de machines, Étape figée, Relance automatique, Réveil régulier, Clé de réveil, Panne commune). Decisions: `docs/adr/0055-le-reveil-regulier-*.md`, `docs/adr/0056-une-etape-figee-*.md`.

## Global Constraints

- Frozen = no job running **nor queued** for the card, and no event for **10 minutes** (`FROZEN_MS = 10 * 60_000`). A job waiting for the dev server (queued, or in its « Machine turn » step) is never frozen.
- **3** automatic relaunches per PR head sha (`FROZEN_MAX_TRIES = 3`); a new head sha restarts at 0; the owner's « réessaie » gives 3 again.
- A relaunch never counts as a fix attempt (`CHECKS_FAILED_MARKER`) nor as a flaky check; no phone alert for a relaunch.
- Card text, exact: `Relancée automatiquement à 21h43 (essai 2 sur 3)` in place of « Plus long que prévu ».
- The five causes, exact: `le serveur de dev ne répond plus`, `le disque du serveur de dev est plein`, `GitHub n'a pas lancé la tâche`, `GitHub a refusé un droit`, `la tâche s'est arrêtée sans donner de résultat`.
- Unchanged: an agent stopped mid-work (`relaunchIdle`, 30 min, one relaunch), a red check's re-run, the 3-hour schedule of a recognised passing outage (`readOutage` with `next`), `releaseStaleLocks`.
- Plan limit pause: machine stages are relaunched; an agent launch is not, and its card is not blocked for it.
- Re-checking the live site never redeploys: only `{ prodCheck: st.check }` is dispatched.
- Only trusted cards: PR not from a fork (`ctx.fromFork`) and `trustedCard(item, owner)` (`scripts/lib/trust.mjs`).
- CLAUDE.md « Pièges connus » apply to every task; the ones each task must watch are named in it.
- User-facing text in French with « vous »; code, comments and logs in English.

## Review Focus

1. A checks job queued for hours for a self-hosted runner (no step yet, run dispatched on `main`): must count as running → Task 2 test « a queued job with no step is not frozen ».
2. The PR gets a new commit between two relaunches: counter back to 0, the old note never shown on the card → Task 2 (relay) and Task 8 (panel) tests.
3. The wake key expired or revoked (401/403/404 from GitHub): the Modal function ends quietly, nothing loops, the panel says the regular wake-up is missing → Tasks 7 and 9 tests.
4. « réessaie » written while the card is not blocked by a frozen stage, or twice in a row: nothing started twice, counter untouched → Task 3 test.
5. One project refuses the wake dispatch (key does not see it, 404/403/5xx): the others are still woken and no project name is printed → Task 6 test.

## File map

| File | Role | Task |
|---|---|---|
| `panel/frozen.mjs` (new) | marker read/write, `frozenLine` (shared panel ↔ relay, like `panel/relaunch.mjs`) | 1 |
| `scripts/lib/frozen.mjs` (new) | constants, `frozenStep`, `frozenCause`, cause sentences, alert text | 1 |
| `scripts/relay/frozen.mjs` (new) | relay part `frozenPart(ctx)`: detection, relaunch, block, alert, « réessaie » | 2, 3, 4 |
| `scripts/lib/github.mjs`, `test/sim/world.mjs` | new reads (`openRuns`, `commitJobs`, `jobAnnotations`) and their fakes | 2 (world also 3, 4, 5) |
| `scripts/relay.mjs`, `scripts/relay/watch.mjs`, `scripts/relay/events.mjs`, `scripts/lib/watch.mjs`, `.github/workflows/relay.yml` | wiring | 2–5 |
| `scripts/wake.mjs`, `.github/workflows/wake.yml` (new) | factory side of the regular wake-up | 6 |
| `server/chat/wake.py`, `server/chat/wake_core.py`, `server/chat/test_wake.py` (new), `.github/workflows/pages.yml`, `docs/cle-de-reveil.md` (new) | Modal side, key, owner guide | 7 |
| `panel/screen-board.mjs` | card line | 8 |
| `panel/wake.mjs` (new), `panel/screen-general.mjs` | « réveil régulier absent » line | 9 |

---

### Task 1: the frozen-stage library — **parallélisable**

**Files:** Create `panel/frozen.mjs`, `scripts/lib/frozen.mjs`. Test: `test/frozen.test.mjs` (new).

**Produces:**
- `panel/frozen.mjs`: `FROZEN_MARKER = '<!-- factory-frozen'`; `readFrozen(body) -> state|null`; `writeFrozen(body, state|null) -> body` (same escaping of `<` `>` as `writeWatch`); `FROZEN_MAX_TRIES = 3`; `retriedState(body) -> state|null` (the frozen note, else the `<!-- factory-watch` note, when `tries >= 1 && !blocked`); `frozenLine(state, timeZone) -> string|null`.
- Note shape (checks and launch on the PR body; preview and production reuse the existing watch note with the same extra fields): `{ kind: 'checks'|'launch', sha, tries, at, started: boolean, cause?: key, blocked?: true, labels?: string[] }`.
- `scripts/lib/frozen.mjs`: re-exports the above; `FROZEN_MS`; `FROZEN_CAUSES = { server, disk, 'not-started', denied, 'no-result' }` (the five sentences of Global Constraints); `DISK_STEP = 'Disk space (dev server)'`; `FROZEN_BLOCKED_MARKER = '<!-- factory-frozen-blocked -->'`;
  - `frozenStep(state, { sha, now, running, lastEventAt }) -> { action: 'wait'|'retry'|'redo'|'confirm'|'block'|'blocked', state }`
  - `frozenCause({ jobs, annotations = [], dispatchStatus = null }) -> key`
  - `blockedText(stageName, pr, causeKey) -> string`, `outageAlertText(project, causeKey, count) -> string`.

`frozenStep` rules, in this order (a note for another sha is a fresh `{ sha, tries: 0 }`):
1. `state.blocked` → `blocked`.
2. `started === false`: `running` → `confirm` (state with `started: true`); else → `redo` (same state: the dispatch is made again, **no try counted**).
3. `running` → `wait`.
4. `now - Math.max(lastEventAt, state.at || 0) < FROZEN_MS` → `wait`.
5. `tries >= FROZEN_MAX_TRIES` → `block` (state with `blocked: true`).
6. else `retry` (state `{ ...s, tries: tries + 1, at: now, started: false }`).

This two-phase note (`started: false` written **before** the dispatch, `true` after) is what makes a failed GitHub call neither count a try too many (redo counts nothing) nor forget one (the count is written first).

`frozenCause` (jobs = the stage's last jobs for the sha, Actions API shape with `steps`, `labels`, `conclusion`):
`dispatchStatus === 403` or an annotation matching `/Resource not accessible|refus|permission/i` → `denied`; a step named `DISK_STEP` with conclusion `failure`, or an annotation matching `/No space left on device|ENOSPC/` → `disk`; no job at all → `not-started`; a job on a self-hosted runner (`labels` includes `self-hosted`) ended `failure`/`cancelled` with no successful step, or an annotation matching `/lost communication with the server|runner .*(offline|shutdown)/i` → `server`; else `no-result`.

`frozenLine`: `null` unless `tries >= 1 && !blocked`; else `` `Relancée automatiquement à ${time} (essai ${tries} sur ${FROZEN_MAX_TRIES})` `` with `time = toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone }).replace(':', 'h')`.
`blockedText`: `` `L'étape « ${stageName} » de la PR #${pr} a été relancée 3 fois sans résultat : ${FROZEN_CAUSES[cause]}. Je m'arrête là pour ne pas tourner en rond.\n\nRépondez « réessaie » ici une fois la cause réglée : l'étape repartira, avec de nouveau 3 essais.` `` (no « de la PR » part when `pr` is null). `outageAlertText`: `` `${project} : ${cause}. ${count === 1 ? '1 carte touchée' : `${count} cartes touchées`}. Répondez « réessaie » sur chaque carte une fois la panne réglée.` ``.

- [ ] **Step 1: failing tests** in `test/frozen.test.mjs`: one test per rule of `frozenStep` (values: 9 min 59 s → `wait`, 10 min → `retry` with `tries: 1, started: false`; `tries: 3` + 10 min → `block`; `started: false` + not running → `redo` with `tries` unchanged; `started: false` + running → `confirm`; other sha → restarts at try 1; `blocked` → `blocked`); one per cause of `frozenCause`; `frozenLine({ tries: 2, at: Date.parse('2026-12-09T20:43:00Z') }, 'Europe/Paris') === 'Relancée automatiquement à 21h43 (essai 2 sur 3)'`, `null` for `tries: 0` and for `blocked`; `writeFrozen`/`readFrozen` round trip with `-->` inside a value; `retriedState` reads a watch note `{ kind: 'preview', tries: 1 }`.
- [ ] **Step 2:** `npm test` → the new file fails (module missing).
- [ ] **Step 3:** implement both files.
- [ ] **Step 4:** `npm test` → green (`test/panel-imports.test.mjs` and `test/panel-session.test.mjs` included: `panel/frozen.mjs` holds no module state).
- [ ] **Step 5:** commit `feat(relay): frozen-stage rules and card line (#754)`.

**Rules:** panel memory/`onReset` (none added: keep it so).

---

### Task 2: the guard relaunches a frozen checks stage — **séquentielle (après la tâche 1)**

**Files:** Create `scripts/relay/frozen.mjs`, `test/relay-frozen.test.mjs`. Modify `scripts/lib/github.mjs`, `scripts/relay.mjs` (parts list), `scripts/relay/watch.mjs` (`heal`), `scripts/relay/events.mjs` (`reportStep` clears the note), `test/sim/world.mjs`.

**Consumes:** Task 1. **Produces:**
- `github.mjs`: `openRuns(workflow)` (runs not completed: one paginated read per status `queued`, `in_progress`, `requested`, `waiting`, `pending`, de-duplicated by id); `commitJobs(sha)` (`/actions/runs?head_sha=…` paginated, then each run's jobs, flattened); `jobAnnotations(jobId)` (`/check-runs/{id}/annotations?per_page=50 // one page: the runner's error is among the first annotations`). All through the Actions API the `decide` job already has (`actions: write`); `jobAnnotations` may be refused on a private project (no `checks` right): its caller catches and goes on with `[]`.
- `frozenPart(ctx)` returns `{ frozenStages, stageRunning, clearFrozen }`:
  - `stageRunning(kind, { pr, sha }, pass)`: true when (a) a job of the stage's family on the PR's commit is not completed (`commitJobs(sha)`), or (b) an open run of `PROJECT_WORKFLOW` whose `decide` job is not completed (it may be this PR's), or whose job of the family is not completed and either carries `turnStepName(pr)` or has **no step yet** (queued for a runner: unknown PR, so counted). Families: checks = `decide|checks|report`; preview = `preview-wait|preview-open|preview`; production = `production-open|production-smoke|production-step|production`; launch = `agent-answer|agent-prepare|agent-build|release`. Names matched like `isChecksJob` (`/(^|\/ )name$/`). `pass` memoises `openRuns` + their jobs for one guard pass. An unreadable list is **running** (never relaunch on a failed read) — the opposite of `checksRunning`, on purpose.
  - `frozenStages(ownerLogin)`: one pass over the trusted open PRs (`gh.listPulls()`), each card in its own try/catch (rate limit and lost turn rethrown, the rest logged: one card never stops the others).
- `heal` calls `await frozenStages(ownerLogin)` right after `retryLostChecks()`; `reportLost`, `retryOutages` and `retryLostChecks` get a `.catch` that rethrows only a rate limit or a lost turn, so that an error there no longer skips the rest of the guard.

Checks stage, in `frozenStages`: PR has `L.checks`; skipped when the PR or its issue has `L.running`, `L.relaunch` or `L.blocked`, when `mergeable_state === 'dirty'` (owned by `unstickConflicts`), or when `readOutage(pr.body)` for this sha has `next` or `blocked` (owned by the passing-outage schedule). `lastEventAt = Date.parse(pr.updated_at)`. Then `frozenStep` and:
- `retry`: `cause = frozenCause(...)` of what was seen; `updateIssue(pr, { body: writeFrozen(body, { ...state, cause }) })`; `dispatch(PROJECT_WORKFLOW, ref, { payload: '{"checksFor":<pr>}' })`; `updateIssue` with `started: true`. Log `guard: checks of #n frozen, started again (try k of 3)`.
- `redo`: the dispatch and the `started: true` write only. `confirm`: the `started: true` write only.
- `block`: Task 3 (until then: log only).

Never twice: the pass runs under the queue lock (`withLock` in `relay.mjs decide`), and a second pass reads `at` less than 10 minutes old.

`reportStep` (events.mjs): where the outage note is cleared (« Any other result ends the outage ») and in `onOutage`, also `clearFrozen` — a stage that gave any result is no longer frozen, the card line disappears.

World (`test/sim/world.mjs`): `updated_at` on PRs (`touch`), `openRuns`/`commitJobs`/`jobAnnotations` fakes fed by `runs`/`jobRuns` (available without `chaos` too), option `lost: (pr, attempt) => null | 'no-run' | 'vanished' | 'report-failed' | 'queued'` applied in `relayRun` when `outputs.checks === 'true'`: `no-run` records no job and no report; `vanished` records a `checks` job `cancelled`, `labels: ['self-hosted']`, no step, and no report; `queued` records a `checks` job `status: 'queued'` with no step in an open run; `report-failed` is Task 3. `fetchImpl` routes `https://ntfy.sh` to `world.alerts` (env gets `NTFY_TOPIC: 'topic'`).

- [ ] **Step 1: failing tests** `test/relay-frozen.test.mjs` (sim world, a bug card whose PR reaches its checks):
  - « a checks label with no run is started again after 10 minutes »: `lost` = `no-run` once; `await w.wait(15)` → PR body `readFrozen(...).tries === 1`, one `checksFor` dispatch, card merged at the end, note gone, `w.alerts.length === 0`.
  - « a run that vanished is started again » (same with `vanished`).
  - « a queued job with no step is not frozen » (`queued`, `await w.wait(60)` → no note, no dispatch).
  - « two wake-ups in the same minute count one try »: two tick events pushed back to back.
  - « a new commit restarts the count »: note `{ sha: 'old', tries: 3 }` on the body → next relaunch writes `tries: 1`.
  - « a fork's PR and an outsider's PR are left alone »; « an outage with a planned retry is left to its own schedule »; « an unreadable run list relaunches nothing ».
  - « a dispatch that fails is made again without counting »: `dispatch` throws once → after the next tick `tries === 1`, exactly one dispatch succeeded.
- [ ] **Step 2:** `npm test` → fail. **Step 3:** implement. **Step 4:** `npm test` green, including `test/github-lists.test.mjs` (pagination or `// one page: <reason>` on each new list), `test/relay-chaos.test.mjs` and `test/relay-watch.test.mjs` unchanged.
- [ ] **Step 5:** commit `feat(relay): the guard restarts frozen checks (#754)`.

**Rules:** GitHub lists on all their pages; trusted authors only; a relay step survives one failed call; `gh.checkRuns` is not used by the new code (see Risks).

---

### Task 3: block after 3 tries, cause, one alert per outage, « réessaie » — **séquentielle (après la tâche 2)**

**Files:** Modify `scripts/relay/frozen.mjs`, `scripts/relay/watch.mjs` (`reportLost`, `notifyWaiting`), `scripts/relay/events.mjs` (« réessaie »), `.github/workflows/relay.yml` (checks job), `test/sim/world.mjs`, `test/relay-frozen.test.mjs`, `test/relay-workflow.test.mjs`.

**Produces:** `blockFrozen(card, state, cause)`, `alertOutages()`, `frozenBlocked(ev) -> { pr, issue, kind } | null`, action type `frozen-retry`.

- `block` (checks): note written first with `blocked: true, cause`; then, like `onOutage`'s block: `removeLabel(pr, L.checks)`, `removeLabel(pr, L.fixing)`, `addLabels(issue || pr, [L.blocked])`, `comment(issue || pr, FROZEN_BLOCKED_MARKER + say(blockedText('Contrôles automatiques', pr, cause)))`. A pass that finds the note `blocked` but the label still there finishes the writes (found from what GitHub shows).
- `alertOutages()` at the end of `frozenStages`: groups by cause the cards whose note is `blocked`; `count` = those plus the cards being retried with the same `cause`. State in `gh.getState('frozen-alerts')` = `{ [cause]: { since } }`: a cause with blocked cards and no entry → `gh.assertTurn?.()`, `setState` first, then `sendAlert({ topic, message: outageAlertText(project, cause, count), click: card url })`; not sent → entry removed (next pass retries). A cause with no blocked card left → entry removed (the outage is over: the next one rings again). The message goes to the owner's phone only: nothing is written on another card or in a public file.
- `notifyWaiting`: a `L.blocked` card whose latest trusted factory comment carries `FROZEN_BLOCKED_MARKER` is skipped (its alert is the outage's).
- « réessaie » (events.mjs, next to `outageBlockedPr`, same `resuming && isRetry(said)` condition): `frozenBlocked(ev)` finds the card's open, non-fork PR whose frozen note is `blocked` → `frozen-retry`: `L.blocked` removed from the three cards, note cleared, `addLabels(pr, [L.checks])`, comment `say("C'est noté : je relance l'étape, avec de nouveau 3 essais.")`, `outputs.checks = 'true'`, `outputs.pr`. Any other message on such a card keeps today's path.
- `reportLost`: a `checks` job ended `failure` whose `frozenCause` is `disk` or `server` is **not** reported as red (no agent sent on a full disk): `continue`, left to the frozen rule. The 09/12 case.
- `relay.yml`, checks job: first step `Disk space (dev server)`, `if: runner.environment == 'self-hosted'`, fails when the workspace has less than 1 GB free (`df -Pk . | awk 'NR==2 { exit ($4 < 1048576) }'`). No new action, no new permission.
- World: `lost` = `report-failed` → `checks` job `failure` with step `{ name: DISK_STEP, conclusion: 'failure' }`, `report` job `failure` without calling `relay.report`.

- [ ] **Step 1: failing tests** (the three scenarios the spec asks for, each to the block):
  - « a failed report: 3 relaunches, then blocked on the full disk »: `lost` always `report-failed`; `await w.wait(60)` → exactly 3 `checksFor` dispatches, issue has `L.blocked`, PR has no `L.checks`, the block comment contains `le disque du serveur de dev est plein`, no `CHECKS_FAILED_MARKER` comment, no `fix-checks` in `w.stages()`, `w.alerts.length === 1`.
  - « a label with no run: … blocked, GitHub n'a pas lancé la tâche »; « a vanished run: … blocked, le serveur de dev ne répond plus ».
  - « blocked, nothing starts by itself any more »: `await w.wait(120)` more → still 3 dispatches, still one alert.
  - « réessaie gives three tries again »: `w.owner.say(issue, 'réessaie')` with `lost` now `null` → merged; with `lost` still failing → 3 more dispatches then blocked again.
  - « réessaie on a card that is not frozen-blocked changes nothing here » (Review Focus 4).
  - « two cards blocked by the same cause ring once, with "2 cartes touchées" »; « a relaunch alone rings nothing ».
  - `test/relay-workflow.test.mjs`: the checks job's first step is named exactly `DISK_STEP` and only runs on self-hosted.
- [ ] **Step 2–4:** fail, implement, `npm test` green (`test/vouvoiement.test.mjs`, `test/job-families.test.mjs`, `test/workflow-pins.test.mjs` included).
- [ ] **Step 5:** commit `feat(relay): a stage frozen three times blocks its card with the cause (#754)`.

**Rules:** no project name on another project's card nor in a public file; a relay step survives one failed call (note first, then writes found again from GitHub); job families (the checks job stays a code job: no key, no write right); pinned actions.

---

### Task 4: preview check, live-site check, agent launch that never started — **séquentielle (après la tâche 3)**

**Files:** Modify `scripts/lib/watch.mjs`, `scripts/relay/watch.mjs` (`retryLostChecks`), `scripts/relay/frozen.mjs`, `test/relay-frozen.test.mjs`, `test/watch.test.mjs`, `test/relay-watch.test.mjs` (the 90 min / 2 h expectations), `test/sim/world.mjs`.

- `lib/watch.mjs`: `WATCH_LOST_MS` and `WATCH_MAX_TRIES` are removed; `watchStep(state, { now, running, lastEventAt })` delegates to `frozenStep` (sha = `state.sha ?? state.check?.sha`).
- `retryLostChecks` keeps its two loops and guards (fork, labels, closed, sha) and uses `stageRunning('preview' | 'production', …)` and the same four actions as Task 2, with the watch note as the counter (`{ ...st, tries, at, started, cause }`): note **before** the dispatch (today it is after). `block` replaces the two « goes on without it » endings: preview → `blockFrozen` with stage name `Vérification de l'aperçu` (the PR's step labels saved in `labels`, removed, restored by « réessaie »); live site → `L.blocked` on the release card, stage name `Vérification du site en ligne`, `pr` null. « réessaie » (`frozenBlocked` also reads a blocked watch note): fresh note `tries: 0`, labels restored, then the same dispatch (`previewCheck` / `prodCheck: st.check` — never a deploy).
- Agent launch never started (`kind: 'launch'`): PR with `L.fixing` and `L.running`, lock taken at least `FROZEN_MS` ago (`ctx.lockStart`), **no** sign of life since (`ctx.lastAlive([pr, issue], start) === 0`), no commit on the PR since the lock, `stageRunning('launch', …)` false. Skipped while `(await ctx.planPause()).active` (no try counted, never blocked). Relaunch: `L.running` removed from the PR and its issue, then `ctx.launch({ stage, issue, pr, extra: { ...extra, relaunch: true }, quiet: true })` with no `then` (the labels already moved); `stage` = `update-branch` when the newest of the PR's `UPDATE_BRANCH_MARKER` (for this sha) / `CHECKS_FAILED_MARKER` comments is the former, else `fix-checks` with `extra.checksRun` read from that comment's `actions/runs/<id>` link. `launch` returning `false` (saved for a passing failure, or held) leaves `started: false`: `retryLaunches` owns it from there, and the frozen pass skips a card with `L.relaunch`. Block: stage name `Lancement de l'agent`, `L.fixing` and `L.running` removed.

- [ ] **Step 1: failing tests:** « a preview check with no report starts again after 10 minutes, not 90 » (and is not restarted while its `preview-open` job is queued); « a live-site check … after 10 minutes, with `prodCheck` only: no deployment asked »; each « blocked after 3 tries » and « réessaie restarts the check only »; « an agent launch with no sign of life after 10 minutes is started again, once per pass »; « an agent with a sign of life is left alone »; « during the plan pause a launch is neither restarted nor blocked, checks are »; `test/watch.test.mjs` rewritten for the new `watchStep`.
- [ ] **Step 2–4:** fail, implement, `npm test` green (`test/relay-plan-limit.test.mjs`, `test/relay-launches.test.mjs`, `test/relay-delivery.test.mjs` unchanged).
- [ ] **Step 5:** commit `feat(relay): previews, live checks and agent launches follow the frozen rule (#754)`.

**Rules:** a relay step survives one failed call (`inPlace` once the agent is started); trusted authors only (a fork PR's watch note is never read).

---

### Task 5: every event wakes its project's guard; the three scenarios in the chaos test — **séquentielle (après la tâche 4)**

**Files:** Modify `scripts/relay/events.mjs` (`handleOne`, `wakeGuard`), `scripts/relay/watch.mjs` (`heal`), `test/relay-chaos.test.mjs`, `test/sim/world.mjs`, `test/relay-events.test.mjs`.

- New constant `GUARD_EVERY_MS = 5 * 60_000`, exported from `scripts/relay/events.mjs`.
- `heal` starts with `gh.setState?.('guard', { at: now() })` (failure logged, never fatal).
- `handleOne`, for an outermost event that is not `dispatch`, `preview-check`, `prod-check` nor `tick`: `wakeGuard()` — reads `gh.getState('guard')`; when `now() - (at || 0) >= GUARD_EVERY_MS`: `setState('guard', { at: now() })` then `dispatch(PROJECT_WORKFLOW, ref, { payload: '{"tick":true}' })`. In its own run, so the owner's answer is never slowed; never throws. A stranger's event returns before it (`strangerMessage`), so it wakes nothing.
- World: `getState`/`setState` always available (not only with `hunt`).
- Chaos: three passages added to `PASSAGES`, each `lost` forever and played to the block (`await w.wait(60)` inside `run`): « a failed report, relaunched three times then blocked », « a checks label with no run, … », « a vanished run, … ». `endState` also carries, per PR, `tries=<n> blocked=<bool>` from its note, and `alerts: <w.alerts.length>`: with any single call failing once, the card must end blocked with **3** tries and **1** alert, as without the failure.

- [ ] **Step 1: failing tests:** `test/relay-events.test.mjs`: « an owner's message dispatches one tick when the guard last ran 5 minutes ago or more », « not before », « two messages in the same minute dispatch one tick », « a stranger's comment dispatches none », « a failed state read is logged and the event still handled ». Chaos passages added.
- [ ] **Step 2–4:** fail, implement, `npm test` green. If the chaos file gets slow, shorten the passages' world (one bug card, `autoPick: false`), never the « every call fails once » loop.
- [ ] **Step 5:** commit `feat(relay): an event wakes its project's guard; frozen stages under chaos (#754)`.

**Rules:** chaos test (each GitHub call failing once); stranger's events start nothing (`test/relay-trust.test.mjs` stays green: no GitHub call for them).

---

### Task 6: the factory's wake-up workflow — **parallélisable**

**Files:** Create `.github/workflows/wake.yml`, `scripts/wake.mjs`, `test/wake.test.mjs`. Modify `scripts/runners.mjs` (export `keyClient`, nothing else).

**Produces:** workflow file name `wake.yml`, workflow name `Réveil régulier`, trigger `workflow_dispatch` only (Task 7 calls it, Task 9 reads its runs).

- `wake.yml`: `permissions: actions: write` only; `concurrency: { group: factory-wake, cancel-in-progress: false }`; one job `wake`, `runs-on: ubuntu-24.04`, `timeout-minutes: 4`; checkout and setup-node pinned on the same 40-character commits as `runners.yml`; `run: node scripts/wake.mjs` with `GITHUB_TOKEN: ${{ github.token }}` and `FACTORY_RUNNERS_TOKEN: ${{ secrets.FACTORY_RUNNERS_TOKEN }}`. No `id-token`. The wake key itself never appears in the factory's workflows except in the Pages deploy (Task 7).
- `scripts/wake.mjs`: `export async function wakeAll({ keyApi, own, now, log }) -> { woken, skipped, failed }`. For each repository of `keyApi.repos()` (already paginated): read `/repos/{r}/actions/workflows/factory.yml/runs?event=schedule&per_page=1 // one page: only the newest scheduled run is read`; a 404 → not a factory project, skipped silently; a scheduled run created less than 4 minutes ago → skipped (GitHub's own tick just ran); else `POST …/factory.yml/dispatches { ref: repo.default_branch, inputs: { payload: '{"tick":true}' } }`. Then the factory itself with `own` (its `GITHUB_TOKEN`), unless the key already listed it. One project failing never stops the others. Without `FACTORY_RUNNERS_TOKEN`: only the factory is woken, and the log says so.
- Logs (public repository): a project is `repoKey(String(repo.id))` and an error is its HTTP status only, exactly like `scripts/runners.mjs` (`status(e)`); never a name, never GitHub's error text.

- [ ] **Step 1: failing tests** `test/wake.test.mjs`: « every factory project gets one tick dispatch on its default branch »; « a project whose scheduled tick ran 3 minutes ago is skipped, 5 minutes ago is woken »; « a repository without factory.yml is skipped »; « one project answering 403 does not stop the others, and no line of the log holds a project name » (Review Focus 5); « without the runners key only the factory is woken »; workflow text: trigger is `workflow_dispatch` alone, `permissions` is exactly `actions: write`, no `id-token`, `runs-on: ubuntu-24.04`.
- [ ] **Step 2–4:** fail, implement, `npm test` green (`test/workflow-pins.test.mjs`, `test/job-families.test.mjs`, `test/github-lists.test.mjs`, `test/workflow-test-scope.test.mjs`, `test/runners.test.mjs`).
- [ ] **Step 5:** commit `feat(wake): the factory wakes every project's guard on request (#754)`.

**Rules:** no project name in a public place (hash key); pinned actions; job families (a key job on GitHub's machines only); pagination; no `id-token`.

---

### Task 7: the Modal side and the wake key — **parallélisable**

**Files:** Create `server/chat/wake_core.py`, `server/chat/wake.py`, `server/chat/test_wake.py`, `docs/cle-de-reveil.md`, `test/wake-modal.test.mjs`. Modify `.github/workflows/pages.yml` (step « Chat server »).

- `wake_core.py` (standard library only): `wake_request(token: str, repo: str) -> urllib.request.Request` (POST `https://api.github.com/repos/{repo}/actions/workflows/wake.yml/dispatches`, body `{"ref":"main"}`, `Authorization: Bearer`), and `wake(token, repo, opener=urllib.request.urlopen) -> int` (HTTP status; `0` without a token; an `HTTPError`/`URLError` is caught and returns its status or `-1`; never raises, never prints the token nor the response body).
- `wake.py`: a **separate** Modal app `factory-wake`: `@app.function(schedule=modal.Period(minutes=5), secrets=[modal.Secret.from_name("factory-wake")], timeout=30, image=debian_slim + add_local_python_source("wake_core"))` calling `wake(os.environ.get("FACTORY_WAKE_TOKEN", ""), os.environ["FACTORY_REPO"])` and printing the status only. The image has no Claude CLI and no repository volume.
- The key is never given to the chat agent: it lives in its own Modal secret (`factory-wake`), attached only to this function of this other app; `app.py` (`factory-chat`) and `service.py` are **not** modified and never read `FACTORY_WAKE_TOKEN`.
- `pages.yml`, same step, after `modal deploy app.py`, with `FACTORY_WAKE_TOKEN: ${{ secrets.FACTORY_WAKE_TOKEN }}` in the step's `env`: set → `modal secret create factory-wake "FACTORY_WAKE_TOKEN=$FACTORY_WAKE_TOKEN" "FACTORY_REPO=$GITHUB_REPOSITORY" --force > /dev/null && modal deploy wake.py`; empty → `modal app stop factory-wake || true` and `::notice::Regular wake-up not deployed: FACTORY_WAKE_TOKEN is missing.`
- `docs/cle-de-reveil.md` (French, « vous », the text the owner is given at delivery):
  1. Ouvrir <https://github.com/settings/personal-access-tokens/new>. Nom : `factory réveil`. Expiration : 1 an.
  2. « Repository access » : « Only select repositories », cocher **seulement** `factory`.
  3. « Repository permissions » : **Actions : Read and write**. Rien d'autre (« Metadata » se coche seule).
  4. « Generate token », copier la clé.
  5. Ouvrir la page des secrets du dépôt `factory` (Settings → Secrets and variables → Actions), « New repository secret », nom `FACTORY_WAKE_TOKEN`, coller.
  6. Onglet Actions → « Panneau » → « Run workflow ». Cinq minutes plus tard, « Réveil régulier » apparaît dans la liste, puis toutes les 5 minutes.
  7. Pour que le réveil atteigne un projet, ce projet doit être coché dans la clé `factory runners` (docs/serveur-de-dev.md) ; sinon il garde ses deux autres réveils.
  Plus one paragraph: what the key can and cannot do, and how to revoke it.

- [ ] **Step 1: failing tests:** `test_wake.py` (unittest, found by `test/chat-server.test.mjs`'s discover): URL, method, body and header of `wake_request`; `wake('', repo) == 0` and no call; a 401, a 404 and a network error return a status and raise nothing (Review Focus 3); the token appears in no printed output. `test/wake-modal.test.mjs` (text guards): `wake.py` declares app `factory-wake` and secret `factory-wake` and a 5-minute period; `app.py` and `service.py` contain neither `FACTORY_WAKE_TOKEN` nor `factory-wake`; `pages.yml` passes `FACTORY_WAKE_TOKEN` to the « Chat server » step only and stops the app when it is empty; `docs/cle-de-reveil.md` names `Actions`, `FACTORY_WAKE_TOKEN` and says « seulement ».
- [ ] **Step 2–4:** fail, implement, `npm test` green.
- [ ] **Step 5:** commit `feat(wake): the chat server wakes the factory every 5 minutes (#754)`.

**Rules:** pinned actions (none added); no project name written anywhere by the wake-up; `test/key-runners-docs.test.mjs` and `test/vouvoiement.test.mjs` for the new doc.

---

### Task 8: the card says « Relancée automatiquement à … » — **séquentielle (après la tâche 1)** (shares no file with tasks 2–7 and 9)

**Files:** Modify `panel/screen-board.mjs` (`card`), `e2e/phone-widths.e2e.mjs` (one fixture card). Test: `test/panel-frozen-card.test.mjs` (new).

**Consumes:** `retriedState`, `frozenLine` from `panel/frozen.mjs`.

- In `card()`: `const retried = !running ? frozenLine(retriedState(c.body), undefined) : null;` shown only for a card in lane `working` or column `release`. When set, the `eta` paragraph shows `retried` instead of `timeLine(e)` (so never « Plus long que prévu · … »), still with `data-time`; on a `release` card (no eta today) the paragraph is added. The status line (« Contrôles automatiques en cours ») is unchanged. No module-level state is added.
- The relay clears the note as soon as the stage reports (Task 2), and a note is only a relaunch for the head it names: once the card leaves the step or is blocked, `retriedState` gives `null`.

- [ ] **Step 1: failing tests:** card with a PR body carrying `{ kind: 'checks', tries: 2, at: … }` → its eta text is `Relancée automatiquement à 21h43 (essai 2 sur 3)` (time zone fixed in the test) and does not contain `Plus long que prévu`; `tries: 0` or `blocked: true` → today's line; a running card → today's line; a release card with a watch note `tries: 1` → the line. e2e fixture: one such card, checked from 320 to 390 px by the existing journey (no side scroll, text not cut).
- [ ] **Step 2–4:** fail, implement, `npm test` green (`test/panel-session.test.mjs`, `test/panel-after-await.test.mjs`, `test/phone-widths.test.mjs`); run the phone-widths e2e.
- [ ] **Step 5:** commit `feat(panel): a relaunched stage says so on its card (#754)`.

**Rules:** phone layout from 320 to 390 px; panel memory in `onReset` (none added); after-await rule (no new async action).

---

### Task 9: the panel says when the regular wake-up is missing — **parallélisable**

**Files:** Create `panel/wake.mjs`, `test/panel-wake.test.mjs`. Modify `panel/screen-general.mjs`.

- `panel/wake.mjs`: `WAKE_STALE_MS = 20 * 60_000`; `WAKE_GUIDE_URL = 'https://github.com/phoibe/factory/blob/main/docs/cle-de-reveil.md'`; `async readWake(api) -> { at: number|null }` (`/repos/${FACTORY_REPO}/actions/workflows/wake.yml/runs?per_page=1 // one page: only the newest run is read`, through `api()` of `panel/github.mjs`; a 404 → `{ at: null }`); `wakeLine({ at, now }) -> null | string`: `null` when a run is younger than `WAKE_STALE_MS`, else `Réveil régulier absent : la clé de réveil n'est pas créée, ou ne marche plus. Vos demandes restent surveillées par les deux autres réveils, qui sautent parfois.`
- `screen-general.mjs`: when the screen opens, the line and a link « Créer la clé de réveil ↗ » (`WAKE_GUIDE_URL`) are shown under the machine setting when `wakeLine` is not null. The session is kept in a variable before the `await` and compared after it; the value read lives in the file's existing state object, cleared in its `onReset` block.

- [ ] **Step 1: failing tests:** `wakeLine` (19 min → null, 20 min → the sentence, `at: null` → the sentence); `readWake` asks exactly that address and survives a 404 and a 401; the screen's source resets the value in `onReset` and re-checks the session after the await (the two guard tests cover it once the code exists).
- [ ] **Step 2–4:** fail, implement, `npm test` green (`test/panel-session.test.mjs`, `test/panel-after-await.test.mjs`, `test/panel-lib.test.mjs`, `test/github-lists.test.mjs`); phone-widths e2e for « Réglages généraux ».
- [ ] **Step 5:** commit `feat(panel): the general settings say when the regular wake-up is missing (#754)`.

**Rules:** after-await; `onReset`; the token only goes to `https://api.github.com/` (address built from `API`/`FACTORY_REPO`, never received); phone layout 320–390 px; one page said on the line.

---

## Order

Parallel from the start: **1, 6, 7, 9**. Then **2 → 3 → 4 → 5** in sequence (same relay files and the same sim world), and **8** as soon as 1 is done (alone on `panel/screen-board.mjs`).

## Self-check before the PR (spec « Critères d'acceptation »)

1, 2 ↔ Tasks 2–3 scenarios; 3 ↔ Task 3; 4 ↔ Task 3 « réessaie »; 5 ↔ Task 2 « queued »; 6, 7 ↔ Task 3 alerts; 8 ↔ Tasks 6–7 (real check after the key exists); 9 ↔ Task 5; 10 ↔ Task 4; 11 ↔ Task 5 chaos; card text ↔ Tasks 1 and 8; missing key told ↔ Task 9 and `pages.yml` notice.

## To update at the end

- `STACK.md`: the Modal app `factory-wake` and the secret `FACTORY_WAKE_TOKEN`. `README.md`: one line pointing to `docs/cle-de-reveil.md`. `GLOSSARY.md`, ADR 0055/0056: already written.
- End-of-build message to the owner: the seven steps of `docs/cle-de-reveil.md`, and the three limits below in plain words.

## Risks and choices to confirm in review

1. **Preview and live-site checks now block after 3 tries** instead of going on without the check (recette with the known preview, release ended « en ligne, non vérifiée »). It is what the spec says for every machine stage, but it is a behaviour change on two paths that used to end by themselves.
2. **The wake key can do more than wake**: a fine-grained key with « Actions: write » on the factory can dispatch any of its workflows (including `factory.yml` with a payload) and cancel runs. GitHub offers nothing narrower. Mitigation: its own Modal secret and app, never in the chat function. For the security review.
3. **One alert per outage is per project**: a dead dev server that blocks cards in three projects rings three times (once per project). A single ring would need a place every project can write to, i.e. a cross-project key, which ADR 0055 rules out.
4. **A project the `factory runners` key does not see** (public ones, new ones not ticked) is not reached by the regular wake-up; it keeps GitHub's tick and the event wake-up. Said in the doc and at delivery.
5. **Cost**: a tick per project every 5 minutes really happens now (GitHub skipped most of them): about 288 short `decide` runs a day per project, billed on private projects that are not on the key runners.
6. **Agent launch never started** relies on the sign of life (`alive.mjs`, silent on failure): an agent that works but could not write its first sign of life within 10 minutes would get a second agent. Guarded by « no commit since the lock » and limited to `fix-checks` / `update-branch`; say so in review, or raise the bar for this kind only.
7. **`gh.checkRuns` on private projects**: the `decide` job has no `checks: read` right and the projects' own `factory.yml` cannot be changed from here, so today's `reportLost` / `checksRunning` may read nothing on a private project (errors are swallowed). The new code reads the Actions API only; moving those two to `commitJobs` is a small follow-up worth a request.
8. **Chaos test duration**: three passages of 60 simulated minutes multiply the replays; keep their worlds minimal.
