# Issue #931 — /tmp of the dev server stays clean — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** /tmp (a tmpfs on the dev server) no longer fills with test leftovers: the free-space reading watches it, the nightly cleanup empties its old leftovers, and each check pass gets its own temp folder that goes at the end.

**Architecture:** reporter (bash heredoc) sends the lower figure + `where`; runners lib carries `where` into status and alerts; server-cleanup.mjs gets a 6th place `tmp` (list v2) guarded by an open-file check instead of busy runners; machine-turn.mjs sets `TMPDIR` to a private folder under `RUNNER_TEMP`.

**Spec:** issue #931 (validated). **Tech:** bash, Node ESM, `node:test`.

## Global Constraints
- Run tests with `npm test` (or `node --test test/<file>.test.mjs`), never a bare `node --test`; `set -o pipefail` or output to a file.
- Tests check outcomes (removed or kept, field values, alert names "/tmp" vs "le disque"), not exact sentences.
- Never write a project name other than "factory" anywhere (files, test titles, commits).
- Production overrides follow the existing pattern (`PROC_DIR=${DEV_SERVER_PROC:-/proc}`): add `TMP_DIR=${DEV_SERVER_TMP:-/tmp}` in dev-server.sh for the fake server.
- PR body: « Ajouts / retraits / effet sur la durée » from `node scripts/engine-size.mjs --base origin/main`.

## Task 1 — Reporter and runners lib carry `where`
Files: scripts/dev-server.sh (`disk_reporter` ~1097, `install_disk_report` ~1142), scripts/lib/runners.mjs, scripts/runners.mjs:100, test/fixtures/fake-dev-server/df.
- [ ] Fake `df`: when the path is the fake tmp folder and `$FAKE/df-tmp` exists (« <total_kb> <avail_kb> <mount> »), print that line; else today's `/` line.
- [ ] Failing tests, test/dev-server.test.mjs (near `runReporter`, ~1291): (a) /tmp on another mount and fuller → body `{free:<tmp>, where:"tmp"}`; (b) disk fuller → `where:"disk"`; (c) /tmp on the runners mount → one figure, `where:"disk"`; (d) /tmp unreadable → disk figure sent all the same.
- [ ] Failing tests, test/runners.test.mjs (~158): `readDiskWhere(raw)` gives "tmp"/"disk", "disk" for an old reading or any other value; `diskStep(prev, free, where)` keeps `where`; `diskAlerts` low/full/back alerts name "/tmp" when `where==='tmp'`, "le disque" otherwise. test/server-cleanup-scope.test.mjs:27 must stay green (readDisk still returns a number; `diskStep(prev,4)` defaults `where:'disk'`).
- [ ] Implement: conf gets `TMP=<TMP_DIR>`; reporter reads `df -Pk "$TMP"` mount+used, compares mount with `MOUNT`, keeps the lower free, adds `"where"` to both bodies (plain and with cleanup). runners.mjs: `next.disk = diskStep(prev?.disk, readDisk(disk, now()), readDiskWhere(disk))`. Panel untouched.
- [ ] Run `node --test test/runners.test.mjs test/server-cleanup-scope.test.mjs test/dev-server.test.mjs`; commit.

## Task 2 — Cleanup place `tmp` (list v2)
Files: scripts/server-cleanup.mjs, scripts/dev-server.sh (`CLEANUP_SHA256` l.67, `write_cleanup_confs` ~1323, unit lines ~1343-1364), docs/serveur-de-dev.md.
- [ ] Failing tests, test/server-cleanup.test.mjs (fake fs as in the file): update « the closed list is version 1 with five places » → v2, six places, `tmp` since 2; tmp units (each listed pattern, `pytest-of-*/pytest-NNN`) 25 h old go, 23 h old stay; another uid's entry, a link, an entry on another device, a non-matching name (`foo`, `pytest-of-x` itself) never listed; with `approved: 1` tmp is never removed; a busy runner/account does not keep tmp units; `removeAll` leaves a unit whose file is open in `/proc/<pid>/fd` of the account (skip reason `busy`), another uid's process does not count; `tick` free = lower of the two statfs when tmpDir is on another device, the disk's only when same device; dry run lists tmp as « (nouveau) » when approved is 1.
- [ ] Failing test, test/dev-server.test.mjs (~2451): the cleanup units have no `PrivateTmp=yes`, have `ReadWritePaths=-/tmp` (the fake tmp path), and `cleanup-<sub>.json` has `tmpDir`. Update the `PrivateTmp=yes` expectation in the existing sandbox test.
- [ ] Implement: `LIST_VERSION = 2`; `{ id: 'tmp', since: 2, label: 'Fichiers temporaires laissés par les tests dans /tmp' }`; `conf.tmpDir` absolute else `/tmp`; device = lstat(tmpDir).dev; `plan` skips the busy gate for `c.place === 'tmp'`, age 24 h on lastChange; `liveFolders` adds resolved `/proc/<pid>/fd/*` targets of uid's processes; `recheck` accepts 'tmp'; `tick` min of the two `freePercent`. dev-server.sh: `--arg tmpDir "$TMP_DIR"`, drop `PrivateTmp=yes`, add `ReadWritePaths=-$TMP_DIR`; recompute `CLEANUP_SHA256` (`sha256sum scripts/server-cleanup.mjs`; test/dev-server.test.mjs:2337 checks it).
- [ ] Run `node --test test/server-cleanup.test.mjs test/server-cleanup-scope.test.mjs test/dev-server.test.mjs`; commit.

## Task 3 — A private TMPDIR per pass
Files: agent/scripts/machine-turn.mjs (`reserve` l.406, `release` l.596), .github/workflows/relay.yml (~545, ~652), docs/serveur-de-dev.md (~560-575).
- [ ] Failing tests, test/machine-turn.test.mjs (harness passes `GITHUB_ENV`; add `RUNNER_TEMP` to a scratch dir): self-hosted reserve writes `TMPDIR=` and `FACTORY_PASS_TMP=` to the same new 0700 folder under RUNNER_TEMP, even when already reserved / no turn / no flock; not self-hosted → nothing; `FACTORY_PASS_TMP` already set → nothing new; release removes it, and leaves alone a link, a folder outside RUNNER_TEMP or nested deeper; release with no machine held still removes it.
- [ ] Implement: `passTmp()` called first in `reserve` after the self-hosted check (mkdtempSync, chmod 0o700, `githubFile('GITHUB_ENV', …)`); `release` does the removal before its early returns.
- [ ] Release steps: relay.yml condition `always() && reserved == 'true'` — the folder would stay only when no reservation output is set; make the pass-tmp removal not depend on `reserved` (RUNNER_TEMP is wiped at job end anyway — state that in the doc). Template in docs already `if: always()`; add one sentence on TMPDIR.
- [ ] Run `node --test test/machine-turn.test.mjs` and `npm test`; commit.

## Task 4 — Doc and final check
- [ ] docs/serveur-de-dev.md: reading of /tmp (`where`), place `tmp` (patterns, 24 h, open-file check, list v2 needs the owner's approval), TMPDIR per pass.
- [ ] Final tree: `npm test` (no filter hiding the exit code); fill the PR section with `node scripts/engine-size.mjs --base origin/main`.

## Review Focus
- An old reading without `where` and an old status: same alerts as before; the panel banner unchanged.
- A unit in /tmp with a file open by a running test is never removed; another account's /tmp files never listed.
- A server at approved 1: tmp shown « (nouveau) » in the dry run, never removed.
- `TMPDIR` set before every early return of `reserve`; release never follows a link out of RUNNER_TEMP.
