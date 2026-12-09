# Tâches à clés sous un second compte du serveur de dev (#734) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task (tasks 1 to 4 can run at the same time, then 5 and 6). TDD: failing test first in every task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** on the dev server, every job that holds a factory key or a write right on the project (« tâche à clés ») runs under a second Unix account on dedicated key runners, never on a runner that runs project code; until a project has its key runners online, its key jobs run on GitHub-hosted machines.

**Architecture:** two runner pools per private project, told apart by label and by repository variable. Code jobs keep `FACTORY_RUNS_ON` (code account). Key jobs read a **new** variable `FACTORY_RUNS_ON_KEYS` (value `["factory-cles"]`), else GitHub-hosted: they have no path to `FACTORY_RUNS_ON`. The old `FACTORY_RUNS_ON_LIGHT` / `factory-leger` are no longer read by any workflow, so existing light runners (code account) get no job from the delivery on. The 15-minute check sets each variable from its own pool and flags a project « à sécuriser » in `status.json`; the panel reads that flag; `dev-server.sh` creates the key account, re-installs the light runners as key runners and proves the separation.

**Tech Stack:** GitHub Actions YAML (no YAML parser in the repo: regex on the text, as `test/relay-workflow.test.mjs` does), plain ES modules, bash (`scripts/dev-server.sh`, tested through the stubs of `test/fixtures/fake-dev-server/`), `node --test`, Playwright (`e2e/`, `a11y/`).

**Spec:** issue #734, last `<!-- factory-spec -->` comment (`node .factory/scripts/thread.mjs 734`), « Spec (version 1) », 8 acceptance criteria. Decision: `docs/adr/0048-les-taches-a-cles-tournent-sous-un-second-compte-du-serveur-de-dev.md`. Words: `GLOSSARY.md` (tâche à clés, tâche de code, compte du code, compte des clés, runner des clés, projet à sécuriser).

## Global Constraints

- Never edit `.factory/` nor `.claude/skills/` (generated): sources are in `agent/`, `scripts/`, `panel/`.
- Names shared by the tasks (each task hardcodes them; task 6 cross-checks them):
  - variable `FACTORY_RUNS_ON_KEYS`, label `factory-cles`, key account `factory-cles`;
  - legacy, only to clean up: variable `FACTORY_RUNS_ON_LIGHT`, label `factory-leger`;
  - `status.json` project entry: `keys: boolean` (key runners online and variable set), `toSecure: true` (present only for a « projet à sécuriser »); top level `secureNotified: true` once the one-time notification was sent. The `light` field disappears.
- Fail-safe direction: any doubt (variable absent, runners unreadable with a 4xx, key missing) sends key jobs to GitHub-hosted, never to a code runner.
- Owner-fixed texts, verbatim: « À sécuriser : relancez la commande d'installation sur le serveur », « Séparation vérifiée », « C'est prêt », « Rien à ajouter », « Serveur de dev : en ligne. », « Projet public : ses tâches tournent toujours sur les machines GitHub, gratuites pour lui. ». Every other text is free, in plain French, vouvoiement, no technical word on screen or in the terminal.
- Tests (robust-tests rule): no assertion on the wording of a message except the owner-fixed texts above; no sleep, no dependence on timing or dates; assert facts (which variable was written, which runner exists, exit code, a label, a count).
- The factory is public: the logs of `scripts/runners.mjs` and `status.json` name a project by its hash only (existing tests `the public logs never name a private project`, `the status written on the public branch never names a project` must stay green).
- « Pièges connus »: the list does not exist yet. It is created by task 1 as a `## Pièges connus` part at the end of the root `CLAUDE.md` (format of point 6 of « Chasse aux erreurs répétées » in `agent/stages/audit.md`). No earlier rule exists, so no known pitfall applies to the tasks beyond the constraints above. The rule says what to do, never how to exploit the flaw; same for commit messages and the PR summary.
- One commit per task. Do not push (the build stage does it).

## Review Focus

1. **Delivery with old light runners still registered**: a project whose `FACTORY_RUNS_ON_LIGHT` is still set and whose `factory-leger` runners are online must send its key jobs to GitHub-hosted at once, even before the 15-minute check runs (task 1: no workflow reads the old variable; task 2: the check deletes it and re-runs what waited on the old label).
2. **Second run of the install command**: the key account's folders live under `/home`, which `pick_user` scans for « an isolated account already in place »; it must never adopt `factory-cles` as the code account, and `ensure_runners` must never give `factory-dev` to a key runner (task 3).
3. **Only one family down**: key runners offline with code runners online (and the reverse) moves only that family's variable and cancels only runs waiting on that family's label (task 2).
4. **A light runner's folder was writable by the code account**: it is never moved nor chown'ed to the key account; the key runner is unpacked fresh from the administrator's archive cache, then the old one is unregistered and deleted (task 3).
5. **Warning never lost nor shown wrongly**: a project set to « machines GitHub », a public one, or one absent from the status shows no warning; a « à sécuriser » project whose server is off still shows the warning (task 4).

---

### Task 1: Job families in the workflows, their guard and the « Pièges connus » rule — parallélisable

**Files:**
- Create: `scripts/lib/job-families.mjs`, `test/job-families.test.mjs`
- Modify: `.github/workflows/relay.yml`, `.github/workflows/sync.yml`, `test/relay-workflow.test.mjs` (the two tests at lines 43-62), `CLAUDE.md` (new last part)

**Interfaces (produces):**
- `export const CODE_VAR = 'FACTORY_RUNS_ON'`, `export const KEYS_VAR = 'FACTORY_RUNS_ON_KEYS'`
- `export function workflowJobs(ymlText) -> [{ name, body, runsOn }]` — top-level jobs that have a `runs-on` (jobs that only `uses:` another workflow are skipped).
- `export function isKeyJob(body) -> boolean` — true when the job text references `secrets.`, or grants any `: write` permission (`id-token` included), or has no `permissions:` block (it would inherit the caller's).
- `export function isCodeJob(body) -> boolean` — true when the job runs `checks.mjs` or `smoke.mjs` (the two scripts that run project code).
- `export function familyProblems(ymlText) -> [{ job, rule }]` with `rule` one of:
  - `'key-on-code-runner'`: a key job whose `runs-on` is anything else than a literal GitHub-hosted image (`ubuntu-24.04`, `ubuntu-latest`) or exactly `${{ vars.FACTORY_RUNS_ON_KEYS && fromJSON(vars.FACTORY_RUNS_ON_KEYS) || '<hosted image>' }}` (strict allow-list: any other variable, label, matrix or expression is refused);
  - `'code-on-key-runner'`: a code job whose `runs-on` mentions `FACTORY_RUNS_ON_KEYS`;
  - `'code-with-keys'`: a job that is both a code job and a key job.

**Target organisation** (image `ubuntu-24.04` in `relay.yml`, `ubuntu-latest` in `sync.yml`):

| runs-on | jobs |
|---|---|
| `${{ vars.FACTORY_RUNS_ON_KEYS && fromJSON(vars.FACTORY_RUNS_ON_KEYS) \|\| '<image>' }}` | relay: `decide`, `relaunch-soon`, `release`, `report`, `preview-wait`, `preview`, `production-step`, `production`; sync: `sync` |
| `'ubuntu-24.04'` (literal) | relay: `agent` (the fallback agent: Claude key + project code, never on the server) |
| unchanged `${{ vars.FACTORY_RUNS_ON && fromJSON(vars.FACTORY_RUNS_ON) \|\| 'ubuntu-24.04' }}` | relay: `checks`, `preview-open`, `production-open`, `production-smoke` |

`preview-wait` is read-only and runs no project code: it stays with the short jobs (it was moved off the test runners on purpose, see its comment). `production-open` is read-only and may wait 35 min: it stays on the code runners so that it never holds a key runner.

- [ ] **Step 1: failing tests** in `test/job-families.test.mjs`:
  - `the old organisation is refused`: an inline fixture of three jobs copied from today's `relay.yml` shape — a job with `secrets.FACTORY_ROUTINE_TOKEN` and `runs-on: ${{ vars.FACTORY_RUNS_ON_LIGHT && fromJSON(vars.FACTORY_RUNS_ON_LIGHT) || vars.FACTORY_RUNS_ON && fromJSON(vars.FACTORY_RUNS_ON) || 'ubuntu-24.04' }}`, a job with `contents: write` and `runs-on: ${{ vars.FACTORY_RUNS_ON && fromJSON(vars.FACTORY_RUNS_ON) || 'ubuntu-latest' }}`, a job with `secrets.CLAUDE_CODE_OAUTH_TOKEN` on the main expression — `familyProblems` returns one `key-on-code-runner` per job.
  - `the factory's workflows are accepted`: for every `.github/workflows/*.yml`, `familyProblems(text)` is `[]` (red today on `relay.yml` and `sync.yml`).
  - `a key job on self-hosted labels, a matrix or another variable is refused` (`runs-on: self-hosted`, `runs-on: [self-hosted, factory-dev]`, `runs-on: ${{ matrix.os }}`, `runs-on: ${{ vars.OTHER && fromJSON(vars.OTHER) || 'ubuntu-24.04' }}`).
  - `a job without a permissions block counts as a key job`; `a read-only job without secrets is not a key job`.
  - `a code job never reads the key runners' variable, and never holds a key or a write right` (fixtures for `code-on-key-runner` and `code-with-keys`).
  - `the fallback agent always runs on GitHub's machines`: `runsOn` of `agent` in `relay.yml` is exactly `ubuntu-24.04`.
  - `no workflow reads the light runners' variable any more`: no file of `.github/workflows/` contains `FACTORY_RUNS_ON_LIGHT`.
  - `the jobs that run project code are the code jobs`: in `relay.yml`, the jobs for which `isCodeJob` is true are exactly `checks`, `preview-open`, `production-smoke`, and each reads `FACTORY_RUNS_ON` only.
- [ ] **Step 2:** `node --test test/job-families.test.mjs` → red on `the factory's workflows are accepted`, `the fallback agent…`, `no workflow reads…` (keep this output: it is the proof of criterion 8, first half).
- [ ] **Step 3:** write `scripts/lib/job-families.mjs` (job split: same regex idea as `job()` in `test/relay-workflow.test.mjs`).
- [ ] **Step 4:** change the `runs-on` lines of `relay.yml` and `sync.yml` to the table above; rewrite the header comment of `relay.yml` (lines 20-23) for the two families; `agent` gets a comment citing ADR 0048.
- [ ] **Step 5:** in `test/relay-workflow.test.mjs`, replace the two light-runner tests by: every `runs-on` of `relay.yml`/`sync.yml` is one of the three allowed forms; the eight short relay jobs and `sync` read `FACTORY_RUNS_ON_KEYS` and never `FACTORY_RUNS_ON`.
- [ ] **Step 6:** append to `CLAUDE.md`:

```markdown

## Pièges connus

- **Une tâche à clés (elle porte une clé de la factory ou le droit de modifier le projet) ne tourne jamais sur un runner qui fait tourner le code d'un projet : son `runs-on` ne lit que la variable des runners des clés, sinon les machines GitHub.** Tenue par : test `test/job-families.test.mjs`. Cas : #734.
```

- [ ] **Step 7:** `node --test test/job-families.test.mjs test/relay-workflow.test.mjs test/sync-workflow.test.mjs test/workflows.test.mjs test/sync.test.mjs` → green. Proof for the PR summary (criterion 8): `git show origin/main:.github/workflows/relay.yml > "$TMP/old.yml"` then a one-line node call of `familyProblems` on it lists the 8 key jobs of the old `relay.yml` (and `sync` for the old `sync.yml`); the same call on the new file prints `[]`. Keep both outputs.
- [ ] **Step 8:** commit (workflows, guard, test, rule: one commit, as the security pass asks).

---

### Task 2: The 15-minute check follows each family and announces the projects to secure — parallélisable

**Files:**
- Modify: `scripts/lib/runners.mjs`, `scripts/runners.mjs`, `test/runners.test.mjs`, `test/runners-check.test.mjs`

**Interfaces (produces, in `scripts/lib/runners.mjs`):**
- `export const KEY_LABEL = 'factory-cles'`, `export const KEYS_VAR = 'FACTORY_RUNS_ON_KEYS'`, `export const LEGACY_LIGHT_LABEL = 'factory-leger'`, `export const LEGACY_LIGHT_VAR = 'FACTORY_RUNS_ON_LIGHT'` (`LIGHT_LABEL`, `LIGHT_VAR`, `lightStuckJobs` are removed).
- `export function registeredRunners(runners, labels) -> number` — like `onlineRunners`, whatever the status.
- `export function decideKeys({ isPrivate, project, general, key, codeRegistered, keysRegistered, keysOnline }) -> { onServer: boolean, toSecure: boolean }`: both false when the project is public, wanted on GitHub (`project`/`general`, same rule as `decideMachine`) or `key !== 'ok'`; else `onServer = keysOnline > 0`, `toSecure = keysRegistered === 0 && codeRegistered > 0`.
- `export function labelStuckJobs(jobs, label) -> jobs` — queued/in progress/waiting/pending jobs asking for `label`.
- `stuckJobs(jobs, labels)` no longer counts a job asking for a key or light label (the code family going down does not cancel a run that only waits on a key runner).
- `export function secureAlert(prev, next) -> string | null` — a French message (free wording: private projects are to secure, the command is in the panel, « Paramètres », « Avancé », « Machine des tâches ») when at least one project of `next` has `toSecure` and `prev?.secureNotified` is not true; else `null`.

**Behaviour of `checkRunners` (per private project, after the existing code-family logic, which is unchanged apart from `stuckJobs`):**
- reads the runner list once; `keysOnline = onlineRunners(runners, [KEY_LABEL])`, `keysRegistered`, `codeRegistered = registeredRunners(runners, settings.labels)`;
- `KEYS_VAR` is set to `runsOnValue([KEY_LABEL])` when `decideKeys(...).onServer`, whatever the code family's machine; otherwise deleted if present, and then the runs waiting on `KEY_LABEL` are cancelled and queued for re-run (same `cancelStuck` / `rerunStopped` path as today's light runner);
- legacy: when `LEGACY_LIGHT_VAR` exists it is deleted, and the runs waiting on `LEGACY_LIGHT_LABEL` are cancelled and re-run (done once: the variable is gone afterwards);
- entry: `keys: onServer`, plus `toSecure: true` only when true; no `light`;
- after the loop: `next.secureNotified = true` when `prev?.secureNotified`; else, when `secureAlert(prev, next)` gives a message, it is sent with `sendAlert` (title `Factory · serveur de dev`) and `secureNotified` is set only if the send succeeded (a failed send is tried again at the next check). The message never names a project.
- runners unreadable (network, rate limit, 5xx): entry left as it was, as today; unreadable with a 4xx: counted as zero runners, so `KEYS_VAR` is removed.

- [ ] **Step 1: failing tests.** `test/runners.test.mjs`: `decideKeys` table (public, set to GitHub, no key, never installed `codeRegistered 0`, installed without key runners → `toSecure`, key runners registered but offline → neither, online → `onServer`); `registeredRunners` counts offline runners; `labelStuckJobs`; `stuckJobs` ignores a job asking only for `factory-cles`; `secureAlert` null without a project to secure and null once `secureNotified`.
  `test/runners-check.test.mjs` (replace the four light-runner tests; the fake `account` already stores other variables under `repo:NAME`):
  - `a project with code runners and no key runner is to secure: its key jobs stay on GitHub` — `FACTORY_RUNS_ON` set, `FACTORY_RUNS_ON_KEYS` absent, entry `toSecure === true`, `keys === false`.
  - `old light runners still online get no job: their variable goes and what waited on them is re-run` — start with `o/prive:FACTORY_RUNS_ON_LIGHT` set and a queued run whose job asks `['factory-leger']`: variable deleted, run cancelled then `rerun-failed-jobs`, `FACTORY_RUNS_ON_KEYS` never written.
  - `key runners online: the key jobs get their own variable and the project is no longer to secure` — value `["factory-cles"]`, no `toSecure` key in the entry.
  - `key runners down, code runners up: only the key jobs move` — `FACTORY_RUNS_ON` kept, `FACTORY_RUNS_ON_KEYS` deleted, only the run waiting on `factory-cles` is cancelled and re-run; no `toSecure`.
  - `code runners down, key runners up: only the code jobs move` — the reverse; the run waiting on `factory-cles` is not cancelled.
  - `server down: both variables go`.
  - `a project set to GitHub, or never installed on the server, is not to secure`.
  - `the « à sécuriser » notification is sent once, for all projects together` — two projects to secure, two checks in a row with the returned status as `prev`: exactly one ntfy call for it in total (count the `fetchImpl` calls; its body names no project), `secureNotified === true` in both statuses.
  - `no project to secure: no notification, and nothing is marked as sent`.
  - `a notification that could not be sent is tried again at the next check`.
- [ ] **Step 2:** `node --test test/runners.test.mjs test/runners-check.test.mjs` → red.
- [ ] **Step 3:** implement in `scripts/lib/runners.mjs`, then `scripts/runners.mjs` (update its header comment and the last `console.log` summary if it printed the light state).
- [ ] **Step 4:** same command → green, plus `node --test test/panel-machine.test.mjs` (it imports `repoKey` through this lib).
- [ ] **Step 5:** commit.

---

### Task 3: The install command creates the key account, moves the light runners and proves the separation — parallélisable

**Files:**
- Modify: `scripts/dev-server.sh`, `test/dev-server.test.mjs` (replace the four `--leger` tests, lines 86-122; keep the guide test at the end untouched: task 6 owns the guide), stubs in `test/fixtures/fake-dev-server/` (`id`, `stat`, `useradd`, `sudo`, `runuser`, and `logonly` targets if `chmod`/`chown` are added)

**Decisions:**
- New constants: `KEY_LABEL=factory-cles`, `WANTED_KEYS=2`, `KEY_USER=factory-cles`, `KEY_HOME=${DEV_SERVER_KEY_ROOT:-/home/$KEY_USER/actions-runners}`. `LIGHT_LABEL=factory-leger` stays, only to find the runners to move.
- Key runners: names `<host>-<project>-cles` and `<host>-<project>-cles-2`, folders `$KEY_HOME/<slug>-cles` and `…-cles-2`, registered with `--no-default-labels --labels factory-cles`, unpacked from the administrator's archive cache, owned and started (systemd `User=`) by `factory-cles`.
- `as_runner` becomes `as_user <account> <command…>`; `add_runner` takes the account that owns the runner.
- `ensure_key_user`: creates `factory-cles` when missing; its home is closed to everyone else (mode 700). If the account exists and `isolated` says no (administrator, Docker, owner's group), or if it shares a group with the code account, the command stops with a French message: such an account is never reused.
- `pick_user` skips folders owned by `factory-cles`; `local_dir` also looks in `$KEY_HOME`; the main loop of `ensure_runners` skips runners labelled `factory-cles` as it skips `factory-leger` (never counted, never relabelled).
- `ensure_key_runners` (always run, after `ensure_runners`): keeps the key runners already there (and their start on boot); adds the missing ones; then, for each `factory-leger` runner of this project found on this server: busy → left alone, with a line asking to run the command again a little later; idle → unregistered on GitHub, service removed, folder deleted (the key runner was added before). A `factory-leger` runner that is not on this server is left on GitHub with a warning. An offline `…-cles` or `…-leger` runner with no folder here is deleted on GitHub (as `prune_dead` does for numbered ones).
- `verify_separation` (after both families, before « C'est prêt »): the key account is isolated; the code account and the key account share no group; as the code account, `test -r`, `test -w` and `test -x` all fail on `$KEY_HOME` and on each key runner folder. All good → prints « Séparation vérifiée ». Anything else → `die` with a French message (no « C'est prêt »).
- `CHANGED` covers both families and the account creation: when nothing changed at all the command prints « Rien à ajouter » once (the per-family « Rien à ajouter : le projet a déjà ses 2 runners » line goes).
- `--leger` is still accepted and prints one line saying the option is no longer needed; any other `-option` still stops.
- Final lines: « C'est prêt » with 4 runners and the same link; header comment of the script rewritten (two accounts, 4 runners, no `--leger`).
- Stubs: `id factory-cles` succeeds once `useradd` created it (or when `$FAKE/users/factory-cles` exists); `stat -c %U` answers `factory-cles` under `$DEV_SERVER_KEY_ROOT`; `sudo -u U` / `runuser -u U` answer 1 to `test -r|-w|-x PATH` when `PATH` is under `$DEV_SERVER_KEY_ROOT` and `U` is not `factory-cles`, unless `FAKE_KEYS_OPEN=1`. `run()` passes `DEV_SERVER_KEY_ROOT: join(fake, 'key-runners')`.

- [ ] **Step 1: failing tests** in `test/dev-server.test.mjs` (helper `lightRunners(fake)`: after a first run, adds by hand two `factory-leger` runners — folder with `.runner`, service file, line in `runners.txt` — as `threeRunners` does):
  - `a private project gets 4 runners: 2 for the code, 2 for the keys under the key account` — 2 lines with `factory-dev`, 2 lines whose only label is `factory-cles`; log has `--no-default-labels --labels factory-cles`; both key folders exist under the key root; their service files say `User=factory-cles`; `useradd` was called for `factory-cles`; output has « Séparation vérifiée » before « C'est prêt ».
  - `running it again changes nothing and says « Rien à ajouter »` — same `runners.txt`, no `config.sh` in the second log, « Séparation vérifiée » still printed.
  - `light runners already there are replaced by key runners, the code runners stay as they are` — no `factory-leger` line left, old folders and service files gone, the two code runners keep their ids, 2 key runners.
  - `a light runner busy with a job is left alone, and goes at the next run` — first run: exit 0, the busy runner still in `runners.txt`, 2 key runners present, no « Rien à ajouter »; second run with the runner idle: it is gone.
  - `a light runner that is not on this server is left on GitHub`.
  - `an old command with --leger still works` — exit 0, same 4 runners, no `factory-leger` runner created.
  - `an unknown option is refused`.
  - `the code account can reach the key account: the command stops without « C'est prêt »` — `FAKE_KEYS_OPEN=1`: non-zero exit, output has neither « Séparation vérifiée » nor « C'est prêt ».
  - `a key account that has the administrator or Docker is never reused` — `users/factory-cles` containing `factory-cles docker`: non-zero exit, no runner with `factory-cles` registered.
  - `a server with its own isolated account keeps it for the code, and only gains the key account` — with `isolatedRunner(...)`: code runners under `gh-runner`, key services `User=factory-cles`.
  - `the key account is never taken for the code account at the next run` — run twice with `DEV_SERVER_SCAN` covering the key root: the second run adds nothing, still 2 `factory-dev` runners, none of the key runners gained `factory-dev`.
  - Update the existing tests that assert the old « 2 runners » end state or `as_runner` log lines only where they break.
- [ ] **Step 2:** `node --test test/dev-server.test.mjs` → the new tests red.
- [ ] **Step 3:** implement in `scripts/dev-server.sh` and the stubs. `bash -n scripts/dev-server.sh`; `shellcheck scripts/dev-server.sh` if available.
- [ ] **Step 4:** same test command → green.
- [ ] **Step 5 (real check, the stubs cannot prove the permissions):** in the sandbox (Linux, root), `DEV_SERVER_TEST=1 source scripts/dev-server.sh`, set `RUNNER_USER`/`RUNNER_HOME` to a throw-away account, call `ensure_user`, `ensure_key_user`, create one fake key runner folder, call `verify_separation`: it must print « Séparation vérifiée »; then `chmod 755` the key home and call it again: it must stop. Delete both throw-away accounts. Report the result for the « Essayé en vrai » line; if `useradd` is not available, say « Pas vérifié en vrai » with the reason.
- [ ] **Step 6:** commit.

---

### Task 4: The panel shows « À sécuriser » with the project's command — parallélisable

**Files:**
- Modify: `panel/machine.mjs`, `panel/screen-rules.mjs`, `panel/screen-chat.mjs` and `panel/common.mjs` (move `copyText`, `COPY_ICON`, `copyButton` to `common.mjs` and import them back in `screen-chat.mjs`, same specifier everywhere: `test/panel-imports.test.mjs`), `panel/style.css` (only if the command block needs spacing; colours from `DESIGN.md` only: `--warn-soft`, `--warn-line`), `test/panel-machine.test.mjs`

**Interfaces (produces, in `panel/machine.mjs`):**
- `export const SECURE_TEXT = "À sécuriser : relancez la commande d'installation sur le serveur"`
- `export const installCommand = (fullName) => \`bash <(curl -fsSL https://raw.githubusercontent.com/phoibe/factory/stable/scripts/dev-server.sh) ${fullName}\`` (same shape as `dev_server_reminder` in `scripts/factory.sh`).
- `machineLine(...)` returns `{ text: SECURE_TEXT, tone: 'warn', secure: true }` when the project's status entry has `toSecure === true`. Order: public → set to GitHub → not checked → key problems → forgotten project (all unchanged, all before) → **to secure** → `entry.error` → online / offline / pending (unchanged). So a project to secure shows the warning whether its server is on or off, and « Serveur de dev : en ligne. » comes back once the flag is gone.

**Rendering (`panel/screen-rules.mjs`):** when `line.secure`, the warning is drawn **inside** the « Machine des tâches » fieldset, in place of the status line: the existing orange box (`runner-alert` class, `role="status"`) with the text, the command in a `pre` (it must wrap or scroll inside the box at 360 px, never widen the page) and `copyButton('Copier la commande', …, () => installCommand(app.current.repo.full_name))`. Nothing is added above « Avancé » for it (`alert` stays empty when `line.secure`), so it is never shown twice. `machine.shown` already compares the whole line: a status that loses `toSecure` redraws the section.

- [ ] **Step 1: failing tests** in `test/panel-machine.test.mjs`:
  - `a private project on the server without key runners is to secure` — `machineLine` gives `secure: true`, `text === SECURE_TEXT`, with `reason: 'online'` and with `reason: 'offline'`.
  - `once its key runners are seen, the line is « Serveur de dev : en ligne. » again` — same entry without `toSecure`.
  - `a public project, a project set to GitHub, and a project the check never saw are never to secure` (even if a stale entry carries `toSecure`).
  - `a lost key speaks first` — `status.key: 'refused'` with `toSecure`: the key line, not `secure`.
  - `the command is the install command filled in for the project` — `installCommand('phoibe/mon-appli')` ends with `dev-server.sh) phoibe/mon-appli` and has no `--leger`.
- [ ] **Step 2:** `node --test test/panel-machine.test.mjs` → red.
- [ ] **Step 3:** implement `machine.mjs`, then the rendering and the move of the copy button.
- [ ] **Step 4:** `node --test test/panel-machine.test.mjs test/panel-imports.test.mjs test/panel-chat.test.mjs test/panel-settings.test.mjs test/panel-common.test.mjs test/vouvoiement.test.mjs` and `npm run lint && npm run typecheck` → green.
- [ ] **Step 5:** commit.

---

### Task 5: Journeys in the browser and accessibility — séquentielle (après la tâche 4)

**Files:**
- Create: `e2e/key-runners.e2e.mjs`, `a11y/key-runners.a11y.mjs`
- Read first: `e2e/machine.e2e.mjs` (helper `open`, `repoKey(1)`, `withPanel({ factoryFiles, repos, publicRepos })`), `e2e/runner-alert.e2e.mjs` (two projects, `repoKey(2)`), `e2e/agent-comfort.e2e.mjs:70-77` (clipboard permission), `a11y/panel-pending.a11y.mjs` (axe pattern, light and dark).

One test per criterion a browser can check (2, 3, 5), named with the criterion's words:

- [ ] **Step 1:** write `e2e/key-runners.e2e.mjs`:
  - `sur un projet privé installé sur le serveur, « Machine des tâches » affiche « À sécuriser : relancez la commande d'installation sur le serveur », avec la commande du projet et un bouton pour la copier` — status `{ key: 'ok', projects: { [H]: { machine: 'dev-server', reason: 'online', toSecure: true } } }`; inside `getByRole('group', { name: 'Machine des tâches', exact: true })`: the fixed text is visible, the command text contains `dev-server.sh) o/r`; with clipboard permissions, a click on the copy button puts exactly that command in the clipboard; « Serveur de dev : en ligne. » is not shown; the text appears once in the page.
  - `sur un projet public, la section affiche toujours « Projet public : ses tâches tournent toujours sur les machines GitHub, gratuites pour lui. », sans avertissement` — `publicRepos: ['o/r']`, even with a `toSecure` entry in the status: the fixed public text is there, the « À sécuriser » text is not.
  - `l'avertissement a disparu pour le projet fait et la ligne affiche « Serveur de dev : en ligne. » ; les autres projets privés pas encore faits gardent leur avertissement` — `repos: ['o/r', 'o/pulsar']`, status: `H1` online without `toSecure`, `H2` with `toSecure`: project 1 shows « Serveur de dev : en ligne. » and no warning; after switching to `pulsar` (same way as the other e2e files switch projects) the warning is there with `dev-server.sh) o/pulsar`.
  - `un projet privé réglé sur « machines GitHub » n'affiche pas l'avertissement` — `config: { machine: 'github' }` with a `toSecure` entry.
- [ ] **Step 2:** write `a11y/key-runners.a11y.mjs`: the settings with « Avancé » open and the warning shown, axe without violation in the light and the dark theme, at the desktop width and at 360 px (no horizontal scroll of the page: `document.documentElement.scrollWidth <= clientWidth`); the copy button has an accessible name and is reachable with the keyboard.
- [ ] **Step 3:** `node --test e2e/key-runners.e2e.mjs e2e/machine.e2e.mjs e2e/runner-alert.e2e.mjs e2e/agent-comfort.e2e.mjs e2e/advanced-settings.e2e.mjs` and `node --test a11y/key-runners.a11y.mjs a11y/panel.a11y.mjs` → green (fix the panel, not the test, when a journey fails; no `waitForTimeout` as a proof, wait on the element).
- [ ] **Step 4:** commit.

---

### Task 6: Guide, stack sheet and cross-checks — séquentielle (après les tâches 1, 2 et 3)

**Files:**
- Modify: `docs/serveur-de-dev.md`, `STACK.md` (line 11: « 2 runners par projet » → 4, two for the code and two for the keys), `scripts/factory.sh` (`dev_server_reminder`: only the sentence that describes what the command installs, if it says « 2 runners »; the command itself does not change, so a new private project gets the two accounts and 4 runners with nothing more to do)
- Create: `test/key-runners-docs.test.mjs`
- Not needed: `README.md` (its link to the guide stays right), `GLOSSARY.md` and the ADR (merged by #744).

**Guide (`docs/serveur-de-dev.md`), in plain French, no technical word outside « Pour la technique » (the existing test forbids `systemd|apt-get|svc.sh|config.sh` in the whole file):**
- intro and « Ce que fait la commande »: two families of jobs, two accounts (compte du code, compte des clés, glossary words), **4** runners per private project (2 for the code, 2 for the keys); the command checks the separation itself and writes « Séparation vérifiée » before « C'est prêt »; « Vérifier que ça marche »: 4 runners « Idle ».
- the whole part « Un runner léger, quand les étapes attendent » and the `--leger` command are removed; no « runner léger » nor `--leger` remains anywhere in the file.
- new part « Projets installés avant la séparation » : what happens with nothing done (key jobs on GitHub's machines meanwhile, one notification), where the panel shows « À sécuriser : relancez la commande d'installation sur le serveur », run the command once per private project, back on the server within 15 minutes.
- « Ce qui se passe ensuite » : each family follows its own runners; the fallback agent (project set to work in GitHub) always runs on GitHub's machines.
- FAQ: the Pulsar Wheel answer (the existing protected account stays the code account, only the key account is added; an account with the administrator or Docker is never reused, for either role); a busy runner is left alone, run the command again later.
- « Pour la technique » : `FACTORY_RUNS_ON` (code jobs) and `FACTORY_RUNS_ON_KEYS` (`["factory-cles"]`, key jobs: decide, relaunch-soon, release, report, preview-wait, preview, production-step, production, sync); key runners registered without the default labels; the `toSecure` flag of `status.json`; the rule and its test (`test/job-families.test.mjs`).

- [ ] **Step 1: failing tests** in `test/key-runners-docs.test.mjs`:
  - `the guide describes the two accounts and the 4 runners, and no longer the light runner option` — matches `/compte des clés/i`, `/compte du code/i`, `/4 runners/`, « Séparation vérifiée », « À sécuriser : relancez la commande d'installation sur le serveur »; does not match `/--leger|runners? légers?/i`.
  - `the « Pièges connus » rule cites a protection that exists` — the last part of `CLAUDE.md` is `## Pièges connus`, it has a line with `Cas : #734` whose `Tenue par :` names a test file that exists on disk.
  - `the workflows, the check and the install command agree on the names` — `KEYS_VAR` of `scripts/lib/job-families.mjs` equals `KEYS_VAR` of `scripts/lib/runners.mjs`; `scripts/dev-server.sh` has the line `KEY_LABEL=<KEY_LABEL of scripts/lib/runners.mjs>` and `LIGHT_LABEL=<LEGACY_LIGHT_LABEL>`; `relay.yml` mentions `KEYS_VAR`.
  - `the panel and the Mac tools give the same install command` — `installCommand('phoibe/mon-appli')` of `panel/machine.mjs` equals the command built in `scripts/factory.sh` (read the `local cmd=` line and replace `$REPO`).
  - `the stack sheet says 4 runners per private project`.
- [ ] **Step 2:** `node --test test/key-runners-docs.test.mjs` → red on the guide and the stack sheet.
- [ ] **Step 3:** write the guide, `STACK.md`, the `factory.sh` sentence.
- [ ] **Step 4:** `node --test test/key-runners-docs.test.mjs test/dev-server.test.mjs test/factory-sh.test.mjs test/stack-check.test.mjs test/outils.test.mjs test/vouvoiement.test.mjs` → green; then the whole suite once: `npm run typecheck && npm run lint && npm test && npm run build`.
- [ ] **Step 5:** commit.

---

## Acceptance criteria → tasks

| # | Criterion | Where |
|---|---|---|
| 1 | one notification, requests keep moving with nothing done | task 2 (notification once; legacy variable removed), task 1 (key jobs fall back to GitHub-hosted with no variable) |
| 2 | panel warning with the command and a copy button | task 4, e2e task 5 |
| 3 | public project: unchanged text, no warning | task 4, e2e task 5 |
| 4 | command prints « Séparation vérifiée » then « C'est prêt », 4 runners | task 3 |
| 5 | within 15 min the warning goes, « Serveur de dev : en ligne. », others keep theirs | task 2 (flag), task 4, e2e task 5 |
| 6 | second run prints « Rien à ajouter » | task 3 |
| 7 | guide: two accounts, 4 runners, no light runner option | task 6 |
| 8 | rule in « Pièges connus » with its check, proof old refused / new accepted | task 1 (rule, guard, proof output), task 6 (rule cites an existing test) |

Not checkable in the tests (say so in the PR's « Pas vérifié en vrai »): the real GitHub runner page with 4 « Idle » runners, and the real file permissions on the owner's server beyond step 5 of task 3.
