# Issue #1003 — The dev server's space banner no longer stays on a stale reading — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** when the free space changes clearly, the server's 5-minute reading starts the runners check itself (once per quarter hour at most), and the banner says at what time (Paris) the space was measured.

**Architecture:** the reporter (bash heredoc in dev-server.sh) keeps one state line in a tmpfs runtime folder and, after a successful `gh variable set`, decides on a `workflow_dispatch` of runners.yml; the check copies the reading's time into `status.json` as `disk.at` (ms); `diskBanner` prints it. No new setting, runners.yml's schedule untouched.

**Spec:** issue #1003, Spec version 1 (`node .factory/scripts/thread.mjs 1003`). **Tech:** bash, Node ESM, `node:test`, Playwright e2e.

## Global Constraints
- Thresholds are the existing ones: 15, 5, 10 (`DISK_LOW`, `DISK_FULL`, `DISK_BACK`), move of 5 points, 900 s between two attempts. Same rules when `/tmp` is the lower figure (the reporter's final `free` is what is compared).
- A launch that fails or is refused never fails the reporter nor delays the variable; `set -e` must not reach it (call the function as `launch_check || true`).
- Tests: `npm test` or `node --test test/<file>.test.mjs`, never bare; no hidden exit code. No test waits on the clock: write the state file with chosen epochs (2000 s ago / 10 s ago / in the future), never `sleep`.
- No project name anywhere new (fixtures already use the fake ones). French for every text the owner reads; English comments.
- Phone widths 320–390: « à 12 h 32 » holds together with non-breaking spaces (`à\u00a012\u00a0h\u00a032`), no style on the line.
- PR: section from `node scripts/engine-size.mjs --base origin/main`, ceiling raised with `node scripts/engine-size.mjs --write`, `<!-- factory-engine-grows -->` (waits for the owner's « ok »); tick the spec point by point; reread the thread before opening it.

## Task 1 — The reporter launches the check
Files: scripts/dev-server.sh (`disk_reporter`, `install_disk_report`, new `RUN_DIR=${DEV_SERVER_RUN:-/run}` beside `TMP_DIR`), test/fixtures/fake-dev-server/{gh,systemctl}, test/dev-server.test.mjs (`run` passes `DEV_SERVER_RUN=<fake>/run`), .github/workflows/runners.yml (comment only: also started by the server's reading).
- [ ] Fakes. gh: a case for `api -X POST repos/phoibe/factory/actions/workflows/runners.yml/dispatches -f ref=main`, placed before the `actions/runners` cases, that fails with « HTTP 403 » when `$FAKE/dispatch-fails` exists (a file, not a variable: the fake systemctl runs the service with `env -i`). systemctl: before running `ExecStart`, `mkdir -p "$DEV_SERVER_RUN/<RuntimeDirectory= of the unit>"`.
- [ ] Failing tests (helpers: `state(fake)` reads `<fake>/run/factory-dev-disk/launch`, `setState(fake, ago, base, full, result)`, `launches(log)` counts the dispatch line; free set through `$FAKE/df`):
  - no state → 1 launch, logged after `variable set`, state `<now> <free> <0|1> ok`.
  - with an `ok` state 2000 s old — launch: base 20→14, 14→15, 6→4, 30→25, 30→35, `full=1` base 8→11; no launch: 14→11, 30→26, `full=1` 4→3, `full=1` base 6→8.
  - quarter hour: base 30, free 20, attempt 600 s ago → variable sent, no launch, state unchanged; 2000 s ago → launch; attempt in the future → launch.
  - sticky `full`: state `10 s ago, base 6, full 0, ok`, free 4 → no launch but state now `full=1` with the same epoch and base; then (2000 s ago) free 8 → no launch, free 11 → launch and `full=0`.
  - refused (`dispatch-fails`): exit 0, variable sent, state `failed` with the old base; run again at once → no second attempt; aged 2000 s → tried again; then allowed → `ok` and new base.
  - broken state (`abc`, empty, 5 fields, base `101`, full `2`) counts as absent → launch. State folder missing or read-only → variable sent, no launch, exit 0. `gh variable set` fails → non-zero exit, no launch.
  - `/tmp` on its own mount and lower: the launch decision follows the `/tmp` figure.
  - installer: service has `RuntimeDirectory=factory-dev-disk` and `RuntimeDirectoryPreserve=yes`, conf has `STATE=<run>/factory-dev-disk/launch`; first install → exactly 1 launch and no warning; second install right after (state `ok`, fresh) → 0 launch, no warning; fresh `failed` state → removed, tried again; `dispatch-fails` → exit 0, « toutes les 5 minutes » still said, plus a warning naming `gh auth login`; `FAKE_VARIABLE_FAILS` → only today's warning. Existing tests (« rewrites the same reporter », the `variable set` count of 1) stay green.
- [ ] Implement in the reporter, after `gh variable set` (still what decides the exit code), a function `launch_check`:
  - read `STATE=` from the conf; empty → return. State line: `<attempt epoch> <base 0-100 or -> <full 0|1> <ok|failed>`, anything else = absent.
  - `full`: 1 when `free<5`; else the state's value, or `free<=10` without a state. If it changed and no launch follows, rewrite the state with epoch, base and result untouched.
  - wanted = no base, or `(base<15) != (free<15)`, or `base>=5 && free<5`, or `full==1 && free>10`, or `|free-base|>=5`; allowed = no state, or `now-attempt>=900`, or `attempt>now`.
  - wanted and allowed: write `<now> <base> <full> failed` (temp file in the same folder, then `mv -f`; a write that fails → return, no launch), then `timeout 30 gh api -X POST "repos/$REPO/actions/workflows/runners.yml/dispatches" -f ref=main >/dev/null 2>&1`; on success write `<now> <free> <full, cleared when free>10> ok`.
- [ ] Implement in `install_disk_report`: the two service lines, `STATE=` in the conf; before `enable --now`, `rm -f` the state as the current user unless it reads `ok` with an attempt under 900 s old and not in the future (no `root`); after a first reading that succeeded, state missing or not `ok` → `warn` in French: the server could not start the check, so the banner may lag for hours; renew with `gh auth login`, or use a token that may start Actions workflows, then rerun the command. Check that sentence against what the code really does before writing it.
- [ ] `node --test test/dev-server.test.mjs`; commit.

## Task 2 — `disk.at` in the status
Files: scripts/lib/runners.mjs, scripts/runners.mjs (`comparable`, after `next.disk`), test/runners.test.mjs, test/runners-check.test.mjs.
- [ ] Failing tests: `readDiskAt(raw, now)` → `at*1000` (integer) exactly when `readDisk` gives a number, else `null` (stale, ahead, broken, no `at`); `checkRunners` writes `disk.at` with a known figure and no `at` key with an unknown one (a carried `full` included); same figure, newer `at`, not low → no write of status.json; same figure, newer `at`, low or full → written; update the exact `disk` comparisons (runners-check l.573).
- [ ] Implement `export function readDiskAt(raw, now)`; `next.disk.at` set only when not null; `comparable` drops `disk.at` only when the disk is neither `low` nor `full`.
- [ ] `node --test test/runners.test.mjs test/runners-check.test.mjs test/server-cleanup-scope.test.mjs`; commit.

## Task 3 — The banner says the time
Files: panel/machine.mjs (`diskOf`, `diskBanner`), test/panel-machine.test.mjs, e2e/dev-disk.e2e.mjs.
- [ ] Failing tests: `at` = 2026-12-29T11:32:00Z → « Serveur de dev : 8 % de place libre à 12 h 32. » and « Serveur de dev presque plein : 3 % de place libre à 12 h 32. Les tâches passent sur les machines GitHub. » (compare after replacing `\u00a0` by a space, and assert the three non-breaking spaces); a summer date gives UTC+2; 07:05 Paris → « 7 h 05 », midnight → « 0 h 05 »; no `at`, `at` a string, `NaN`, `1e20`, or `free` unknown → today's sentence; the cleanup sentence still follows; `machineLine` and `diskCardNote` unchanged with an `at`. e2e: one status with `at` shows the time, one without shows today's text.
- [ ] Implement: `diskOf` returns `at` (integer with a valid `Date`, else `null`); `diskBanner` appends the time with `Intl.DateTimeFormat('fr-FR', { hour: 'numeric', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Paris' }).formatToParts`, only when `free != null && at != null`. No module memory added.
- [ ] `node --test test/panel-machine.test.mjs`, `npm run test:e2e -- e2e/dev-disk.e2e.mjs e2e/phone-widths.e2e.mjs`; commit.

## Task 4 — Doc, ceiling, final check
- [ ] docs/serveur-de-dev.md. Owner part (l.136 and « La place libre du serveur »): the reading starts the check on a clear change (the three rules, once per quarter hour), the banner gives the time of the measure, rerun the install command once to get it, the banner can still go after 2 h on an unchanged low figure while the alert card stays. Troubleshooting (l.420): « La commande dit que le serveur n'a pas pu lancer le contrôle » → `gh auth login`, rerun. Technical part (l.540 and 579): the dispatch call, the state line and its path, `STATE=`, the two `RuntimeDirectory` lines, lost at reboot = one extra launch, `disk.at`.
- [ ] `node scripts/engine-size.mjs --write`; whole `npm test`, `npm run test:a11y`, `npm run test:e2e` on the final tree; a red is replayed on main before any word about it.

## Review Focus
- A `full` the check saw but the reporter did not launch for (a dip under 5 inside the quarter hour, a scheduled check in between): the reporter must still launch when the space is back above 10 — that is what the sticky `full` written without a launch is for.
- A server without the right to launch: one refused call per quarter hour for ever, the variable always sent, exit 0, and the installer says it once per run.
- Reboot or broken state: one extra launch, never a silent stop; a clock set back (attempt in the future) never blocks launches.
- Second precision: two readings 900 s apart can read 899 s and wait one more reading (20 min); kept, the spec says « au plus » and promises under half an hour.
- `disk.at` on an unchanged low figure adds one commit per real check on the status branch (4 an hour at most, only while the banner shows); never when the banner is hidden.
- The panel must not print « Invalid Date » nor a time for an unknown figure; 320 px: the banner with the time and the cleanup sentence has no cut word group.
- The dispatch runs with the same `gh` login as the variable: no new key, nothing but `ref=main` leaves the server.
