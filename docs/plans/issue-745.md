# Dev server free space: reading, alerts, GitHub fallback, safe install (issue #745, tranche 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The dev server reports its own free space; the 15-minute check alerts at 15 % / 5 % / back to normal and sends new jobs to GitHub's machines under 5 % (back above 10 %); the panel shows it; `dev-server.sh` checks the space before adding runners and removes a half-installed runner on relaunch.

**Architecture:** `dev-server.sh` installs a root-owned reporter script and a systemd timer (every 5 min, run as the account that launched the command, the one already logged in with `gh`). The reporter writes one Actions variable of the factory, `FACTORY_DEV_DISK` = `{"free":<0-100>,"at":<epoch seconds>}`. `runners.yml` hands that variable to `scripts/runners.mjs` as an env value (no extra API call); the check turns it into `status.json.disk = { free, low, full }` on the `factory-runners` branch, decides `reason: 'full'` per project, and sends the three phone alerts. The panel only reads `status.json`.

**Why this design (3 lines):** The server already holds exactly one credential that can write to the factory (the owner's `gh` login, used by `dev-server.sh`), so no new key, no new secret, and nothing to do for the owner but relaunch the command once. A repository variable is not public, makes no commit (a file on the branch would mean ~300 commits a day), is writable by administrators only, and reaches the check for free through `vars.*`. The value is two numbers: no project name, no path, no disk content can leak, and a reading the check cannot parse or older than 30 min is simply « inconnue ».

**Tech Stack:** bash (dev-server.sh, systemd timer), Node 22 ESM, `node --test`, Playwright for `e2e/`. No new dependency; `STACK.md` unchanged.

**Spec:** issue #745, LAST `<!-- factory-spec -->` comment (version 1), TRANCHE 1 only. ADR `docs/adr/0051-un-serveur-de-dev-presque-plein-passe-en-secours-github.md`, `docs/adr/0001-…`.

## Shared contract (every task codes against this, none waits for another)

- Variable `FACTORY_DEV_DISK` on `phoibe/factory`: `{"free":12,"at":1796846400}`; `free` = `100 − Use%` of `df -P` for the mount that holds the runners (the figure the owner sees with `df -h`), `at` = `date +%s`.
- `status.json.disk` = `{ free: <integer> | null, low: <boolean>, full: <boolean> }`. `free: null` = unknown. `low` = alert of space active (last known free < 15). `full` = « presque plein » active (free < 5, kept until free > 10). A status without `disk` = unknown, `low`/`full` false.
- Unknown reading (missing, unparsable, `at` older than 30 min or more than 5 min in the future): `free: null`, `low` and `full` **copied from the previous status** — nothing switches, in either direction, and no space alert is sent.
- `status.json.projects[<hash>].reason` gains the value `'full'` (with `machine: 'github'`): private project wanted on the server, key ok, runners online, `disk.full` true. `'offline'` wins over `'full'`.
- Thresholds: low when `free < 15`; full when `free < 5`; full ends when `free > 10`; normal again when `free >= 15`.

## Global Constraints

- Scope: tranche 1 only. No shared runner copy, no cleanup of caches/`_work`, nothing deleted to free space except a half-installed runner.
- SENSITIVE: the server also runs a stack placing real orders. `dev-server.sh` removes only what this command started and did not finish: never a runner online on GitHub, never a busy one, never a hand-installed one (folder outside `$RUNNER_HOME`, or owned by root, or with a hand-written service), never a folder whose path comes from a file (paths are rebuilt from `$RUNNER_HOME` + a validated basename), never anything of another project.
- Tests never touch the real system: fake `df`, `gh`, `systemctl` on `PATH` (`test/fixtures/fake-dev-server/`), every server path through a `DEV_SERVER_*` override pointing into the temp folder. No test may write under `/usr/local`, `/etc` or `/var`.
- The factory is public: no project name (nor a link to one) in any file of the public branch, in `status.json`, in the variable, or in the workflow logs (projects stay hashed with `repoKey`; GitHub error texts are never printed, only their status). Alerts, messages and logs carry percentages and sizes only, never disk content or paths.
- `.github/workflows/runners.yml`: actions stay pinned on their 40-character commit with the version in comment; no third-party content enters this workflow; do not add a checkout token to any other step.
- Every GitHub list is read on all its pages, or the line says `// one page: <reason>` (`gh api --paginate` in bash).
- A step of the check must survive a GitHub call failing once: the disk decision is recomputed from `prev.disk` + the reading at each check, and a failed switch keeps `entry.error` so the next check redoes it (existing pattern in `scripts/runners.mjs`).
- Panel: an async action keeps the project (or session) in a variable before the first `await` and checks it is still the one on screen after; every module-level memory added in `panel/*.mjs` is cleared in that file's `onReset(() => { … })`; the GitHub token only goes through `api()`.
- Phone layout verified from 320 to 390 px (320, 360, 375, 390): no sideways scroll, no cut text.
- Run tests with `npm test` or `node --test <pattern>`, never a bare `node --test`.
- Do not edit `.factory/` nor `.claude/skills/` (sources are in `agent/`; this plan needs neither).
- Owner-facing text: French, vouvoiement, plain words (no « systemd », « timer », « variable » in `docs/serveur-de-dev.md` outside « Pour la technique »). Code and comments in English.
- Robust tests: no exact-message matching except the owner-fixed wordings below; no fixed sleeps (wait for the thing, with a wide limit).
- Owner-fixed wordings (exact, `N` = the integer percentage):
  - alert low: « Serveur de dev : il reste N % de place libre. »
  - alert full: « Serveur de dev presque plein (N % de place libre) : les tâches passent sur les machines GitHub. »
  - alert back: « Serveur de dev : la place est revenue (N % de place libre). »
  - banner low: « Serveur de dev : N % de place libre. »
  - banner full: « Serveur de dev presque plein : N % de place libre. Les tâches passent sur les machines GitHub. »
  - card: « serveur de dev presque plein : contrôles sur les machines GitHub »
  - unknown: « place libre inconnue »
- Each test is written first and seen red. At the end: `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`, `npm run test:e2e`, `npm run test:a11y` green.
- Another request (#734, runners « des clés ») may be changing `scripts/dev-server.sh` on `main`: keep the diff of that file additive (new functions, few edited lines) to keep the merge simple.

## Review Focus

- **Reading lost while « presque plein »** (reporter broken, `gh` login expired on the server): projects stay on GitHub's machines and nothing returns to a server that may still be full; the panel says « place libre inconnue » and the banner stays. The way out is relaunching the install command (task 3 sends a reading at once). Tests: task 1 (sticky) and task 4 (banner with unknown).
- **`full` then the server goes off**: `reason` moves `full` → `offline` with no variable left to delete; the runs queued on the server before the switch must still be cancelled and re-run (task 1 test), and « de nouveau en ligne » must not arrive without a « hors ligne » before it.
- **Jobs already started at the switch to `full`**: nothing is cancelled (runners are online, queued jobs run there); the existing « server down » path cancels in-progress runs and must not be reused for `full` (task 1 test).
- **`dev-server.sh` relaunched on a full disk with nothing to add**: zero runner to add must never be refused, and the half-installed runner is removed before the space is measured (task 2 tests).
- **A marker pointing at a runner that is in fact online** (the install finished but the marker removal was cut): the runner is kept and only the marker goes (task 2 test).
- **Free space oscillating around 15 %**: each crossing sends one alert (the spec gives a hysteresis for 5/10 only). Accepted as specified, not tested beyond « no repeat while under 15 % ». Likewise an alert sent just before a failed `status.json` write is sent again at the next check (existing behaviour of every alert of this check).
- **One dev server only**: a second server running the reporter would overwrite the same variable. Out of scope (spec); say it in « Pour la technique ».

---

### Task 1: the check reads the space, decides, alerts — parallelizable

**Files:** Modify `scripts/lib/runners.mjs`, `scripts/runners.mjs`, `.github/workflows/runners.yml`. Tests: `test/runners.test.mjs` (pure), `test/runners-check.test.mjs` (check).

**Interfaces — Produces (`scripts/lib/runners.mjs`):**
- `DISK_VAR = 'FACTORY_DEV_DISK'`, `DISK_FRESH_MS = 30 * 60_000`, `DISK_LOW = 15`, `DISK_FULL = 5`, `DISK_BACK = 10`.
- `readDisk(raw: string | undefined, now: number): number | null` — integer 0..100 from the variable's text, else `null` (not JSON, `free` not an integer in 0..100, `at` not a number, `now − at*1000 > DISK_FRESH_MS`, `at*1000 − now > 5 * 60_000`).
- `diskStep(prev: {free,low,full} | undefined, free: number | null): {free, low, full}` — per the shared contract.
- `diskAlerts(prev: {low,full} | undefined, next: {free,low,full}): string[]` — `next.free === null` → `[]`; `next.full && !prev?.full` → full alert only; else `next.low && !prev?.low` → low alert; `!next.low && prev?.low` → back alert. Exact wordings above.
- `decideMachine({ …, full = false })` — after the `online > 0` test: `full ? { machine: 'github', reason: 'full' } : { machine: 'dev-server', reason: 'online' }`.
- `alertsFor`: the « hors ligne » alert also fires when `before === 'full'` and `p.reason === 'offline'`; nothing for `online ↔ full` (the disk alerts speak).

**Interfaces — Produces (`scripts/runners.mjs`):** `checkRunners({ …, disk })` where `disk` is the raw variable text; CLI passes `process.env.FACTORY_DEV_DISK`. `next.disk = diskStep(prev?.disk, readDisk(disk, now()))` is set before the project loop, also without a key; `diskAlerts(prev?.disk, next.disk)` are sent with the others, same title. Workflow: add `FACTORY_DEV_DISK: ${{ vars.FACTORY_DEV_DISK }}` to the `env` of the `node scripts/runners.mjs` step, nothing else.

**Switch rule for `full` (the only edit of the project loop):** when `machine === 'github'`, the variable is deleted as today; `cancelStuck` runs only when `reason !== 'full'`, and also runs when `was.reason === 'full' && reason !== 'full'` even though no variable is left (the runs queued on the server before). The light variable follows the existing code unchanged (deleted, nothing cancelled, since `machine !== 'dev-server'`).

- [ ] **Step 1: failing pure tests** in `test/runners.test.mjs`:
  - `readDisk`: `{"free":12,"at":<now/1000>}` → 12; 31 min old → null; 10 min in the future → null; `''`, `undefined`, `'12'`, `{"free":"12"}`, `{"free":140,…}`, `{"free":-1,…}` → null.
  - `diskStep` sequence from `undefined`: 22 → `{22,false,false}`; 12 → low; 4 → low+full; 7 → full stays; 10 → full stays; 11 → full false, low true; 15 → both false; then `null` after `{4,true,true}` → `{ free: null, low: true, full: true }`; `null` from `undefined` → `{ free: null, low: false, full: false }`.
  - `diskAlerts`: 22→12 = exactly `['Serveur de dev : il reste 12 % de place libre.']`; 22→4 = exactly the one full alert (4 %); 12→4 = the full alert; 4→7, 7→12, 12→13 = `[]`; 12→22 = `['Serveur de dev : la place est revenue (22 % de place libre).']`; 4→22 = the back alert once; any → unknown = `[]`; unknown (low kept) → 12 = `[]`.
  - `decideMachine({ isPrivate: true, project: 'default', general: 'dev-server', key: 'ok', online: 2, full: true })` → `{ machine: 'github', reason: 'full' }`; same with `online: 0` → `offline`; public / `github` setting / no key unchanged with `full: true`.
- [ ] **Step 2: failing check tests** in `test/runners-check.test.mjs` (reuse `account`, `store`, `run`; `disk` built from `NOW`):
  - no `disk` given: `status.disk` is `{ free: null, low: false, full: false }`, project stays `dev-server`/`online`, no alert, no variable write (criterion 2).
  - 12 %: one alert (low wording), project still `dev-server`, `FACTORY_RUNS_ON` kept (criterion 3); a second check with the stored status and 13 %: zero alert (criterion 7).
  - 4 % with a run in progress and a run queued on the server: `FACTORY_RUNS_ON` deleted, `reason === 'full'`, **no** `cancel` / `force-cancel` / `rerun-failed-jobs` call, one alert (full wording) (criterion 4).
  - previous status full, 7 %: still `github`/`full`, no write of the variable, no alert; 11 %: variable set again, `reason === 'online'`, no alert (criterion 5); 22 %: one back alert (criterion 6).
  - previous status full, reading missing: still `github`/`full`, `disk.free === null`, no alert.
  - previous status `full`, runners now offline, one run queued on the server: `reason === 'offline'`, the run is cancelled and re-run, the « hors ligne » alert is sent.
  - a project set to `github`, and a public one, are untouched at 4 %; without key (`keyApi: null`) at 4 %: `status.disk.full === true` and the full alert is sent.
  - nothing written to `status.json` or logged contains a repository name (extend the existing assertion of that kind if there is one, else assert on `JSON.stringify(store.data)` and the collected `log` lines).
- [ ] **Step 3:** `node --test test/runners.test.mjs test/runners-check.test.mjs` → the new tests fail.
- [ ] **Step 4: implement** as specified; the final `console.log` line of the CLI adds `disk: <free|unknown>`.
- [ ] **Step 5:** same command green, then `npm test` green (`test/workflow-pins.test.mjs` and `test/workflow-test-scope.test.mjs` included). Commit `feat(runners): free space of the dev server, alerts and GitHub fallback (#745)`.

### Task 2: `dev-server.sh` checks the space and removes a half-installed runner — parallelizable

**Files:** Modify `scripts/dev-server.sh`, `test/dev-server.test.mjs`. Create `test/fixtures/fake-dev-server/df`.

**Fake `df`:** prints a POSIX `df -Pk` table (header + one line: filesystem, 1024-blocks, Used, Available, Capacity, Mounted on). Values from `$FAKE/df` when that file exists (`<total_kb> <avail_kb>`), else 100 GB total / 60 GB available, so every existing test stays green. It logs `df $*` in `$FAKE/log`. The `run` helper is unchanged apart from what task 3 adds.

**Interfaces — Produces (`scripts/dev-server.sh`):**
- Constants `RUNNER_MB=700` (one runner's copy, measured 683 Mo), `ARCHIVE_MB=250` (the download, counted only when `$CACHE_DIR` holds no `actions-runner-linux-*.tar.gz`), `KEEP_FREE_PCT=5`.
- `space_target` → the nearest existing ancestor of `$RUNNER_HOME` (looked at through `root`).
- `disk_kb` → sets `DISK_TOTAL_KB` and `DISK_AVAIL_KB` from `root df -Pk "$(space_target)"`; any unreadable figure → `die` (never install blind).
- `marker_for <basename>` → `$RUNNER_HOME/.installing-<basename>`; `add_runner` writes it (content: the runner's name) **before** the registration token, and `start_on_boot` success in the callers is followed by its removal (`finish_install <dir>`). Writing the marker failing (disk full) stops the script before anything else is written.
- `own_name <runner name>` → succeeds for `${PREFIX}<digits>`, `${PREFIX}leger`, `${PREFIX}leger-<digits>` only.
- `clean_half_installed` → for each `.installing-*` of `$RUNNER_HOME` whose basename is `$SLUG-<digits>`, `$SLUG-leger` or `$SLUG-leger-<digits>` (anything else, other projects included, is left alone and untouched): name = the expected name for that basename (rebuilt, not read from the marker). If the runner is `online` on GitHub → keep it, remove the marker only. Otherwise say which runner is removed (« Runner <name> resté à moitié installé : je le retire avant de recommencer »), then `remove_unit`, `root rm -rf "$RUNNER_HOME/<basename>"`, `gh api -X DELETE` of its GitHub entry when listed, remove the marker, refresh `RUNNER_LIST`. Also, without marker (installs cut before this version): a folder `$SLUG-leger[-n]` with no `.runner` name whose runner is listed offline on GitHub is treated the same, and `prune_dead` uses `own_name` instead of `own_number` so an offline light runner with no folder is pruned like a numbered one.
- `count_additions <light>` → the number of `add_runner` calls this run will make after the cleanup: `max(0, WANTED − runners of this project on this server that are not light)`, plus one per missing light runner when `--leger`, plus one when a runner numbered above `$WANTED` is to be moved to a free number.
- `check_space <n>` → nothing when `n = 0`. need = `n × RUNNER_MB` (+ `ARCHIVE_MB`); required = need + `KEEP_FREE_PCT` % of the disk; when `DISK_AVAIL_KB < required` → `die` with a French message giving the three figures in Go with one decimal: the free space, the space needed, what is missing. Sizes only, no path.
- `main` order: `check_project` → `pick_user` → set `PREFIX`/`SLUG`/`RUNNER_LIST` (moved out of `ensure_runners`) → `clean_half_installed` → `check_space "$(count_additions "$light")"` → `ensure_user` → `install_software` → `ensure_runners` → light runners. Nothing is written on the server and no registration token is asked before `check_space` passes (the cleanup excepted).

- [ ] **Step 1: failing tests** in `test/dev-server.test.mjs` (inside the existing `describe`):
  - **refusal** (criterion 8): `$FAKE/df` = 72 GB total, 3 GB available; `run(['phoibe/prive'])` → code ≠ 0; output carries three sizes in Go (assert three `/\d+,\d Go/` matches and that the missing one equals required − free within 0,1); no `runners/` folder, no `.installing-*`, log has no `registration-token`, no `config.sh`, no `tar`, no `useradd`, no `apt-get`; `runners.txt` still empty.
  - **all at once**: 72 GB total, available enough for 2 runners but not 4, `--leger` → refused, and not one runner was added (log has no `config.sh`).
  - **nothing to add on a full disk**: project fully installed, then `$FAKE/df` at 1 % free → code 0, runners untouched.
  - **exact fit**: available = required → installs; one MB less → refused.
  - **`df` unreadable** (`$FAKE/df` holding garbage) → code ≠ 0, nothing installed.
  - **half-installed, cut before registration** (criterion 9): first run with `FAKE_CONFIG_FAILS=1` (fails on runner 1); assert `.installing-phoibe-prive-1` exists. Second run: output names `devbox-prive-1` as removed, code 0, two runners online, no marker left.
  - **half-installed, cut after registration**: after a good first run, put back `.installing-phoibe-prive-2`, set runner 2 `offline` in `runners.txt` → second run: its `systemctl disable --now` is logged, `gh api -X DELETE …/actions/runners/<id>` is logged, the folder was recreated, two runners online at the end; runner 1's folder, service file and GitHub line are byte-identical before/after.
  - **marker but runner online**: put back the marker with runner 2 `online` → no `DELETE`, no `systemctl disable`, folder kept, marker gone.
  - **light runner cut at the incident** (no marker): `--leger` installed, then empty `phoibe-prive-leger/.runner` removed and its line set `offline` → relaunch with `--leger` removes its GitHub entry and reinstalls it.
  - **others never move**: with `isolatedRunner('wheel-1', 'phoibe/prive')` (hand-written service) and with a marker `.installing-phoibe-autre-1` plus a folder `phoibe-autre-1` of another project: after a relaunch that cleans a half-installed runner, the hand-made runner's folder and service file are unchanged and never the target of `rm`/`disable`/`DELETE` in the log; the other project's marker and folder are still there.
  - **full disk and half-installed**: marker present, `$FAKE/df` too small → the half-installed runner is removed first (logged before the refusal), then refused with the three figures.
- [ ] **Step 2:** `node --test test/dev-server.test.mjs` → new tests fail, the existing ones pass (fake `df` default).
- [ ] **Step 3: implement.** Keep the existing functions; `clean_leftovers` and the light-runner « folder left by an install cut halfway » branch stay as the net for old leftovers.
- [ ] **Step 4:** `node --test test/dev-server.test.mjs` green; `bash -n scripts/dev-server.sh`; `shellcheck scripts/dev-server.sh` if available. Commit `feat(dev-server): space check before adding runners, half-installed runner removed on relaunch (#745)`.

### Task 3: the server reports its free space — sequential (after task 2: same script, same test file)

**Files:** Modify `scripts/dev-server.sh`, `test/dev-server.test.mjs` (the `run` helper gains `DEV_SERVER_LIB: join(fake, 'lib')` in its env).

**Interfaces — Produces (`scripts/dev-server.sh`):**
- `FACTORY_REPO=phoibe/factory`, `DISK_VAR=FACTORY_DEV_DISK`, `LIB_DIR=${DEV_SERVER_LIB:-/usr/local/lib/factory-dev-server}` (set in `check_machine`).
- `install_disk_report` (called in `main` right after `check_space`, on every run, idempotent):
  1. mount = sixth column of `root df -Pk "$(space_target)"` (the account that runs the timer cannot look inside the runners' home, but can measure its mount point);
  2. writes, as the administrator (root-owned, mode 755, so no job can rewrite it), `$LIB_DIR/disk-report.sh` from a quoted heredoc, and `$LIB_DIR/disk-report.conf` (`MOUNT=…`, `REPO=…`, `VAR=…`);
  3. writes `$SYSTEMD_DIR/factory-dev-disk.service` (`Type=oneshot`, `User=<the account running this command>`, `ExecStart=$LIB_DIR/disk-report.sh`) and `factory-dev-disk.timer` (`OnBootSec=1min`, `OnUnitActiveSec=5min`, `WantedBy=timers.target`), `daemon-reload`, `enable --now` the timer;
  4. runs the reporter once now; on failure `warn` in French that the panel will show « place libre inconnue » until the GitHub login of the server is renewed (`gh auth login`) and the command relaunched. Never `die` here: the runners matter more than the reading.
- The reporter (`disk-report.sh`), complete behaviour: reads its `.conf`; `used` = fifth column of the second line of `df -Pk "$MOUNT"` without `%`; not an integer 0..100 → exit 1 **without** publishing; else `gh variable set "$VAR" --repo "$REPO" --body "{\"free\":$((100 - used)),\"at\":$(date +%s)}"`. It prints nothing but `gh`'s own error, writes no file, takes no argument.

- [ ] **Step 1: failing tests** in `test/dev-server.test.mjs`:
  - after `run(['phoibe/prive'])`: `lib/disk-report.sh` exists and is executable; `systemd/factory-dev-disk.timer` and `.service` exist; the service's `User=` is not `factory-runner` nor the runners' account; the log has `systemctl enable --now factory-dev-disk.timer` and one `gh variable set FACTORY_DEV_DISK --repo phoibe/factory` line whose body parses as JSON with an integer `free` and a recent `at`.
  - the generated reporter, executed by the test (`execFile('bash', [reporter])`, same stub `PATH`, `$FAKE/df` = 88 % used) → the log line's body has `free === 12`; with `$FAKE/df` garbage → exit ≠ 0 and no `gh variable set` line; the body never contains anything but the two numbers (assert its keys are exactly `free`, `at`).
  - a second `run` rewrites the same files (idempotent), no second timer.
  - `gh variable set` failing (new env `FAKE_VARIABLE_FAILS=1` in the fake `gh`) → the command still ends with code 0 and its output contains « place libre inconnue ».
  - the reporter text contains no `rm`, no `sudo`, and no project name (`assert.doesNotMatch(text, /prive/)`).
- [ ] **Step 2:** `node --test test/dev-server.test.mjs` → new tests fail.
- [ ] **Step 3: implement.** Add the `variable set` case to `test/fixtures/fake-dev-server/gh` (logs like the rest).
- [ ] **Step 4:** green; `bash -n`; commit `feat(dev-server): the server reports its free space every 5 minutes (#745)`.

### Task 4: the panel shows the space, the banner and the card mention — parallelizable

**Files:** Modify `panel/machine.mjs`, `panel/screen-rules.mjs`, `panel/screen-board.mjs`, `panel/index.html`, `panel/style.css` (only if the existing `.runner-alert` box cannot be reused as is). Tests: `test/panel-machine.test.mjs`; create `e2e/dev-disk.e2e.mjs`; update the three places that wait for the exact text « Serveur de dev : en ligne. » (`test/panel-machine.test.mjs:31`, `e2e/machine.e2e.mjs`, `e2e/advanced-settings.e2e.mjs`). Read `DESIGN.md` first; reuse existing tokens and the orange `.runner-alert` box (no button, no help line).

**Interfaces — Produces (`panel/machine.mjs`, pure):**
- `diskOf(status, now = Date.now()): { free: number | null, low: boolean, full: boolean }` — `status.disk` when `status.checkedAt` is younger than `FRESH_MS`; otherwise `{ free: null, low: false, full: false }`.
- `diskBanner(status, now): string | null` — full: the banner-full wording, or « Serveur de dev presque plein : place libre inconnue. Les tâches passent sur les machines GitHub. » when `free` is null; low with a figure: the banner-low wording; else `null`.
- `CARD_FULL = 'serveur de dev presque plein : contrôles sur les machines GitHub'`; `diskCardNote(status, hash, now): string | null` — `CARD_FULL` when `status.projects[hash].reason === 'full'` and the status is fresh, else `null`.
- `machineLine`: `reason === 'online'` → « Serveur de dev : en ligne, N % de place libre. » or « Serveur de dev : en ligne, place libre inconnue. » (tone `ok`); `reason === 'full'` → « Serveur de dev presque plein : N % de place libre, GitHub en secours. » (« place libre inconnue » when null; tone `warn`). Other lines unchanged.

**Wiring:** `panel/index.html` gets `<div id="disk-alert" role="status" hidden></div>` beside `#runner-alert`. In `screen-rules.mjs`, `refreshRunnerAlert` (which already reads `status.json` every 15 min for the session) fills `#disk-alert` from `diskBanner`, rebuilt only when its text changes, and keeps the status for the cards; `provide('diskCardNote', () => …)` answers for `app.current` only when the kept status was read for it (`machine.repo === app.current.repo.full_name`), and `call('renderBoard')` runs when that note changes. In `screen-board.mjs`, a card in lane `working` with `c.column === 'checks'` shows the note as one muted line under its status line. The banner shows whichever project is open (the server is shared); the card note only on the projects concerned. New module-level memory (banner text shown, last note) is cleared in the existing `onReset` of `screen-rules.mjs`, which also hides `#disk-alert`; session and project are re-checked after each `await` exactly as `refreshRunnerAlert` and `loadMachine` do today.

- [ ] **Step 1: failing unit tests** in `test/panel-machine.test.mjs`: `diskBanner` → exact wordings for `{12,low}` and `{4,low,full}`, the full sentence with `{7,low,full}` (7 %), `null` for `{22}`, for no `disk`, for `{free:null,low:true,full:false}`, and for a status checked 3 h ago; `diskCardNote` → `CARD_FULL` only for `reason: 'full'`, `null` for `online`/`offline`/another hash/stale status; `machineLine` → contains « 42 % de place libre » when online with a figure, « place libre inconnue » when online without `disk`, « presque plein » and tone `warn` for `full`.
- [ ] **Step 2: failing journeys** `e2e/dev-disk.e2e.mjs` (French names taken from the criteria; `withPanel({ factoryFiles: { 'status.json': … } })` as in `e2e/runner-alert.e2e.mjs`; wait on locators, no fixed sleep):
  - « le panneau affiche la place libre du serveur de dev » (criterion 1: the settings line carries the figure);
  - « sans relevé, le panneau affiche place libre inconnue et aucun bandeau » (criterion 2);
  - « sous 15 %, le bandeau s'affiche avec le chiffre » (criterion 3, exact banner-low wording);
  - « sous 5 %, le bandeau dit presque plein et la carte en contrôles l'indique » (criterion 4, exact banner-full and card wordings; a card of another column has no mention);
  - « à 7 % la mention reste, au-dessus de 10 % elle disparaît et le bandeau garde le chiffre » (criterion 5: status changed between two reads, like `e2e/machine.e2e.mjs` does);
  - « au-dessus de 15 %, le bandeau disparaît » (criterion 6);
  - « le bandeau tient sur téléphone de 320 à 390 px » : for each width of `WIDTHS` (imported from `e2e/phone-widths.e2e.mjs`) with the longest banner and the card note: `document.documentElement.scrollWidth <= innerWidth`, and the banner's and the note's `scrollWidth <= clientWidth`;
  - « se déconnecter retire le bandeau » (the next session never sees it).
- [ ] **Step 3:** `node --test test/panel-machine.test.mjs` and `node --test e2e/dev-disk.e2e.mjs` → fail.
- [ ] **Step 4: implement**, then update the three existing exact-text expectations.
- [ ] **Step 5:** `npm test` (`panel-session`, `panel-after-await`, `phone-widths`, `panel-imports` included), `node --test e2e/dev-disk.e2e.mjs e2e/machine.e2e.mjs e2e/runner-alert.e2e.mjs e2e/advanced-settings.e2e.mjs e2e/phone-widths.e2e.mjs`, `npm run test:a11y` green. Commit `feat(panel): free space of the dev server, banner and card mention (#745)`.

### Task 5: owner guide, whole-suite check — sequential (after tasks 1, 3 and 4)

**Files:** Modify `docs/serveur-de-dev.md`. `GLOSSARY.md` only if a term used in the code or the guide is missing (« place libre du serveur de dev », « alerte de place », « serveur de dev presque plein », « secours GitHub » are already there: expected no change). `STACK.md`: no change.

- [ ] **Step 1: failing test** — extend « the French guide gives the command… » in `test/dev-server.test.mjs`: the guide mentions `place libre`, `presque plein`, `15 %`, `5 %`, `10 %`, and « place libre inconnue »; it still matches none of `systemd|apt-get|svc\.sh|config\.sh`, and now also none of `timer|df `.
- [ ] **Step 2: write** in `docs/serveur-de-dev.md` (French, vouvoiement):
  - a section « La place libre du serveur » after « Ce qui se passe ensuite » : the server reads its own free space every 5 minutes; **relaunch the install command once on the server** to switch it on (until then « place libre inconnue », nothing changes); the three notifications and when; the banner; under 5 % new jobs go to GitHub's machines (quota is used meanwhile), jobs already started finish, back above 10 %; the card mention; nothing is deleted to make room;
  - in « Ce que fait la commande » : before adding runners it checks the space for all of them at once and refuses with three figures (free, needed, missing) without writing anything; after an interrupted install it says which runner it removes, removes it entirely, then starts again; it never touches a working runner, a busy one, or one installed by hand;
  - FAQ : « Le panneau affiche "place libre inconnue" » (relaunch the command; if the server's GitHub login expired, the command says how to renew it); update the entry about an interrupted install;
  - « Pour la technique » : the `FACTORY_DEV_DISK` variable of the factory (`{"free":…,"at":…}`, written by the server with the GitHub login already on it), `disk` and `reason: "full"` in `status.json`, a reading older than 30 min counts as unknown, one dev server only.
- [ ] **Step 3:** `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`, `npm run test:e2e`, `npm run test:a11y` all green on the merged branch. Commit `docs(dev-server): free space, alerts and safe install (#745)`.
