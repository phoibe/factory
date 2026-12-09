# Contrôle instable relancé une fois, contrôles sur le mélange (#706) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. TDD: failing test first, every task.

**Goal:** a red check is re-run once on the same commit before any fix (green on retry = « instable »: the request goes on, a bug issue is opened), and checks run on the PR merged with its target branch, re-run before the merge when that branch moved.

**Architecture:** `scripts/checks.mjs` gets a second mode (`--retry <file>`) that re-runs only the red checks of a first pass saved with `--results <file>`; `relay.yml` runs it as a second step with its own time limit, after merging the target branch into the checkout. The checks job hands four new facts to the report job (`flaky`, `timedout`, `base`, `conflict`); `report()` (`scripts/relay/events.mjs`) announces unstable checks and notes on the PR which target commit was checked; `mergePr()` (`scripts/relay/delivery.mjs`) compares that note with the target's tip and asks for new checks instead of merging when it moved.

**Tech Stack:** Node ESM without dependency, `node --test` (`npm test`), GitHub Actions YAML read as text by the tests.

**Spec:** issue #706, last `<!-- factory-spec -->` comment (`node .factory/scripts/thread.mjs 706`); `docs/adr/0042-…`, `docs/adr/0043-…`; `GLOSSARY.md` (« Contrôles automatiques »).

## How it works today (read before coding)

- `relay.yml` job `checks`: checks out `refs/pull/<n>/head`, runs `checks.mjs . --config … --base refs/factory/base` under the job's `timeout-minutes` (= `checksMinutes`). Outputs `sha`, `started`, `transient`.
- Job `report` → `relay.mjs report` → `report()` in `scripts/relay/events.mjs:556`. Job result `cancelled` + elapsed ≥ `checksTimeoutMs` = time limit. `transient` → `onOutage` (no agent, no attempt). Red → `fix-checks` with `CHECKS_FAILED_MARKER`; « tentative N » = number of comments carrying that marker since the last `CHECKS_RESET_MARKER`.
- Merge: `mergePr(prNumber, sha)` in `scripts/relay/delivery.mjs:48`, called by `report()` (green) and by the owner's « ok » (`case 'merge'`, `events.mjs:486`). Target = `preprod` on approval, else the default branch.
- Checks are (re)started from the relay by `gh.dispatch(PROJECT_WORKFLOW, def, { payload: JSON.stringify({ checksFor: n }) })` after `gh.addLabels(n, [L.checks])` (see `delivery.mjs:618`).
- State kept on a PR lives in an HTML comment at the end of its body (`readOutage`/`writeOutage`, `scripts/lib/outage.mjs`).
- A factory-made card is taken only with `L.kept` (`labels.mjs:117`) and is started by `handle({ kind: 'issue', event: 'issues', action: 'opened', … })` (see `startRedo`, `delivery.mjs:451`).

## Decisions taken here

- **Two steps, not two jobs nor one process:** the retry is a second step of the same job (same checkout, same `node_modules`), each step with `timeout-minutes: checksMinutes`. The runner kills the whole process tree of a step that times out; a deadline inside `checks.mjs` would leave test servers running.
- **Time limit detected by absence:** `checks.mjs` writes `done=true` to `GITHUB_OUTPUT` whenever it ends by itself (`process.on('exit')`). A step that ran without `done` hit the limit → job output `timedout=true`. The job's own `timeout-minutes` becomes a backstop: `2 × checksMinutes + 10`.
- **What is re-run:** results with `status === 'fail'` that carry a `run` command (npm checks, audit, extra checks, the factory's own `node --test`). Never: `Fiche stack` (no `run`), `missing`, `skipped`, `elsewhere`, an outage (the process already exited with `transient`).
- **New status `flaky`:** counts as green in `verdict()`. Summary row: `| Tests | 🔁 instable : a échoué, puis est passé à la relance |`.
- **Mix made locally:** `git merge` of the PR's `base.ref` tip into the checked-out PR head (needs `fetch-depth: 0`). `sha` output stays the PR head. A merge conflict is neither red nor an outage: output `conflict=true`, the existing conflict guard (`unstickConflicts`) sends `update-branch`.
- **Note on the PR body:** `<!-- factory-checked {"sha":"<head>","base":"<target tip checked>","merging":true?} -->`. Written by `report()` on green checks that came with a `base`; `merging` is set by `mergePr` when it sends the PR back to checks and makes the next green report merge without asking the owner again. It only holds for the same head sha (a fix by the agent changes the sha: usual path again).
- **No note for this head (checks off, lost report replayed by the tick, PR checked before this version):** merged as today.
- **Unstable bug issue:** labels `[L.bug, L.kept]`, found again by a marker in its body among open issues labelled `L.bug`. Replays of the same report are recognised by a marker carrying the checks run id.
- **Where messages go:** the « instable » message on the PR (like every checks message); « Vu de nouveau… » on the bug issue.

## Global Constraints

- Edit `agent/` for instructions. Never `.factory/` nor `.claude/skills/` (regenerated by the sync commit after merge).
- No dependency. Code, comments, commits in English; owner texts in French with « vous », agent texts with « tu ». Use the glossary words: « contrôle instable », « relance », « panne passagère », « mélange »; never « flaky », « retry », « tentative » for the retry.
- Exact owner texts (spec):
  - `Le contrôle « <label> » a échoué puis est passé à la relance, sans que rien n'ait changé : il est instable. La demande continue normalement. J'ai ouvert la demande #<n> pour le rendre fiable.` + ` ([détail](https://github.com/<repo>/actions/runs/<runId>))`
  - `Une autre modification a été intégrée depuis les derniers contrôles : je les relance sur le nouveau mélange avant d'intégrer celle-ci. Rien à faire de votre côté.`
  - Issue title: `Rendre fiable le contrôle « <label> » : il échoue par moments`
  - Line added to an open one: `Vu de nouveau dans la demande #<n> ([détail](<url>)).`
- Unchanged: outage handling and its messages, time-limit messages, `mergeDocsPr`, the preview check, the live-site check, `stable.yml` and `test.yml` (they call `checks.mjs .` without `--results`: single pass as today).
- The retry and the extra round before a merge never add a `CHECKS_FAILED_MARKER` comment.
- Existing tests keep their assertions unless a task says otherwise.

## Review Focus

1. A run replaced by a newer one (job `cancelled`) during the retry step must still be « replaced », not « time limit »: `timedOut` only counts with `result === 'failure'` (test in Task 2).
2. The report replayed after a rate limit (same run id) must not open a second issue nor post the message twice (test in Task 2).
3. One check still red and another unstable: the agent is sent for the red one, the unstable one is still announced, without « La demande continue normalement. » (test in Task 2).
4. The target moves again during the extra round: another round, never a merge on an unchecked mix; and a `gh` without `getBranch`, or one that throws, merges as today (tests in Task 3).
5. A step that fails before the checks start (checkout, fetch) stays an outage, but a merge conflict or a red retry step must not be flagged `transient` (test in Task 4).

---

### Task 1: `checks.mjs` — retry pass, « instable » row, stack check on the PR's own head

**Marking: parallélisable**

**Files:**
- Modify: `scripts/checks.mjs`
- Test: `test/checks-retry.test.mjs` (create), `test/stack-check.test.mjs` (one test added)

**Interfaces — Produces:**
- `export const retryable = (results) => results.map((r, i) => (r.status === 'fail' && r.run ? i : -1)).filter((i) => i >= 0)`
- `export function retryPass(results, runOne)` → new array; for each retryable index, `runOne(result)` returns `'pass' | 'fail' | 'elsewhere'`; `'pass'` becomes `status: 'flaky'`, anything else is kept as returned.
- `export const flakyLabels = (results) => results.filter((r) => r.status === 'flaky').map((r) => r.label)`
- `stackFromGit(dir, baseRef, headRef = 'HEAD')`
- CLI: `checks.mjs <dir> [--config f] [--base ref] [--head ref] [--results file]` and `checks.mjs <dir> --retry file`.
  - With `--results`: every result (with its `run`) is written to the file as `{ results }`. If `retryable(results).length`, write `retry=true` to `GITHUB_OUTPUT`, write **no** step summary, exit 0. Otherwise as today.
  - With `--retry`: no install, no browser, no stack check. Re-run each retryable check inside the same `::group::` as the first pass, titled `<label> (relance)`; audit keeps its outage test (`transient=true`, exit 1). Then write the summary, `flaky=<toJobOutput(JSON.stringify(flakyLabels))>` (only when not empty; `scripts/lib/job-output.mjs`), `transient=server` when the verdict is `server`, exit like today on the merged results.
  - Both modes: `done=true` appended to `GITHUB_OUTPUT` on `process.on('exit')`.
  - The factory repository branch (`isFactoryRepo`) builds its result as `{ id: 'test', label: 'Tests', run: ['node', '--test'] }` and follows the same `--results` / `--retry` path.

- [ ] **Step 1: failing tests** in `test/checks-retry.test.mjs`:
  - `'only a red check that runs something is retried'`: `retryable([{label:'Fiche stack',status:'fail'},{label:'Tests',status:'fail',run:['x']},{label:'Lint',status:'missing'},{label:'Build',status:'elsewhere',run:['x']},{label:'Types',status:'pass',run:['x']}])` deep-equals `[1]`.
  - `'green on the retry is unstable, red again stays red'`: `retryPass` with a `runOne` returning `'pass'` for Tests and `'fail'` for Build → statuses `flaky` and `fail`; `runOne` called once per red check, never for the others.
  - `'an unstable check does not turn the checks red'`: `verdict([{status:'flaky'},{status:'pass'}]) === 'pass'`; with one `fail` → `'fail'`.
  - `'the table says « instable », neither ✅ nor ❌'`: `summary([{label:'Tests',status:'flaky'}])` matches `/\| Tests \| 🔁 instable/` and does not match `/[✅❌]/`.
  - `'command line: a test red once then green ends green, with the unstable check named'` (pattern of `test/checks.test.mjs:67`): temp project whose `package.json` `test` script fails when a marker file is absent and creates it (`node -e` one-liner), rules enabling only `test`. First run with `--results`: exit 0, output file has `retry=true` and `done=true`, the summary file is empty. Second run with `--retry`: exit 0, `fromJobOutput` of the `flaky=` line parses to `['Tests']`, summary matches `/instable/`.
  - `'command line: red twice stays red'`: script always failing → `--retry` exits 1, no `flaky=` line, summary has `❌`.
  - `'command line: without --results nothing is retried'`: same failing-once project, plain run exits 1 (today's behaviour).
  - In `test/stack-check.test.mjs` (git fixture at line 61): `'the stack check reads the PR\'s own head, not the mix'`: a commit on top of the PR head adds a library without the sheet; `stackFromGit(dir, base, <PR head ref>)` is `pass`, `stackFromGit(dir, base)` is `fail`.
- [ ] **Step 2:** `node --test test/checks-retry.test.mjs test/stack-check.test.mjs` → FAIL (exports missing).
- [ ] **Step 3:** implement in `scripts/checks.mjs`: the exports above; extract the per-check execution of `main()` into one local `runCheck(c)` used by both passes; `--head` passed to `stackFromGit`; update the usage comment at the top of the file.
- [ ] **Step 4:** `node --test test/checks-retry.test.mjs test/stack-check.test.mjs test/checks.test.mjs` → PASS.
- [ ] **Step 5:** commit `feat(checks): re-run a red check once and report it as unstable`.

### Task 2: relay — announce an unstable check, open or complete its bug issue

**Marking: parallélisable**

**Files:**
- Create: `scripts/lib/flaky.mjs`
- Modify: `scripts/relay/events.mjs` (`report`, lines 556-693)
- Test: `test/relay-flaky.test.mjs` (create; copy the `fakeGh`/`config`/`env` header of `test/relay-delivery.test.mjs`, add `createIssue` returning `{ number }` and pushing into `state.issues`)

**Interfaces — Produces:**
- `scripts/lib/flaky.mjs` (pure): `flakyTitle(label)`, `flakyIssueMark(label)` → `<!-- factory-flaky-check ${encodeURIComponent(label)} -->`, `flakySeenMark(runId, label)` → `<!-- factory-flaky-seen ${runId} ${encodeURIComponent(label)} -->`, `flakyIssueBody({ label, request, url })`, `flakySeenLine({ request, url })`, `flakyMessage({ label, issue, existing, opened, proceeds, url })`.
  - `flakyMessage`: first sentence always `Le contrôle « <label> » a échoué puis est passé à la relance, sans que rien n'ait changé : il est instable.`; then ` La demande continue normalement.` only when `proceeds`; then one of: ` J'ai ouvert la demande #<n> pour le rendre fiable.` (opened) / ` Je l'ai noté dans la demande #<n>, déjà ouverte pour le rendre fiable.` (existing) / ` Je n'ai pas pu ouvrir de demande pour le rendre fiable.` (failed); then ` ([détail](<url>))` when a url is known.
  - `flakyIssueBody`: starts with `AGENT_MARKER`, then `flakyIssueMark(label)`, then French text for the agent (« tu »): the check failed then passed on the retry with nothing changed, seen in request `#<request>`, link to the run, « trouve le test exact dans le détail de l'échec, rends-le fiable sans le désactiver ni le rendre moins strict ».
- `report({ …, flaky = [], timedOut: hitLimit = false })`:
  - `const timedOut = result === 'cancelled' || (result === 'failure' && hitLimit)`; the « replaced by a newer run » test on `cancelled` is unchanged.
  - New local `async function tellFlaky(pr, labels, { runId, proceeds })`, called once after the outage note is cleared (line 588) and before `fabrication`, when `flaky.length`: for each label, skip if a PR comment already holds `flakySeenMark(runId, label)`; look for an open issue (not a PR) labelled `L.bug` whose body holds `flakyIssueMark(label)` (`gh.listOpenIssues`); if found `gh.comment(found.number, say(flakySeenLine(…)))`, else `gh.createIssue(flakyTitle(label), flakyIssueBody(…), [L.bug, L.kept])` then `handle({ kind: 'issue', event: 'issues', action: 'opened', number, labels: [L.bug, L.kept], fromOwner: true, fromAgent: false, openedRecently: false })` in a `.catch` that only logs. Any error while finding/creating (except `isRateLimited`, rethrown) → message without number. Then `gh.comment(prNumber, flakySeenMark + '\n' + say(flakyMessage(…)))`. `request` = `prIssue(pr) || prNumber`; `proceeds` = `result === 'success'`.

- [ ] **Step 1: failing tests** in `test/relay-flaky.test.mjs` (each calls `createRelay(...).report(...)`):
  - `'an unstable check: no fix, no attempt counted, the message names it and a bug issue is opened'` (criterion 1): `report({ result: 'success', pr: 10, sha: 'abc', runId: '77', flaky: ['Tests'] })` → no routine call with stage `fix-checks`, no comment with `CHECKS_FAILED_MARKER`, one PR comment matching the exact spec sentence with `#<new number>` and `/actions/runs/77`, `createIssue` called with title `Rendre fiable le contrôle « Tests » : il échoue par moments` and labels `[L.bug, L.kept]`, and the card goes on (comment `Les contrôles automatiques sont tous verts` or a merge, as the fixture implies).
  - `'the same check unstable again while its issue is open: one more line, no second issue'` (criterion 2): state already holds the open bug issue (body with `flakyIssueMark('Tests')`) → no `createIssue`, a comment on that issue matching `/Vu de nouveau dans la demande #1 \(\[détail\]/`, PR message says `déjà ouverte`.
  - `'once that issue is closed, a new case opens a new one'`: same with `open: false` → `createIssue` called.
  - `'red twice: the agent is sent with « tentative 1 sur 3 », no bug issue'` (criterion 3): `report({ result: 'failure', flaky: [] })` → `fix-checks`, no `createIssue`.
  - `'one still red, one unstable: the agent fixes, the unstable one is still announced'`: `result: 'failure', flaky: ['Lint']` → `fix-checks` sent, issue opened for Lint, PR message without `La demande continue normalement`.
  - `'two unstable checks: one message and one issue each'`.
  - `'the issue cannot be opened: the request goes on and the message has no number'`: `createIssue` throws → message matches `/Je n'ai pas pu ouvrir de demande/`, no `#\d+ pour le rendre fiable`, the card still goes on.
  - `'a replayed report (same run) says nothing twice'`: PR comments already hold `flakySeenMark('77','Tests')` → no `createIssue`, no new flaky comment.
  - `'the time limit reported by the checks job is said as such'`: `report({ result: 'failure', timedOut: true, … })` → comment matches `/dépassé la durée maximale réglée dans Paramètres \(30 min\)/`, stage `fix-checks`.
  - `'a cancelled run that says it hit the limit but stopped early is still a replaced run'`: `report({ result: 'cancelled', timedOut: true, started: now/1000 - 300 })` → nothing sent.
  - `'an outage ignores the unstable list'` (criterion 4): `result: 'failure', transient: true, flaky: ['Tests']` → outage path only (no `createIssue`, no `fix-checks`).
- [ ] **Step 2:** `node --test test/relay-flaky.test.mjs` → FAIL.
- [ ] **Step 3:** implement `scripts/lib/flaky.mjs` and the `report()` changes above.
- [ ] **Step 4:** `node --test test/relay-flaky.test.mjs test/relay.test.mjs test/vouvoiement.test.mjs test/issue-language.test.mjs` → PASS.
- [ ] **Step 5:** commit `feat(relay): an unstable check is announced and gets its own bug issue`.

### Task 3: relay — note the checked mix, re-check before merging when the target moved

**Marking: séquentielle (après la tâche 2)** — same function `report()` in `scripts/relay/events.mjs`.

**Files:**
- Create: `scripts/lib/checked.mjs`
- Modify: `scripts/relay/events.mjs` (`report`), `scripts/relay/delivery.mjs` (`mergePr`, lines 48-76)
- Test: `test/relay-mix.test.mjs` (create; same `fakeGh` header, plus `getBranch: async (name) => ({ object: { sha: state.tips[name] } })` and `merge` recording `['merge', n]`)

**Interfaces — Produces:**
- `scripts/lib/checked.mjs` (pure, same shape as `readOutage`/`writeOutage`): `CHECKED_MARKER = '<!-- factory-checked'`, `readChecked(body)` → `{ sha, base, merging? } | null`, `writeChecked(body, state | null)`.
- `MIX_MOVED = "Une autre modification a été intégrée depuis les derniers contrôles : je les relance sur le nouveau mélange avant d'intégrer celle-ci. Rien à faire de votre côté."` exported from `scripts/lib/checked.mjs`.
- `report({ …, base = null, conflict = false })`:
  - `conflict` (checked right after the stale/fixing guards, before `timedOut`): log, `await ctx.unstickConflicts()`, return. No comment of its own, no `CHECKS_FAILED_MARKER`.
  - On `result === 'success' && base && sha`: write `writeChecked(pr.body, { sha, base, ...(prev?.merging && prev.sha === sha ? { merging: true } : {}) })` (keep the local `pr.body` in step, like the outage note).
  - Just before `if (next === 'merge')`: `if (result === 'success' && readChecked(pr.body)?.merging && readChecked(pr.body).sha === pr.head.sha) return mergePr(prNumber, pr.head.sha);`
  - A report without `base` (preview report, `visual-ok`, checks off) leaves the note untouched.
- `mergePr`: after the base-branch move and before `gh.merge`, when `!already && config.stages.checks`: `note = readChecked(pr.body)`, `tip = (await gh.getBranch?.(target).catch(() => null))?.object?.sha`. If `note && note.sha === (sha || pr.head.sha) && tip && note.base !== tip`: write the note with `merging: true`, remove `L.acceptance`, add `L.checks`, `gh.comment(prNumber, say(MIX_MOVED))`, `gh.dispatch(PROJECT_WORKFLOW, def, { payload: JSON.stringify({ checksFor: prNumber }) })`, log, `return` (no merge, no `dequeue`).

- [ ] **Step 1: failing tests** in `test/relay-mix.test.mjs`:
  - `'the note round-trips and is removed'` (`readChecked`/`writeChecked`, body text before it kept, a second write replaces the first).
  - `'green checks note which version they ran on'`: `report({ result: 'success', pr: 10, sha: 'abc', base: 'm1' })` → PR body holds `{ sha: 'abc', base: 'm1' }`.
  - `'nothing else was merged: merged at once, no extra round'` (criterion 7): bug PR, `tips.main = 'm1'`, report with `base: 'm1'` → `merge` called, no dispatch.
  - `'another change was merged since the green checks: not merged, checks start again with the message'` (criteria 5-6): PR body noted `{ sha:'abc', base:'m1' }`, `tips.main = 'm2'`, owner's « ok » path (`handle` of an `issue_comment` « ok » on a PR labelled `L.acceptance`, or directly the `merge` action as `test/relay.test.mjs` does) → no `merge`, comment equal to `MIX_MOVED`, `L.checks` added, `L.acceptance` removed, dispatch payload `{ checksFor: 10 }`, note now `merging: true`, no `CHECKS_FAILED_MARKER`.
  - `'green on the new mix: merged without asking the owner again'` (criterion 6): feature PR (acceptance on, previews present), note `{ sha:'abc', base:'m1', merging:true }`, `tips.main='m2'`, `report({ result:'success', sha:'abc', base:'m2' })` → `merge` called, no « Répondez « ok » » comment, `L.acceptance` not added.
  - `'red on the new mix: the usual red path'` (criterion 5): same note, `report({ result: 'failure', … })` → `fix-checks`, « tentative 1 sur 3 ».
  - `'the version moved again during the extra round: one more round'`: note merging, `report` green with `base:'m2'` while `tips.main='m3'` → no merge, second `MIX_MOVED`, dispatch.
  - `'on approval the version compared is preprod'`: `config.production: 'approval'` (see how `test/relay.test.mjs` sets approval mode), `tips.preprod` moved, `tips.main` equal to the note → re-check.
  - `'the agent pushed since the note: merged as today'`: note sha ≠ head sha → `merge`.
  - `'no note, or no way to read the branch: merged as today'`: without note; and with `getBranch` throwing.
  - `'a mix in conflict sends the branch update, never a fix attempt'`: PR `mergeable_state: 'dirty'`, labelled `L.checks`, `report({ result:'failure', conflict:true })` → stage `update-branch`, no `CHECKS_FAILED_MARKER`.
  - `'a docs-only PR is merged without looking at the note'`: `mergeDocsPr` path unchanged (one assertion: `merge` called, no dispatch).
- [ ] **Step 2:** `node --test test/relay-mix.test.mjs` → FAIL.
- [ ] **Step 3:** implement `scripts/lib/checked.mjs`, then `report()` and `mergePr()` as above (`events.mjs` reaches `unstickConflicts` through `ctx`, like its other cross-part calls at lines 100-110).
- [ ] **Step 4:** `node --test test/relay-mix.test.mjs test/relay-flaky.test.mjs test/relay.test.mjs test/relay-delivery.test.mjs test/rehearsal.test.mjs` → PASS.
- [ ] **Step 5:** commit `feat(relay): checks are noted with the version they ran on and redone when it moved before the merge`.

### Task 4: workflow wiring — mix step, retry step, per-pass time limit, new report arguments

**Marking: séquentielle (après les tâches 1, 2 et 3)**

**Files:**
- Modify: `.github/workflows/relay.yml` (jobs `decide` outputs, `checks`, `report`), `scripts/relay.mjs` (`report` command, final `writeOutputs`), `scripts/relay/shared.mjs` (`checksTimeoutMs`, `OUTAGE_LOST_MS`), `test/sim/world.mjs` (pass `base`)
- Test: `test/relay-workflow.test.mjs`, `test/relay-cli.test.mjs`, `test/relay.test.mjs` (only the three « cancelled » tests at lines 760-790, whose `started` offsets follow the new backstop), `test/rehearsal.test.mjs` (one scenario)

**Interfaces — Consumes:** Task 1 CLI (`--results`, `--retry`, `--head`, outputs `retry`, `flaky`, `done`); Task 2/3 `report({ flaky, timedOut, base, conflict })`.

**Interfaces — Produces:**
- `shared.mjs`: `export const checksJobMinutes = (minutes) => 2 * (Number(minutes) || 30) + 10;` `checksTimeoutMs = (minutes) => (checksJobMinutes(minutes) - 2) * 60_000`; `OUTAGE_LOST_MS = 80 * 60_000` (longer than the default backstop of 70 min).
- `relay.mjs`: output `checksJobMinutes: String(checksJobMinutes(config.checksMinutes))` beside `checksMinutes`; `report` command passes `flaky: JSON.parse(fromJobOutput(arg('flaky')) || '[]')` (an unreadable value → `[]`), `timedOut: arg('timed-out') === 'true'`, `base: arg('base') || null`, `conflict: arg('conflict') === 'true'`.
- `relay.yml`, job `checks`:
  - `timeout-minutes: ${{ fromJSON(needs.decide.outputs.checksJobMinutes || '70') }}`; job outputs add `flaky: ${{ steps.retry.outputs.flaky }}`, `timedout: ${{ steps.limit.outputs.timedout }}`, `base: ${{ steps.mix.outputs.base }}`, `conflict: ${{ steps.mix.outputs.conflict }}`; `transient` also reads `steps.retry.outputs.transient`.
  - first checkout gets `fetch-depth: 0`.
  - new step `id: mix`, name `Mix with the current version`, after « Merge base for the stack sheet check » and before the factory checkout (env `GH_TOKEN`, `PR`; no `${{ }}` inside `run`):
    ```bash
    branch=$(gh api "repos/$GITHUB_REPOSITORY/pulls/$PR" --jq .base.ref)
    git update-ref refs/factory/head HEAD
    git fetch -q origin "$branch"
    echo "base=$(git rev-parse FETCH_HEAD)" >> "$GITHUB_OUTPUT"
    if ! git -c user.name=factory -c user.email=factory@users.noreply.github.com merge -q --no-edit FETCH_HEAD; then
      echo "::error::La modification est en conflit avec la version du moment : le mélange est impossible."
      echo "conflict=true" >> "$GITHUB_OUTPUT"; exit 1
    fi
    ```
  - step `run`: `timeout-minutes: ${{ fromJSON(needs.decide.outputs.checksMinutes || '30') }}`, command gains `--head refs/factory/head --results "$RUNNER_TEMP/checks.json"`.
  - new step `id: retry`, name `Re-run the red checks once`, `if: steps.run.outputs.retry == 'true'`, same `timeout-minutes`, `run: node .factory-src/scripts/checks.mjs . --retry "$RUNNER_TEMP/checks.json"`.
  - new step `id: limit`: `if: always() && ((steps.run.outcome != 'skipped' && steps.run.outputs.done != 'true') || (steps.retry.outcome != 'skipped' && steps.retry.outputs.done != 'true'))`, `run: echo "timedout=true" >> "$GITHUB_OUTPUT"`.
  - step `outage` condition becomes `failure() && steps.run.outcome == 'skipped' && steps.mix.outputs.conflict != 'true'`.
  - job `decide` outputs add `checksJobMinutes`.
  - job `report`: env `FLAKY`, `TIMEDOUT`, `BASE`, `CONFLICT` from `needs.checks.outputs.*`; command gains `--flaky "$FLAKY" --timed-out "$TIMEDOUT" --base "$BASE" --conflict "$CONFLICT"`.
- `test/sim/world.mjs`: the world keeps a counter for the tip of the target (bumped by its `merge`), exposes it through `getBranch`, and passes `base: <tip when the checks ran>` to `report`.

- [ ] **Step 1: failing tests**
  - `test/relay-workflow.test.mjs`:
    - replace the assertion of `'the checks may run as long as the project allows…'`: the `run` and `retry` steps each carry `timeout-minutes: ${{ fromJSON(needs.decide.outputs.checksMinutes || '30') }}`, the job carries `checksJobMinutes || '70'`, and `decide` exports `checksJobMinutes`.
    - `'the checks run on the change mixed with its target branch'`: `fetch-depth: 0`; the `mix` step reads `.base.ref`, runs `git merge`, comes after `id: head` (so `sha` is the PR's own) and after the stack merge-base step; `run:` block without `${{`; the `run` step passes `--head refs/factory/head`.
    - `'a red check is re-run once in its own step'`: `--results "$RUNNER_TEMP/checks.json"`, then `if: steps.run.outputs.retry == 'true'` with `--retry "$RUNNER_TEMP/checks.json"`.
    - `'a conflict or a red retry is never taken for an outage'` (Review Focus 5): the `outage` step's `if` matches `steps.run.outcome == 'skipped'` and `steps.mix.outputs.conflict != 'true'`.
    - `'the report job receives what the checks found'`: `--flaky "$FLAKY" --timed-out "$TIMEDOUT" --base "$BASE" --conflict "$CONFLICT"` and the four env lines; the `checks` job keeps `contents: read` only.
  - `test/relay-cli.test.mjs`: `'decide writes the checks job backstop'` → output has `checksJobMinutes` = `70` with no config. `'report reads an unreadable --flaky as none'` (runs `report` with `--flaky garbage` against the stub: exit 0).
  - `test/relay.test.mjs` lines 760-790: a run cancelled at the backstop (`2 × checksMinutes + 10` minutes after `started`) is the time limit; cancelled earlier is « replaced ». Adjust the three `started` offsets (91 → 191 min for 90; 15 → 40 min for 15) and keep their assertions.
  - `test/rehearsal.test.mjs`: `'rehearsal: two features built together: the second is checked again on the mix, then goes live without a second « ok »'` (criterion 6), built like the scenario at line 113, asserting the `MIX_MOVED` comment on the second PR, both PRs merged, and one « ok » per PR.
- [ ] **Step 2:** `node --test test/relay-workflow.test.mjs test/relay-cli.test.mjs test/relay.test.mjs test/rehearsal.test.mjs` → the new tests FAIL.
- [ ] **Step 3:** implement the changes listed in Interfaces.
- [ ] **Step 4:** `npm test` → all PASS (also covers `test/job-output.test.mjs`, which forbids reading a hex output as JSON inside the YAML, and `test/outage.test.mjs`).
- [ ] **Step 5:** commit `feat(workflow): checks on the mix, one retry step with its own time limit`.

### Task 5: documentation for the agent and the repository

**Marking: parallélisable** (documents only; no file or test shared with tasks 1-4)

**Files:**
- Modify: `agent/stages/fix-checks.md`, `README.md` (« Comment ça marche »)
- Test: `test/flaky-docs.test.mjs` (create)
- Do not touch `.factory/stages/fix-checks.md` (generated from `agent/` by `scripts/sync.mjs`).

- [ ] **Step 1: failing test** `'the fix-checks stage says the check was red twice and ran on the mix'`: `agent/stages/fix-checks.md` matches `/relanc/`, `/deux fois/`, `/mélange/` and `/git merge origin\/\{\{base\}\}/`; and `render(text, { base: 'preprod' })` (from `scripts/sync.mjs`, as in `test/changelog-entry-rule.test.mjs`) contains `origin/preprod`.
- [ ] **Step 2:** `node --test test/flaky-docs.test.mjs` → FAIL.
- [ ] **Step 3:** in `agent/stages/fix-checks.md`, add to point 1 (French, « tu »): the factory already re-ran the red check once on the same commit, so it failed twice: treat it as a real failure, the log shows both passes (the second group is titled « (relance) »); the checks ran on the mélange of the PR with `{{base}}`, so to reproduce run `git fetch origin {{base}} && git merge origin/{{base}}` first, and when the failure only shows on the mélange, fix it in the PR after that merge. In `README.md`, add two bullets under « Comment ça marche »: a red check is re-run once (« contrôle instable », ADR 0042); checks run on the mélange and start again before the merge when the target moved (ADR 0043). `PRODUCT.md`, `agent/AGENT.md` and `defaults/factory.config.json` need no change (no new setting, no new label).
- [ ] **Step 4:** `node --test test/flaky-docs.test.mjs test/vouvoiement.test.mjs test/stack-neutral.test.mjs` → PASS.
- [ ] **Step 5:** commit `docs: unstable checks and checks on the mix, for the agent and the README`.

---

## Final verification (after Task 4)

- `npm test` green.
- Acceptance criterion 8 and the time-limit detection (`done` absent after a step timeout) cannot be proven by unit tests: they depend on the GitHub runner. After the merge, check on the factory's own next PR that the checks log shows the merge commit of the mix step, and note in the PR summary « Pas vérifié en vrai : la détection du dépassement de durée par étape ».

## Known risks

1. **Step timeout semantics on the runner** (how a timed-out step's outcome and outputs are reported) are assumed, not tested: the `limit` step is written to work whether the outcome is `failure` or `cancelled`, and `report()` only believes it with a job result `failure`. If the step is killed without the job failing, the worst case is today's red path without the « durée maximale » wording.
2. **`fetch-depth: 0`** makes the checkout slower on large repositories; needed for a real merge.
3. **A lost report replayed by the tick** (`reportLost`, `scripts/relay/watch.mjs:347`) knows neither `flaky` nor `base`: the unstable message is lost for that run and the PR is merged as today, without the moved-target comparison.
4. **Self-hosted runners**: the retry step relies on the workspace of the first step (same job, so same machine): fine, but leftover processes of a red first pass (a dev server still bound to a port) can make the retry red too; that only costs the old behaviour (agent sent).
5. **Job backstop doubles** (`2 × checksMinutes + 10`): a truly hung job holds a runner longer than before; and `OUTAGE_LOST_MS` grows to 80 min, so a lost outage retry is started again later than today.
6. The owner's approval is kept only while the PR's head commit is the one approved; after an agent fix on a red mix the usual path decides (recette again for a feature with a preview).
