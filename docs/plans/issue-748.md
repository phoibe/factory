# Dev server: one shared copy of the runner software (issue #748, tranche 2 of #745) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every runner of the dev server uses one root-owned copy of the GitHub runner software; `scripts/dev-server.sh` installs new runners on it and moves the project's existing runners to it one by one (idle first, online check, rollback, resume), hand-installed runners only after « oui ».

**Architecture:** The shared copy is `$SHARED_DIR/<version>/` (default `/home/factory-runner-software/2.x.y`, root:root, no write bit for group/other), unpacked by root from the root-owned archive cache. Each runner folder keeps its own files (`.runner`, `.credentials*`, `.env`, `.path`, `_work`, `_diag`, the small top-level scripts, copied as the runner's account), and its `bin/` and `externals/` are **hard-link trees** of the shared copy made by root (`cp -al`): directories owned by root, every file the same root-owned inode as the shared one. Runners are registered with `config.sh --disableupdate` (migrated runners get `"disableUpdate": true` in their `.runner`), so they never update themselves; the install command updates the shared copy and switches the runners.

**Why this design (3 lines):** Symlinking `bin` does not work: the runner takes as its own folder the parent of its real `bin` (`HostContext`: `Root = Parent(dirname(entry assembly))`, the .NET host resolves links), so it would look for `.runner` in the shared folder; a hard-link tree is a real folder at the runner's own path, needs no change to any service file (hand-written ones included) and works for container jobs that mount `externals`. A file of the tree can be written by nobody but root (root-owned inode, mode without `w` for others; directories root-owned), whereas the runner account still owns its folder, as today, so it can only ever damage its own runner. Old versions can be deleted from `$SHARED_DIR` at any time: runners still linked to them keep their files (an inode lives until its last link goes), so no other project's runner is ever touched. `.runner`'s `disableUpdate` is what the runner sends GitHub at each poll (`MessageListener` → `GetMessageAsync(…, _settings.DisableUpdate)`), so editing it has the same effect as `--disableupdate`.

**Tech Stack:** bash (`scripts/dev-server.sh`), coreutils `cp -al`, `stat -c %i/%h/%d`, `du -sk`; tests `node --test` with fake commands. No new dependency; `STACK.md` unchanged.

**Spec:** issue #748, LAST `<!-- factory-spec -->` comment (version 1). ADR `docs/adr/0053-une-seule-copie-du-logiciel-des-runners-a-l-administrateur-du-serveur.md`. Previous slice: `docs/plans/issue-745.md`.

## Shared contract (all tasks code against this)

- Paths (set in `check_machine`, overridable for tests): `SHARED_DIR=${DEV_SERVER_SHARED:-/home/factory-runner-software}`, `STATE_DIR=${DEV_SERVER_STATE:-/var/lib/factory-dev-server}` (root, mode 700). `$SHARED_DIR` root:root 755; `$SHARED_DIR/.stage` root 700 (every unpack, link tree and registration is built there, on the same disk as the shared copy, then moved into place with `mv -T`). `/home` is root-owned all the way: no account can swap the shared copy.
- Times (seconds, overridable): `POLL=${DEV_SERVER_POLL_SECONDS:-10}`, `IDLE_WAIT=${DEV_SERVER_IDLE_WAIT_SECONDS:-1800}`, `ONLINE_WAIT=${DEV_SERVER_ONLINE_WAIT_SECONDS:-180}`. Every wait loop checks at least once even when its limit is 0.
- A runner is **on the current copy** when `stat -c %i "$dir/bin/Runner.Listener"` equals that of `$SHARED_DIR/<latest>/bin/Runner.Listener`; it holds a **private copy** when that file's link count (`%h`) is 1. A folder without `bin/Runner.Listener` is not a runner layout: never switched, no message.
- **Software items** of a runner folder = every top-level entry of `$SHARED_DIR/<version>` (`bin`, `externals`, `config.sh`, `run.sh`, `env.sh`, `safe_sleep.sh`, `run-helper.*.template`, …) plus `runsvc.sh` when the folder has one (it hard-codes the node folder, `node20` → `node24`: it must come from the new `bin/runsvc.sh`). Nothing else of the folder is ever moved: `_work`, `_diag`, `.runner`, `.credentials*`, `.env`, `.path`, `.service`, `svc.sh` stay in place.
- **Factory runner** = folder `$RUNNER_HOME/$SLUG-<n>` holding runner `${PREFIX}<n>`, or `key_dir <n>` holding `key_name <n>`. Every other runner of this project with a folder here is **hand-installed**.
- **Switchable** (both kinds): folder not owned by root; its service found (`hand_unit` or `svc_unit`, else the unit `start_on_boot` wrote) and that unit has a `User=` that is not root; that account is `$RUNNER_USER`, `$KEY_USER`, or passes `isolated`; folder on the same disk as `$SHARED_DIR` (`stat -c %d` of the nearest existing ancestors); not on the current copy. Anything else is left exactly as it is, with one warn line saying why (administrator, account with too many rights, other disk).
- **Root never reads, copies or edits a file inside a runner folder** (its jobs can rewrite it): root only renames (`mv -T`), creates the root-owned link trees, and deletes (`rm -rf`, which never follows links). Copies into the folder and edits of `.runner` are done as the runner's own account (`in_dir_as`).
- One switch, in order: save labels → drain → wait idle → `systemctl stop <unit>` → move aside → link in → copy scripts → `disableUpdate` → `systemctl start <unit>` → wait online → finish. Intermediate state on disk: `$STATE_DIR/switch-<github id>` (root 600; line 1 `<repo> <runner name>`, line 2 the custom labels, comma-separated) and `$dir/.factory-old/` (root 700: the old software items, plus `.added` listing items that did not exist before). The runner's `.runner` backup is `$dir/.runner.factory-old`, made by its account.
- **Drain**: custom labels = the runner's labels minus `self-hosted Linux X64 ARM64 ARM`; saved in the state file, then `gh api -X DELETE repos/$REPO/actions/runners/<id>/labels`; restored with `gh api -X PUT …/labels -f 'labels[]=…'` (once per label) when the switch ends, succeeds or not. No custom label: nothing removed.
- **Idle** = GitHub lists the runner `busy=false` on two consecutive reads (`list_runners`, paginated). **Online** = GitHub lists it `online`.

## Global Constraints

- SENSITIVE: the server also runs a stack placing real stock orders. The command touches only this project's runners (runners GitHub lists for `$REPO` whose `.runner` names `$REPO`), hand-installed ones only after « oui », and in `$SHARED_DIR` only folders named `^[0-9]+\.[0-9]+\.[0-9]+$` and `.stage`. Never a unit file of a hand-installed runner, never a firewall rule, never `_work`, never another project's runner, state file or folder.
- A job is never cut: a runner is stopped only when idle on GitHub and with no job process of its own on the server (the drain alone does not keep jobs away: code jobs ask only `self-hosted`); one still busy after `IDLE_WAIT` gets its labels back, is skipped, and is named as « à faire à la prochaine relance ».
- An old copy is deleted only after the runner is seen online on GitHub; otherwise it is put back exactly as before (same files, same `.runner`, same labels, service started again) and the command stops naming that runner. Runners already switched stay switched.
- The registration key stays root's only (« Pièges connus »): `config.sh` is run by root in `$SHARED_DIR/.stage/…` (root-only), the folder then given to its account; never the key in another account's environment or command line. `test/dev-server.test.mjs` « every runner is registered by root alone » stays green unchanged.
- The key account and the code account can read the shared copy and write none of it; the code account still cannot enter the key account's folders (`verify_separation`).
- Every GitHub list is read on all its pages (`list_runners` already uses `--paginate`).
- Tests never touch the real system: fake commands on `PATH` (`test/fixtures/fake-dev-server/`), every server path through a `DEV_SERVER_*` override into the temp folder; no fixed sleeps (`DEV_SERVER_POLL_SECONDS=0`, the fakes count reads); no exact-message matching except the owner-fixed answer « oui ».
- The factory is public: no project name nor server path in any file of the repository other than the test fixtures' fake names (`phoibe/prive`, `phoibe/autre`); messages give runner names and sizes only.
- Owner-facing messages and docs in French, vouvoiement, plain words (no « lien dur », « inode », « systemd », « label » outside « Pour la technique »). Code and comments in English.
- Run tests with `npm test` or `node --test test/dev-server.test.mjs`, never a bare `node --test`. Each test written first and seen red. At the end `npm test`, `npm run lint`, `npm run typecheck` green (`bash -n scripts/dev-server.sh`, and `shellcheck` if installed).
- Do not edit `.factory/` nor `.claude/skills/`.

## Review Focus

- **Command cut at any step of a switch** (Ctrl-C, SSH lost, GitHub call failing once): the relaunch must leave no runner half-switched and give every drained runner its labels back. Test in task 2 (`$FAKE/fail-once` at each of: label removal, stop, start, label restore).
- **A runner that takes a job between « idle » and the stop** (a hand runner with only default labels cannot be drained): the second idle read must catch it and the runner is not stopped. Test in task 2 (busy on the second read only).
- **A job of another runner of the same account planting links in the folder being switched** (`bin` or `externals` replaced by a symlink to a folder outside): root moves the link itself, never writes through it, and a rollback puts the link back; the target is unchanged. Test in task 2.
- **A new runner version between two runs**: this project's runners move to it, the old version folder is deleted, and a runner of another project still linked to the old version keeps every file. Test in task 1 (shared copy) and task 2 (switch of an up-to-date-before runner).
- **The owner's answer**: « oui », « Oui », « OUI » with spaces accept; « o », « yes », « non », empty line and end of input refuse without stopping the command. Test in task 3.
- Accepted, not tested: while the only online runner of a family is being switched (other one already offline), the 15-minute check may count none online and move the project to GitHub's machines for that check (existing behaviour of a stopped runner). Two installs launched at the same time on one server are not supported (as before).

---

### Task 1: the shared copy, and new runners linked to it — séquentielle (first)

**Files:** Modify `scripts/dev-server.sh`, `test/dev-server.test.mjs`, `test/fixtures/fake-dev-server/{tar,stat,key-access.bash,gh}`.

**Fixtures:**
- `gh`: `api repos/actions/runner/releases/latest` answers `v${FAKE_RUNNER_VERSION:-2.329.0}`.
- `tar`: the « runner » also has `bin/Runner.Listener` (a few bytes), `externals/node24/bin/node`, `run.sh`, `env.sh`; its `config.sh` writes `"disableUpdate": true` into `.runner` when given `--disableupdate`.
- `stat`: `-c %U` as today; any other format runs the real `/usr/bin/stat`, except `-c %d <path>` prints `99999` when `$FAKE/other-disk` holds a prefix of the path.
- `key-access.bash`: `test -w` as an account other than root fails on any path under `$DEV_SERVER_SHARED`, and on `*/bin`, `*/bin/*`, `*/externals`, `*/externals/*` under `$DEV_SERVER_ROOT` / `$DEV_SERVER_KEY_ROOT`, unless `FAKE_SHARED_OPEN=1`.
- `run` and `sourced` helpers: add `DEV_SERVER_SHARED: join(fake,'shared')`, `DEV_SERVER_STATE: join(fake,'state')`, `DEV_SERVER_POLL_SECONDS: '0'`. The `required(n, total)` helper becomes: `700 MB (shared copy, absent) + n × 50 MB + 250 MB (archive) + 5 %`, with an option `{ shared: true }` dropping the 700 MB and the archive.

**Interfaces — Produces (`scripts/dev-server.sh`):**
- `RUNNER_OWN_MB=50` (a new runner's own folder before its first job); `RUNNER_MB=700` now means one full copy (the shared one, or a runner on another disk).
- `latest_version` → `2.329.0` (one `gh api repos/actions/runner/releases/latest` per run, kept in `LATEST`); `runner_archive` uses it.
- `shared_copy` → `$SHARED_DIR/$(latest_version)`.
- `ensure_shared_copy` → when `$(shared_copy)/bin/Runner.Listener` is missing: unpack the cached archive in a new `$SHARED_DIR/.stage/` folder, `chown -R root:root`, `chmod -R u-s,g-s,go-w`, `mv -T` into place; then delete the other `$SHARED_DIR/<x.y.z>` folders (pattern only). Called in `main` after `install_software` when `additions + switches > 0`. Idempotent.
- `same_disk <a> <b>` → succeeds when the nearest existing ancestors of both have the same `stat -c %d`.
- `runner_dependencies` → runs `bin/installdependencies.sh` as root from `$(shared_copy)` (root-owned, never a runner folder), once per added runner as today.
- `add_runner <user> <name> <dir> [flags…]` (same signature): marker as today; then in a `$SHARED_DIR/.stage/` folder: `runner/bin` and `runner/externals` by `cp -al` from the shared copy (`cp -a` when `! same_disk "$dir" "$SHARED_DIR"`, with a warn line), the other top-level files copied; `config.sh … --disableupdate --replace` as root there (key kept by `root_keep_key`, unchanged); `chown "$user:"` the folder and `chown -R "$user:"` every entry except `bin` and `externals`; `mv -T` into `$dir`.
- `on_current <dir>` → succeeds when the folder's `bin/Runner.Listener` is the shared copy's inode.
- `check_space <additions> <switches>` → need = (700 MB if `$(shared_copy)` is missing and `additions + switches > 0`) + `additions × 50 MB` (× 700 MB for runners whose home is on another disk than `$SHARED_DIR`) + 250 MB when the archive must be downloaded for that; nothing to do when need = 0; refusal message unchanged in form (three sizes), « pour ajouter N runners » and/or « pour passer les runners à la copie partagée ». `disk_kb` measures the disk of `$SHARED_DIR`'s nearest existing ancestor. `main` passes `0` as switches until task 2.
- `verify_separation` also proves, as `$RUNNER_USER` and as `$KEY_USER`: `test -r` succeeds on `$(shared_copy)/bin/Runner.Listener` (control), and `test -w` fails on `$SHARED_DIR`, `$(shared_copy)`, `$(shared_copy)/bin`, `$(shared_copy)/bin/Runner.Listener`, and on `bin` and `bin/Runner.Listener` of each runner of that account for this project; otherwise `die` (« la copie partagée du logiciel des runners pourrait être modifiée par une tâche : je m'arrête »). Skipped when the shared copy does not exist.

- [ ] **Step 1: failing tests** in `test/dev-server.test.mjs`:
  - **new runners share one copy** (criterion 1): after `run(['phoibe/prive'])`, for the 2 code and 2 key runners, `statSync(dir/bin/Runner.Listener).ino === statSync(shared/<v>/bin/Runner.Listener).ino` and `nlink >= 5`; same for `externals/node24/bin/node`; each runner's `.runner` holds `"disableUpdate": true`; the log has 4 `config.sh … --disableupdate`.
  - **registered by root in the shared stage**: every `tar -xzf … -C <dest>` and every `config-as` happens with `<dest>` under `shared/.stage/` or `cache/stage/`, both logged `chmod 700`; update the existing « unpacked and registered outside the temporary folder » test to accept either stage. « every runner is registered by root alone » unchanged and green.
  - **only one copy, even for two projects**: run for `phoibe/prive`, then `phoibe/prive-web` with the same fake: one `shared/<v>` folder, one `tar -xzf` into `shared/.stage` in total.
  - **a new version**: run for `phoibe/prive-web` (shared copy 2.329.0), then with `FAKE_RUNNER_VERSION=2.330.0` a run for `phoibe/prive` (adds its runners) → `shared/2.329.0` is gone, `shared/2.330.0` exists and holds the new runners' inodes; every file of the `phoibe/prive-web` runners is still there and readable, their folders unchanged (same listing, same inodes).
  - **nothing to add and up to date**: second run → no `tar`, no `cp -al`, no `curl` in the log.
  - **space**: the existing refusal tests pass with the new `required` (first install: 700 + 4 × 50 + 250 MB + 5 %); with the shared copy already there, adding 1 runner on a disk with `required(1, total, { shared: true })` free installs, 1 MB less refuses.
  - **another disk**: `$FAKE/other-disk` = the runners' folder → the new code runners hold a full copy (`nlink === 1`), still root's (`.owner` of `bin` is `root`), a warn line; the space need counts 700 MB each.
  - **a job cannot change the shared copy** (criterion 7): normal run says « Séparation vérifiée »; with `FAKE_SHARED_OPEN=1` → code ≠ 0, no « C'est prêt », the message names the shared copy (match `/copie partagée/`).
- [ ] **Step 2:** `node --test test/dev-server.test.mjs` → the new tests fail.
- [ ] **Step 3: implement** the interfaces above.
- [ ] **Step 4:** `node --test test/dev-server.test.mjs` green (old tests included); `bash -n scripts/dev-server.sh`. Commit `feat(dev-server): one shared copy of the runner software for new runners (#748)`.

### Task 2: the project's factory runners move to the shared copy, one at a time — séquentielle (après la tâche 1)

**Files:** Modify `scripts/dev-server.sh`, `test/dev-server.test.mjs`, `test/fixtures/fake-dev-server/{gh,systemctl}`.

**Fixtures:**
- `gh`: `api -X DELETE …/runners/<id>/labels` keeps only the default labels on that line; `api -X PUT …/runners/<id>/labels -f labels[]=…` sets default + given labels; busy count: `$FAKE/busy/<name>` holds how many more list reads show that runner busy (`-1` = always), decremented at each read of the list.
- `systemctl stop <unit>` → the runner whose name ends the unit (`actions.runner.<slug>.<name>.service`) goes `offline` in `runners.txt`; `start <unit>` → `online`, unless its name is a line of `$FAKE/never-online` (`*` = all). `enable`, `disable` unchanged.
- `gh`: `$FAKE/busy-from/<name>` = `k n`: counting the list reads after that runner's labels DELETE, reads k to k+n−1 show it busy (a job taken just before the drain).
- `gh` and `systemctl`: when `$FAKE/fail-once` exists and the call (`"$(basename "$0") $*"`) matches its regex, delete the file and exit 1.
- Test helper `privateCopy(fake, dir)`: replaces `dir/bin` and `dir/externals` by plain copies (new inodes, owner `factory-runner`), as an install from before this version left them.

**Interfaces — Produces (`scripts/dev-server.sh`):**
- `switch_candidates` → one tab-separated line per runner of this project with a folder here: `switch <id> <name> <dir> <unit> <owner> <factory|hand>`, or `skip <name> <reason>` (`root`, `account`, `disk`, `nounit`); none for folders already on the current copy or without `bin/Runner.Listener`.
- `count_switches` → number of `switch` lines (hand ones included: the space is checked before the question). `main`: `check_space "$additions" "$(count_switches)"` (assignment first, as for `additions`).
- `gain_kb <dir>` → `du -sk` of `bin` + `externals` when the folder holds a private copy, else 0.
- `switch_one <id> <name> <dir> <unit> <owner>` → 0 switched; 2 still busy after `IDLE_WAIT` (labels back, nothing else changed); not online after `ONLINE_WAIT` → `undo_switch`, restart, wait online once more, then `die` naming the runner (and saying whether it is back online).
- `undo_switch <dir> <owner>` → for each entry of `.factory-old` but `.added`: `rm -rf "$dir/<e>"` then `mv -T` it back; `rm -rf` each name in `.added`; as the account, `.runner.factory-old` back to `.runner`; `rm -rf .factory-old`.
- `finish_switch <dir> <owner>` → `rm -rf "$dir/.factory-old"`, as the account `rm -f .runner.factory-old`.
- `no_self_update <dir> <owner>` → as the account: back up `.runner` to `.runner.factory-old` (only if none), then make it hold `"disableUpdate": true` (replace a `false`, or insert after the first `{`), every other byte (BOM included) unchanged.
- `resume_switches` → first thing after `runner_names` (before `clean_half_installed`): for each `$STATE_DIR/switch-*` whose line 1 names `$REPO` and each `.factory-old` in a folder `local_dir` gives for this project (owner = `stat -c %U` of the folder, unit as `switch_candidates` finds it): runner online → `finish_switch`; else `systemctl stop`, `undo_switch`, `systemctl start`; then labels restored and state file removed, with one line per runner (« Runner X : passage interrompu, terminé » / « remis comme avant »). State files of other projects are never read past line 1.
- `switch_runners` (after `ensure_key_runners`, before `verify_separation`) → announces the factory runners to move and the total gain (`in_go`), switches them one at a time (code runners, then key runners), then says « N runners passés à la copie partagée, X Go gagnés » and names the ones left for the next run. Hand lines are only listed as « installés à la main : pas touchés » until task 3.

- [ ] **Step 1: failing tests** in `test/dev-server.test.mjs`:
  - **factory runners move** (criterion 2): first run, `privateCopy` on the 4 runners, relaunch → code 0; all 4 on the shared inode; all 4 `online` in `runners.txt` with their labels as before (`factory-dev`, `factory-cles`); output has a size in Go and the number 4; each runner's `_work/keep` file (created before) still there; the unit files of all runners byte-identical; `.runner` = before + `"disableUpdate": true` only; no `.factory-old`, no `.runner.factory-old`, `state/` empty. In the log, per runner, `labels` DELETE < `systemctl stop` < `systemctl start` < labels PUT, and the stop of the second runner comes after the start of the first.
  - **busy runner** (criterion 5): runner 1 with `$FAKE/busy/devbox-prive-1` = 3 → its `systemctl stop` comes after the 4th list read (assert no stop before the busy count is spent); with `-1` and `DEV_SERVER_IDLE_WAIT_SECONDS=0` → never stopped, labels back, still private copy, output names it, the others switched, code 0.
  - **turns busy on the second read**: `$FAKE/busy-from/devbox-prive-1` = `2 2` → its `systemctl stop` comes after at least 5 list reads following its labels DELETE (never between).
  - **not online again** (criterion 6): `never-online` = `devbox-prive-2` → code ≠ 0, output names `devbox-prive-2`; its folder has its private `bin`/`externals` (same inodes as before), `.runner` byte-identical, labels back, a `systemctl start` after the undo; runner 1 (switched before) stays on the shared copy.
  - **cut at each step**: for each regex in `labels$` (DELETE), `^systemctl stop`, `^systemctl start`, `-X PUT .*labels` → first relaunch fails (code ≠ 0); second relaunch → code 0, the 4 runners on the shared copy, online, labels as before, no `.factory-old`, `state/` empty.
  - **planted links**: before the relaunch, `externals` of runner 1 replaced by a symlink to `outside/` (a temp folder with a file) → after the switch `outside/` still holds its file; with `never-online` the undo puts the symlink back as it was.
  - **already up to date**: a third run → no `systemctl stop`, no labels call.
  - **new version**: after a full run, relaunch with `FAKE_RUNNER_VERSION=2.330.0` → the 4 runners on the `shared/2.330.0` inode, online, labels as before; `shared/2.329.0` gone; the output announces 4 runners and a gain of `0,0 Go`.
  - **space** (spec « place nécessaire »): private copies, no shared copy yet, disk too small for 700 MB + 5 % → refused with three sizes before any `labels` or `systemctl stop` call, folders unchanged.
  - **another project's switch state is never touched**: `state/switch-999` naming `phoibe/autre`, a `.factory-old` in `runners/phoibe-autre-1/` → both still there after a run for `phoibe/prive`.
- [ ] **Step 2:** `node --test test/dev-server.test.mjs` → the new tests fail.
- [ ] **Step 3: implement** the interfaces above.
- [ ] **Step 4:** `node --test test/dev-server.test.mjs` green; `bash -n`. Commit `feat(dev-server): move the project's runners to the shared copy one at a time (#748)`.

### Task 3: hand-installed runners after « oui » — séquentielle (après la tâche 2)

**Files:** Modify `scripts/dev-server.sh`, `test/dev-server.test.mjs` (test helper `isolatedRunner` gains a `bin/Runner.Listener` and `externals/` private copy, an optional firewall file `$FAKE/firewall` that nothing may write).

**Interfaces — Produces (`scripts/dev-server.sh`):**
- `ask_yes <question>` → succeeds only for « oui » (case and spaces ignored); any other answer, an empty line or the end of input → fails, never `die`.
- `switch_runners` → when there are `hand` lines, before switching anything: shows for each hand runner its name and the space it frees, the total, says its automatic start and its firewall stay as they are, then `ask_yes "Faire passer ces runners installés à la main à la copie partagée ? Répondez « oui » pour continuer :"`. « oui » → they are switched after the factory runners, same `switch_one`, using their own unit (`hand_unit`/`svc_unit`) for stop/start only; no → « Runners installés à la main laissés tels quels : relancez la commande pour les faire passer plus tard », the command goes on and ends normally. The `skip` reasons are shown in the same list.
- No other change: `start_on_boot` already never rewrites a hand-written unit.

- [ ] **Step 1: failing tests** in `test/dev-server.test.mjs` (hand runner from `isolatedRunner('main-dev-prive', 'phoibe/prive')`, online):
  - **without « oui »** (criterion 3): no answer, then `answers: ['non']`, then `answers: ['']` → code 0; output names `main-dev-prive` and a size in Go; its folder (every file, inodes of `bin`), its unit file and `$FAKE/firewall` byte-identical; no labels call, no `systemctl stop` naming it.
  - **with « oui »** (criterion 4): `answers: ['oui']`, and also `[' OUI ']` → its `bin/Runner.Listener` on the shared inode, online, labels as before, unit file and firewall byte-identical, `.runner` + `disableUpdate` only; `systemctl stop`/`start` of its own unit name only (no `enable`, `disable`, `daemon-reload` naming it); the factory runners were switched first.
  - **never asked when nothing to switch**: hand runner already on the shared copy → the question is not shown.
  - **excluded hand runners**: folder owned by root (`.owner` = root), a unit without `User=`, an account in the `sudo` group (`isolatedRunner(…, { groups: 'gh-runner sudo' })`), folder on another disk (`$FAKE/other-disk`) → each listed with its reason, none switched even with « oui ».
  - **another project's hand runner**: `isolatedRunner('main-dev-autre', 'phoibe/autre')` + run for `phoibe/prive` with « oui » → its folder and unit byte-identical, never in a `stop`, `labels` or `rm` log line.
- [ ] **Step 2:** `node --test test/dev-server.test.mjs` → the new tests fail.
- [ ] **Step 3: implement.**
- [ ] **Step 4:** `node --test test/dev-server.test.mjs` green; `bash -n`. Commit `feat(dev-server): hand-installed runners move to the shared copy after the owner's « oui » (#748)`.

### Task 4: docs — séquentielle (après la tâche 3: the guide test lives in the same test file)

**Files:** Modify `docs/serveur-de-dev.md`, the French header comment of `scripts/dev-server.sh`, `test/dev-server.test.mjs` (guide test). Create `docs/adr/0059-les-runners-ne-se-mettent-plus-a-jour-seuls-la-commande-met-a-jour-la-copie-partagee.md`.

- [ ] **Step 1: failing test**: extend « the French guide gives the command… »: the owner part matches `/copie partagée/`, `/« oui »/`, `/une seule copie/i`, `/relancez la commande/`; it does not match `/lien dur|hard link|inode|disableupdate|systemd/i`; « Pour la technique » matches `/factory-runner-software/`, `/cp -al/`, `/--disableupdate/`, `/\.factory-old/`, `/switch-/`.
- [ ] **Step 2:** write the docs:
  - new owner section « Une seule copie du logiciel des runners » (before « Questions fréquentes »): what the relaunch does for a project (announces, one runner at a time, waits for a runner busy with a task, never cuts it, checks it is connected again, otherwise puts it back as before and stops saying which one), the space gained (about 680 Mo per runner), runners installed by hand (shown first, only after « oui », their automatic start and firewall unchanged, without « oui » nothing changes), an interrupted command resumes at the next relaunch, the space check before starting;
  - updates: the runners no longer update themselves; when GitHub publishes a new version, relaunch the command for each private project (GitHub stops giving tasks to a runner about a month behind); FAQ « Les tâches d'un projet restent en attente alors que ses runners sont connectés » → relaunch the command;
  - « Pour la technique »: `$SHARED_DIR` (`/home/factory-runner-software/<version>`, root, read-only for the accounts), hard-link trees (`cp -al`) and why not symlinks (the runner's folder is the parent of its real `bin`), `--disableupdate` / `"disableUpdate": true` in `.runner`, old version folders deleted (runners keep their links), the switch steps and labels drain, `.factory-old` and `/var/lib/factory-dev-server/switch-<id>` for resuming, runners on another disk than `/home` keep (or get, root-owned) a full copy;
  - ADR 0059 (one paragraph, French, like 0053): runners registered without self-update because the shared copy belongs to root; the install command updates it; consequence: relaunch per project after a GitHub release; alternative rejected: letting each runner update (it would write the shared copy, or regrow a private one).
  - header comment of `dev-server.sh`: one sentence on the shared copy and the update by relaunch.
- [ ] **Step 3:** `npm test`, `npm run lint`, `npm run typecheck` green. Commit `docs(dev-server): one shared copy of the runner software, updates by relaunch (#748)`.
