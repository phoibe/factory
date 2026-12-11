# Dev server: automatic cleanup after a dry run (issue #749, tranche 3 of #745) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The dev server cleans a closed list of places by itself (each night, and once per drop under 15 % free), as the code account and as the key account only, after a dry run the owner approves with « oui » in the install command; each pass leaves a trace, and the panel shows the date and the room won of the last one next to the free space.

**Architecture:** One dependency-free Node module, `scripts/server-cleanup.mjs`, holds everything that decides and removes: an inventory of the closed list (lstat walk, never following links), a pure `plan()`, an executor that re-checks each path right before removing it, the tick logic (night / under 15 %), busy-runner and machine-reservation detection, and the trace. `scripts/dev-server.sh` (root) only downloads that module into its root-owned folder (sha256 pinned), writes one root-owned settings file per account, the systemd units (`User=` code account / key account, never root), runs the dry run and asks « Activer le ménage automatique ? ». The existing free-space reporter (owner's account) adds the last pass `{at, freed}` to `FACTORY_DEV_DISK`; the 15-minute check copies it into `status.json` `disk.cleanup`; `panel/machine.mjs` shows it.

**Tech Stack:** Node 22 (`node:fs`, `node:path`, `node:child_process` for `flock` only), bash, systemd timers, jq (already installed by `install_software`); tests `node --test` with fakes. No new dependency; `STACK.md` unchanged.

**Spec:** issue #749, LAST `<!-- factory-spec -->` comment (« Spec (version 1) », answered « go »). Previous slices: `docs/specs/745-…md`, `docs/specs/748-…md`, plans `docs/plans/issue-745.md`, `docs/plans/issue-748.md`.

**Sensitive change (« sensible » : suppression de données):** the build runs the scope check and the security review (`stages/build.md`, step 5 bis). The server also runs the owner's Pulsar Wheel stack (real orders): nothing outside the closed list may ever be touched.

## Shared contract (every task codes against this)

- **Closed list, version 1** (`LIST_VERSION = 1` in the module; dev-server.sh learns it with the module's `version` command, never from a constant of its own):

  | id | `since` | where (per account) | removable unit | removed when |
  |---|---|---|---|---|
  | `temp` | 1 | each runner dir `<r>/_work/_temp/*` | each direct child | runner idle and the child's newest mtime ≥ 1 h old |
  | `tools` | 1 | `<r>/_work/_tool/<tool>/<version>` | the version dir (with `<version>/*.complete` inside it) | runner idle and last use ≥ 7 days |
  | `gone` | 1 | `<r>/_work/<name>` (`<name>` not starting with `_`) | the dir | runner idle, `<name>` (case-insensitive) is neither the runner's own repo name nor in `installedRepos`, its newest mtime ≥ 30 days old; skipped (`conf`) for a runner with no repo (organisation runner) and everywhere when `installedReposComplete` is `false` |
  | `browsers` | 1 | `<home>/.cache/ms-playwright/<name>-<rev>` | the dir | no job of the account running, not the highest `<rev>` of its `<name>`, last use ≥ 30 days |
  | `grype` | 1 | `<home>/.cache/grype/db/<n>` (`<n>` digits) | the dir | no job of the account running, not the highest `<n>`, last use ≥ 30 days |

  Nothing else is ever a candidate (no `_diag`, no `_actions`, no `bin`/`externals`, nothing in the shared copy, nothing outside the account's own runner dirs and its own `~/.cache`).
- **Last use** = the newest **atime of regular files** in the unit (lstat only; directory atimes are ignored, since reading a directory changes its own atime). A unit with no regular file uses its own mtime. On a mount whose options contain `noatime`, the age-based ids (`tools`, `browsers`, `grype`) are skipped there with reason `noatime` (never guessed from download dates).
- **Size** = sum of `blocks * 512` of each inode counted once (`dev:ino` set), walk stays on the starting device.
- **Busy runner** = a `/proc/<pid>` whose `comm` is `Runner.Worker` and whose `readlink exe` (minus a trailing ` (deleted)`) starts with `<runner dir>/` or with `realpath(<runner dir>/bin)/` (fallback `<runner dir>/bin/`; since #748 `bin` links to the shared copy, so every runner on one shared copy is busy while any job runs on it) — same rule as `job_running` in dev-server.sh. A `Runner.Worker` whose `exe` cannot be read (error other than `ENOENT`) and whose `/proc/<pid>` belongs to the running uid makes every runner busy. **Account busy** = any of its runners busy. **Check pass running** = `flock -n <machineLock> true` fails (`/run/lock/factory-machine.lock`, issue #740); a missing file or missing `flock` means not running. The cleanup never holds that lock. Both the `nightly` and the `low` pass wait for it (state unchanged, asked again on the next tick).
- **Settings file** (one per account, written by root, `root:<account group>` mode 640, read with `JSON.parse` only): `$LIB_DIR/cleanup-code.json`, `$LIB_DIR/cleanup-keys.json`:
  `{ "account": "factory-runner", "approved": 0|1, "home": "/home/factory-runner", "runners": [{ "dir": "/abs/path", "repo": "name" }], "installedRepos": ["name", …], "installedReposComplete": true|false, "traceDir": "/var/lib/factory-dev-cleanup/code", "disk": "<runner home>", "machineLock": "/run/lock/factory-machine.lock", "procDir": "/proc", "mounts": "/proc/self/mounts" }`.
  `runners` = runner dirs (every `.runner` found by root in `$RUNNER_HOME`, `$KEY_HOME`, `$SCAN_DIRS`, the shared copy excluded) whose folder owner is that account; `installedRepos` = repo names (last path part of `gitHubUrl`, `^[A-Za-z0-9._-]+$` only) of **every** runner found on the server. A forged `.runner` can only add names (keeps more), never remove one. A runner whose `gitHubUrl` has no repo part (organisation runner) is listed with `"repo": null`, and then, or when a runner's repo cannot be named, `installedReposComplete` is `false`.
- **Trace** (per account, `$TRACE_DIR/<code|keys>/`, default `TRACE_DIR=/var/lib/factory-dev-cleanup`; the dir is root-made in a root-owned 755 parent, then `chown -h <account>:` without `-R`, mode 755; root never writes inside):
  - `trace.jsonl` (mode 600, appended, never through a link): `{ "at": <epoch s>, "kind": "nightly"|"low"|"dry"|"deferred", "removed": [{ "id", "path", "bytes" }], "freed": <bytes>, "errors": [{ "path", "code", "more"? }], "skipped": [{ "root", "reason": "busy"|"noatime"|"not-approved"|"conf" }] }` — a pass with nothing removed still writes a line (`removed: []`, `freed: 0`). Error codes besides the system's: `ELINK`, `EOWNER`, `EXDEV`, `EPATH`, `EBUSY` (a mount point at or under the unit, or a process of the running account whose `/proc/<pid>/exe` or `cwd` is at or under it; the process list read once per pass, an unreadable list keeps every unit), `EMOUNTS` (the mount list could not be read: nothing removed), `EMORE` (a unit notes at most 20 errors, then one `EMORE` entry whose `more` is the count of the rest). `deferred` (with `"pass": "nightly"|"low"`, nothing removed) is written at most once a day when a check pass holds the machine.
  - Before a pass removes anything, its decided state is saved and `trace.jsonl` opened; if either fails, nothing is removed and the tick exits 1. The dry run prints its result before writing its trace line (a trace failure still exits 1).
  - `last.json` (mode 644, written tmp + rename, real passes only, never `dry`): `{ "at": <epoch s>, "freed": <bytes> }`.
  - `state.json` (mode 600): `{ "lastNightly": "YYYY-MM-DD", "lowDone": bool, "deferredOn"?: "YYYY-MM-DD" }`.
- **Disk variable**: `FACTORY_DEV_DISK` = `{"free":N,"at":E}` as today, plus `"cleanup":{"at":A,"freed":F}` when at least one valid `last.json` exists (`at` = the latest; `freed` = sum of the `freed` of each valid `last.json` whose `at` is within 3600 s of the latest). Numbers only.
- **status.json**: `disk = { free, low, full, cleanup: { at: <ms epoch>, freed: <bytes> } | null }`; an unreadable or absent cleanup keeps the previous one.
- **CLI** (`node server-cleanup.mjs <cmd> <arg>`; exit 0 = done, 2 = refused, 1 = failure):
  - `dry-run <conf>` → stdout JSON `{ "locations": [{ "id", "label", "since", "count", "bytes", "items": ["<short name>", …] }], "total": <bytes>, "skipped": [...] }`; removes nothing; appends a `dry` trace line.
  - `tick <conf>` → decides (night / under 15 %), runs a pass or nothing; prints nothing on success. The `nightly` pass runs once a night, only inside the night window: local hour ≥ `NIGHT_HOUR` (2) and < `NIGHT_END_HOUR` (6); outside it no nightly pass, so after the « oui » the first one is the next night, and a night missed (server off) waits for the next night (no daytime catch-up). A pass deferred by a check pass is asked again on the next tick, still only inside the window. The `low` pass (under 15 %) runs at any hour, once per drop.
  - `measure-owner <home>` → stdout `{ "bytes", "count" }`: browsers and grype versions other than the highest of each, in that home, whatever their age; read-only.
  - `version` → stdout `LIST_VERSION` (digits only).
  - `dry-run`/`tick` refuse (exit 2, nothing done) when uid is 0 or the running user ≠ `conf.account`; `measure-owner` refuses uid 0.

## Global Constraints

- The cleanup never runs as root nor as the owner: systemd units have `User=$RUNNER_USER` / `User=$KEY_USER`, `NoNewPrivileges=yes`, `Nice=19`, `IOSchedulingClass=idle`; no `sudo`, no `runuser`, no `+` prefix in them. Errors are noted and skipped, never retried with more rights.
- Nothing is ever removed without an approved list version (`approved >= since` of the location); the first approval only after the dry run was shown and « oui » answered (`ask_yes`: « oui », any case, spaces ignored; anything else or no answer is a no). Without « oui » on a server never approved: timers disabled, `approved` 0.
- Removal: only after re-checking, right before: `lstat` is not a symlink, owner uid = process uid, same `dev` as scanned, `realpathSync(dirname(path)) === dirname(path)`, no mount point of the machine (`conf.mounts` parsed by the caller, passed as `mountPoints`) at or under the unit, no process of the running uid whose `exe` or `cwd` (`conf.procDir`) is at or under it (else the whole unit is left, code `EBUSY`), and the runner (runner ids) or the account (`browsers`, `grype`) is still not busy. Then the unit is removed by the module's own bottom-up walk, never `rmSync` recursive: each entry read with `lstat` and never followed (a link is unlinked as itself), `unlinkSync` for a non-directory, `rmdirSync` for a directory once emptied; an entry on another device than the unit is noted `EXDEV` and left in place with its parents, siblings go on. Bytes reported are those really freed (a file counts when its last link goes); a unit only partly removed is reported with `partial: true`. `approved` counts only as a whole number (`Number.isInteger`).
- Root's part (dev-server.sh) follows the « Pièges connus » #748 rule: in a folder an account can modify, root only creates in a root-owned parent, `chown -h` without `-R`, never `mv`/copy, never writes inside; the settings and the module live in `$LIB_DIR` (root 755) and the approval in `$LIB_DIR/cleanup-approved` (root 644): no job can approve, widen or edit the list.
- The runner registration stays root's alone (#734): `test/dev-server.test.mjs` « every runner is registered by root alone » unchanged and green.
- Numbers only leave the server (`FACTORY_DEV_DISK`, `status.json` on the public `factory-runners` branch): never a path, project name or tool name (« Pièges connus »: no project name in a public file).
- Owner-facing text in French, vouvoiement, plain words; « Activer le ménage automatique ? » verbatim. Code and comments in English.
- Tests: `npm test` or `node --test test/<file>`, never a bare `node --test`; each test written first and seen red; times injected (`now`, `utimesSync`), no sleeps; assertions on structure, figures and the fixed question, not on exact wording. At the end `npm test`, `npm run lint`, `npm run typecheck`, `bash -n scripts/dev-server.sh` (and `shellcheck` if installed) green.
- Do not edit `.factory/` nor `.claude/skills/`.
- Left to the recette on the real server (not provable in tests): criterion 5 (a check of each installed project runs after a pass), 6 and 10 (as the code account, `rm` of a file of the owner's account is refused by the system; the owner's home and the Pulsar Wheel caches have the same sizes and dates before and after).

## Review Focus

- **A settings file whose `installedRepos` is empty or misses the runner's own repo** (bug, hand edit): would make every work folder look « gone ». Expected: the `gone` id is skipped for that account (reason `conf`), work folders untouched. Test in Task 1.
- **A job swaps a candidate (or `_work`, `_tool`, `.cache/ms-playwright`) for a symlink to the owner's files between scan and removal.** Expected: nothing behind the link is removed, the path is noted as an error, the pass goes on. Test in Task 1.
- **A runner takes a job between the plan and its removals.** Expected: the busy re-check before that runner's first removal skips all its items. Test in Task 1 (`isBusy` false at plan time, true at removal).
- **A disk mounted `noatime`** (atime = download date): expected no age-based removal there, a `noatime` skip in the trace and in the dry run. Test in Task 2.
- **The module download fails, its hash differs (stable moving), or the dry run crashes:** expected the install goes on, the cleanup stays as it was (off when never approved), nothing is approved without a shown dry run. Test in Task 4.

---

### Task 1: inventory, plan and executor of the closed list — parallélisable

**Files:**
- Create: `scripts/server-cleanup.mjs`
- Test: `test/server-cleanup.test.mjs`

**Interfaces:**
- Produces (exports of `scripts/server-cleanup.mjs`):
  - `LIST_VERSION = 1`; `LOCATIONS: { id, since, label }[]` (ids `temp`, `tools`, `gone`, `browsers`, `grype`; French labels such as « Fichiers temporaires des runners »); `TEMP_QUIET_MS = 3_600_000`, `TOOL_IDLE_DAYS = 7`, `CACHE_IDLE_DAYS = 30`.
  - `measure(path, { fs = node:fs } = {}) -> { bytes: number, lastUse: number /* ms */, lastChange: number /* ms */, dev: number, uid: number }`
  - `inventory(conf, { fs, uid }) -> Candidate[]`, `Candidate = { id, path, root /* runner dir or cache dir */, runner: boolean, bytes, lastUse, lastChange, dev, group?: string, rank?: number, name /* short name for display */ }`. Only paths owned by `uid`; a symlink at any level (runner dir, `_work`, `_temp`, `_tool`, `.cache`, …) is not entered. Returns also `{ skipped: [{ root, reason: 'conf' }] }` when `installedRepos` is empty or lacks the runner's own repo (use: `inventory()` returns `{ candidates, skipped }`).
  - `plan({ candidates, now, approved, busy: Set<string> /* runner dirs */, accountBusy: boolean, noatime: string[] /* mount points */ }) -> { remove: Candidate[], skipped: { root, reason }[] }`
  - `removeAll(list, { fs, uid, isBusy: (runnerDir) => boolean, isAccountBusy: () => boolean, mountPoints: string[] }) -> { removed: { id, path, bytes, partial? }[], errors: { path, code }[], skipped: { root, reason: 'busy' }[] }`
  - `ownerDuplicates(home, { fs }) -> { bytes, count }`

- [ ] **Step 1: Write the failing tests** (`test/server-cleanup.test.mjs`, each on a fresh `mkdtempSync` tree, times set with `utimesSync`, `NOW = Date.parse('2026-12-10T03:00:00Z')`, `DAY = 86_400_000`):
  - `the closed list is version 1 with five places` — `LOCATIONS.map((l) => `${l.id}@${l.since}`)` deep-equals `['temp@1','tools@1','gone@1','browsers@1','grype@1']`; `Math.max(...LOCATIONS.map((l) => l.since)) === LIST_VERSION`.
  - `a tool unused for 8 days goes, one used 2 days ago stays` — `_tool/node/18.0.0/x64/bin/node` atime NOW-8d, `_tool/node/22.0.0/x64/bin/node` atime NOW-2d (mtime NOW-60d) → `remove` paths = `[…/_tool/node/18.0.0]`.
  - `a browser unused for 31 days goes, one used last week and the newest stay` — `chromium-1100` (files atime NOW-31d), `chromium-1150` (NOW-7d), `chromium-1200` (NOW-90d, highest rev) → only `chromium-1100`. Same shape for grype `db/4` (NOW-40d), `db/5` (NOW-40d) → only `db/4`.
  - `last use is the newest file read, never the download date` — files mtime NOW-60d, atime NOW-1d → kept.
  - `temp files go only once quiet for an hour` — `_temp/a` mtime NOW-2h → removed, `_temp/b` mtime NOW-10min → kept.
  - `the work folder of an installed project is never a candidate` — runner repo `prive`, `installedRepos: ['prive','autre']`, `_work/prive`, `_work/Autre`, `_work/ancien` → only `_work/ancien` (`gone`); `_work/_temp`, `_work/_tool`, `_work/_actions`, `_diag`, `bin`, `externals` never appear among candidates.
  - `an empty or incomplete installed list skips the gone place` — `installedRepos: []` and `['autre']` (own repo missing) → no `gone` candidate, `skipped` has `{ reason: 'conf' }`.
  - `a busy runner keeps everything, a busy account keeps its browsers and bases` — `busy` holds runner A → no candidate of A in `remove`, `skipped` has `{ root: A, reason: 'busy' }`; `accountBusy: true` → no `browsers`/`grype` removed.
  - `a place newer than the approved version is never removed` — a fake `LOCATIONS` entry is not needed: call `plan` with `approved: 0` → `remove` empty, every candidate under `skipped` reason `not-approved`.
  - `nothing outside the closed list is ever listed` — tree with `~/.cache/other/x`, `~/pulsar/cache/x`, `<r>/_diag/x.log` (all old) → no candidate under them.
  - `links are never followed` — `_work/_tool/node/16.0.0` is a symlink to a dir outside holding old files; `.cache/ms-playwright` itself a symlink → no candidate, outside files untouched (`lstat` before/after equal).
  - `a candidate swapped for a link before removal is not followed` (Review Focus) — plan on a real dir, then replace it by a symlink to an outside dir; `removeAll` → outside files still there, `errors` has that path, the next item is still removed.
  - `a runner that takes a job after the plan keeps its files` (Review Focus) — `isBusy` returns true → nothing of that runner removed, other runner's items removed.
  - `an error on one file does not stop the pass` — an item made unremovable (fake `fs` whose `unlinkSync` throws `EACCES` for one path) → `errors` has `{ path, code: 'EACCES' }`, others removed.
  - `sizes count each file once` — two hard links to one 8 KB file inside a unit → `bytes` counts it once (compare with `statSync().blocks * 512`).
  - `the owner's duplicates are measured, never removed` — home with `chromium-1100`, `chromium-1200`, `grype/db/4`, `grype/db/5`; `ownerDuplicates(home, { fs: readOnlyFs })` (an `fs` whose `rmSync`, `unlinkSync`, `rmdirSync`, `writeFileSync`, `renameSync` throw) → `count === 2`, `bytes` = the two lower versions' size, every mtime under home unchanged.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/server-cleanup.test.mjs` — Expected: FAIL (module not found).

- [ ] **Step 3: Implement the exports above in `scripts/server-cleanup.mjs`** (imports `node:fs`, `node:path` only; every function takes `fs` for tests). `inventory` reads `conf.runners[].dir`, `conf.home`; `plan` applies the table of the shared contract; `removeAll` applies the re-checks of the Global Constraints and calls `isBusy(root)` once per runner before its first item (`isAccountBusy()` once before the first `browsers`/`grype` item). Task 2's `tick` passes `mountPoints` (from `conf.mounts`) and `isAccountBusy`.

- [ ] **Step 4: Run them to see them pass** — `node --test test/server-cleanup.test.mjs`: PASS.

- [ ] **Step 5: Commit** — `git add scripts/server-cleanup.mjs test/server-cleanup.test.mjs && git commit -m "feat(dev-server): closed list of cleanup places, plan and executor (#749)"`

---

### Task 2: the tick, the trace and the command line of the module — séquentielle (après la tâche 1)

**Files:**
- Modify: `scripts/server-cleanup.mjs`
- Test: `test/server-cleanup.test.mjs` (new `describe('tick')` block)

**Interfaces:**
- Consumes: Task 1 exports.
- Produces:
  - `CLEANUP_LOW = 15`; `NIGHT_HOUR = 2`, `NIGHT_END_HOUR = 6` (the night window, local hours, end excluded); `freePercent({ blocks, bfree, bavail }) -> number` = `100 - ceil(used * 100 / (used + bavail))`, `used = blocks - bfree` (df's rounding).
  - `decideRun({ now: number, hour: number /* local */, today: 'YYYY-MM-DD', state: { lastNightly, lowDone }, free: number|null, approved: number }) -> { run: 'nightly'|'low'|null, state }`
  - `busyRunners(procDir, dirs: string[], { fs }) -> Set<string>`; `machineHeld(lockPath, { spawnSync }) -> boolean`; `noatimeMounts(mountsText: string) -> string[]`
  - `main(argv: string[], { uid, user, now, hour, today, fs, spawnSync, stdout, statfs }) -> Promise<number /* exit code */>`; the file ends with a guard that calls `main(process.argv.slice(2), …real values…)` only when run directly.

- [ ] **Step 1: Write the failing tests:**
  - `nothing runs without an approved list` — `decideRun({ approved: 0, free: 3, hour: 3, … }).run === null`.
  - `under 15 % one pass per drop, never a loop` — free 12, lowDone false → `low`, state.lowDone true; same again → null; free 16 → lowDone false; free 12 → `low`.
  - `one night pass a day, from 2 o'clock` — hour 1 → null; hour 2, lastNightly yesterday → `nightly`; lastNightly today → null; hour 14 or 6 and not done today → null (outside the night window; a missed night waits for the next one); hour 5 not done → `nightly`.
  - `free percentage rounds like df` — `freePercent({ blocks: 1000, bfree: 120, bavail: 100 })` equals `100 - Math.ceil(880 * 100 / 980)`.
  - `a Runner.Worker of a runner's folder makes it busy, another folder's or another program's does not` — fake proc dir with `comm`/`exe` (symlink) entries, exe `<A>/bin/Runner.Worker (deleted)` → `{A}`.
  - `noatime mounts are found` — text with `/dev/sda1 / ext4 rw,relatime 0 0` and `/dev/sdb1 /data ext4 rw,noatime 0 0` → `['/data']`; a tool candidate under `/data` with an old atime is not removed and the skip reason is `noatime` (Review Focus).
  - `the tick refuses root and any account but its own` — `main(['tick', conf], { uid: 0 })` → 2, nothing written in `traceDir`; `user: 'someone'` with `conf.account: 'factory-runner'` → 2.
  - `the night pass waits for a check pass to end` — `spawnSync` fake returning status 1 for `flock` → `main(['tick'])` removes nothing, `state.lastNightly` unchanged; status 0 → pass done, `lastNightly === today`.
  - `a pass leaves its trace, even when nothing goes` — after a pass with one old tool: last `trace.jsonl` line has `kind`, `removed[0].path`, `freed > 0`; `last.json` deep-equals `{ at, freed }` with integers; a second pass with nothing to remove appends a line with `removed: []`, `freed: 0`, `last.json.freed === 0`; `trace.jsonl` mode `0o600`, `last.json` mode `0o644`.
  - `the dry run removes nothing and lists by place` — tree with one old tool, one old browser → stdout JSON has `locations` with those two ids, `count` 1 each, `total` = their sum; every file still there; no `last.json`; trace line `kind: 'dry'`.
  - `measure-owner prints the duplicates and refuses root` — stdout `{ bytes, count }`; `uid: 0` → 2.
  - `version prints the list version` — stdout trimmed `=== String(LIST_VERSION)`.
  - `a broken settings file stops at once` — conf not JSON → exit 1, nothing removed.

- [ ] **Step 2: Run them to see them fail** — `node --test test/server-cleanup.test.mjs`: FAIL on the new tests.

- [ ] **Step 3: Implement** in `scripts/server-cleanup.mjs`. `tick`: read conf → `decideRun` (free from `statfs(conf.disk)`; `hour`/`today` from local time) → for `nightly` return without change when `machineHeld` → `busyRunners` → `inventory`/`plan` (with `approved: conf.approved`) → `removeAll` → trace + state. A pass both `low` and nightly-due also sets `lastNightly`. State and `last.json` writes: tmp file in `traceDir` + `renameSync`.

- [ ] **Step 4: Run them to see them pass** — `node --test test/server-cleanup.test.mjs`: PASS; `node --check scripts/server-cleanup.mjs`.

- [ ] **Step 5: Commit** — `git add scripts/server-cleanup.mjs test/server-cleanup.test.mjs && git commit -m "feat(dev-server): cleanup tick, trace and command line (#749)"`

---

### Task 3: the last cleanup in the check and the panel — parallélisable

**Files:**
- Modify: `scripts/lib/runners.mjs`, `scripts/runners.mjs` (line ~96, `next.disk = …`), `panel/machine.mjs` (`diskOf`, `diskBanner`, `machineLine`)
- Test: `test/runners.test.mjs`, `test/runners-check.test.mjs`, `test/panel-machine.test.mjs`

**Interfaces:**
- Consumes: the `FACTORY_DEV_DISK` and `status.json` shapes of the shared contract (no code from other tasks).
- Produces:
  - `scripts/lib/runners.mjs`: `readCleanup(raw: string, now: number) -> { at: number /* ms */, freed: number } | null` (null unless `cleanup.at` is an integer not more than 5 min ahead of `now` and `cleanup.freed` a non-negative integer).
  - `status.json`: `disk.cleanup = readCleanup(raw, now) ?? prev?.disk?.cleanup ?? null`.
  - `panel/machine.mjs`: `diskOf()` returns `{ free, low, full, cleanup }`; `cleanupText(cleanup) -> string|null` (French date `fr-FR`, `timeZone: 'Europe/Paris'`, day + month; size in « Go » with one decimal from 1 Go, else whole « Mo »; `freed === 0` says nothing was to remove); appended to the online / full settings line and to the low/full banner when not null.

- [ ] **Step 1: Write the failing tests:**
  - `runners.test.mjs` « a cleanup reading gives its date and room, a broken one nothing » — `readCleanup('{"free":40,"at":E,"cleanup":{"at":A,"freed":1288490188}}', now)` deep-equals `{ at: A * 1000, freed: 1288490188 }`; `null` for: no `cleanup`, `freed: -1`, `freed: 1.5`, `at: "x"`, `at` 10 min ahead, invalid JSON.
  - `runners-check.test.mjs` « the check keeps the last cleanup in the status, and the previous one when the reading has none » — `runDisk` with a disk body carrying `cleanup` → `res.status.disk.cleanup` deep-equals `{ at, freed }`; next run with the plain `disk(13)` → same `cleanup` kept; the existing `{ free, low, full }` assertions updated to include `cleanup: null` where no cleanup was ever read.
  - `runners-check.test.mjs` « the status carries numbers only for the cleanup » — `Object.keys(res.status.disk.cleanup).sort()` = `['at','freed']`, both `Number.isInteger`.
  - `panel-machine.test.mjs` « the settings line and the banner give the date and room of the last cleanup » — with `cleanup: { at: Date.parse('2026-12-09T03:10:00Z'), freed: 1.2 * 1024 ** 3 }`: online line matches `/42 % de place libre/`, `/\b9\b/` and `/1,2 Go/`; banner at 12 % matches `/12 %/`, `/\b9\b/`, `/1,2 Go/`; `freed: 300 * 1024 ** 2` → `/300 Mo/`; `cleanup: null` → line and banner identical to today's (the existing exact assertions stay green).
  - `panel-machine.test.mjs` « an old status shows no cleanup » — stale `checkedAt` → `diskOf(...).cleanup === null`.

- [ ] **Step 2: Run them to see them fail** — `npm test -- test/runners.test.mjs test/runners-check.test.mjs test/panel-machine.test.mjs`: FAIL on the new tests.

- [ ] **Step 3: Implement** `readCleanup` beside `readDisk`; set `next.disk.cleanup` in `checkRunners`; `cleanupText` and the three call sites in `panel/machine.mjs` (pure functions, no module-level state).

- [ ] **Step 4: Run them to see them pass**, then the panel guards: `npm test -- test/panel-machine.test.mjs test/panel-session.test.mjs test/phone-widths.test.mjs test/runners.test.mjs test/runners-check.test.mjs`: PASS. The banner and settings line are text that wraps (no new element): check them at 320 and 390 px if `e2e/phone-widths.e2e.mjs` covers the settings screen (`npm run test:e2e -- e2e/phone-widths.e2e.mjs` when Playwright is available).

- [ ] **Step 5: Commit** — `git add scripts/lib/runners.mjs scripts/runners.mjs panel/machine.mjs test/runners.test.mjs test/runners-check.test.mjs test/panel-machine.test.mjs && git commit -m "feat(panel): date and room of the dev server's last cleanup (#749)"`

---

### Task 4: install, dry run, « oui », timers and off switch in dev-server.sh — séquentielle (après la tâche 2)

**Files:**
- Modify: `scripts/dev-server.sh` (constants at the top, `check_machine`, new section `# ---- Ménage (issue #749)` after the free-space section, `main`)
- Modify: `test/fixtures/fake-dev-server/curl` (when the URL ends with `/server-cleanup.mjs` and `$FAKE_CLEANUP_SRC` is set, copy it to `-o`), `test/fixtures/fake-dev-server/node` (when `$1` ends with `server-cleanup.mjs`: log `node $*`, print `$FAKE/cleanup-out/<cmd>-<basename of $2>` (`measure-owner`, `version`: `$FAKE/cleanup-out/<cmd>`, `version` defaulting to `1`), exit with `$FAKE/cleanup-exit` content or 0; otherwise as today)
- Test: `test/dev-server.test.mjs` (new `describe('cleanup (#749)')`)

**Interfaces:**
- Consumes: Task 2 CLI and settings-file shape; `scripts/server-cleanup.mjs` bytes (for the pinned hash).
- Produces (dev-server.sh): constants `CLEANUP_URL=https://raw.githubusercontent.com/phoibe/factory/stable/scripts/server-cleanup.mjs` (override `DEV_SERVER_CLEANUP_URL`), `CLEANUP_SHA256=<sha256 of scripts/server-cleanup.mjs>`; the list version is asked of the installed module (`version`, run as the code account; not digits → cleanup setup skipped with a warning); in `check_machine`: `TRACE_DIR=${DEV_SERVER_CLEANUP_TRACE:-/var/lib/factory-dev-cleanup}`, `MACHINE_LOCK=${DEV_SERVER_MACHINE_LOCK:-/run/lock/factory-machine.lock}`; functions `install_cleanup` (download to `$STATE_DIR`, `sha256sum` check, `install -m 644 -o root -g root` into `$LIB_DIR/server-cleanup.mjs`), `write_cleanup_confs` (settings files, trace dirs), `cleanup_units` (`factory-dev-cleanup-code.{service,timer}`, `factory-dev-cleanup-keys.{service,timer}`: `Type=oneshot`, `User=`, `ExecStart="<system node>" "$LIB_DIR/server-cleanup.mjs" tick "$LIB_DIR/cleanup-<acct>.json"`, `TimeoutStartSec=2h`, hardening of the Global Constraints; timer `OnBootSec=5min`, `OnUnitActiveSec=15min`), `cleanup_dry_run_and_ask`, `cleanup_off`; `in_size <KB>` (« 350 Mo » under 1 Go, else `in_go`). Option `--sans-menage` (with or without a project name).

- [ ] **Step 1: Write the failing tests** (cleanup tests pass `env: { FAKE_CLEANUP_SRC: resolve('scripts/server-cleanup.mjs') }` and canned outputs in `$FAKE/cleanup-out/`):
  - `the pinned hash matches the module` — `CLEANUP_SHA256` in the script equals `createHash('sha256')` of `scripts/server-cleanup.mjs`.
  - `the first run shows the dry run by place with sizes and the owner's duplicates, and without « oui » removes nothing and leaves the cleanup off` — answers `['non']`: output contains each canned location's label and a size, a total, the owner line; the question « Activer le ménage automatique ? » appears once; `cleanup-approved` absent or `0`; no `systemctl enable --now factory-dev-cleanup-` in the log; a canary tree under `$FAKE/runners/phoibe-prive-1/_work/_tool/old` unchanged (`tree()` before/after); `C'est prêt` still printed.
  - `with « oui » the cleanup is approved and its timers started, and still nothing is removed by the command` — `cleanup-approved` = `1`; log has `systemctl enable --now factory-dev-cleanup-code.timer` and `…-keys.timer`; canary tree unchanged.
  - `once approved, a run asks nothing and keeps the timers` — second run with no answer: question absent, timers enabled again.
  - `a newer list version asks again, and a no keeps the old approval` — `cleanup-approved` = `1`, canned `version` = `2`: question asked; `non` → file still `1`, timers still enabled; `oui` → file `2`.
  - `the cleanup runs as the code and key accounts only` — service files: `User=` is `factory-runner` / `factory-cles` (the fake's accounts), never `root` nor the owner (`id -un`); no `sudo`, `runuser`, `ExecStart=+`; `NoNewPrivileges=yes`; the dry-run log lines run through `as_user` (`sudo -u factory-runner` / `runuser -u`), the owner measure without `sudo`/`runuser`.
  - `the settings files list each account's runners and every installed project, and are root's` — `cleanup-code.json` parses; its `runners[].dir` are the two code runner dirs, `cleanup-keys.json` the two key runner dirs; `installedRepos` contains `prive`; log shows `chown root:factory-runner …cleanup-code.json` and `chmod 640`; a hand runner of another project found in `$SCAN_DIRS` adds its repo to `installedRepos`.
  - `root never writes inside a trace folder an account owns` — pre-create `$TRACE_DIR/code` as a symlink to an outside dir: the command does not chown/chmod/write through it (outside dir unchanged), and warns; normal case: log has `chown -h factory-runner: …/code` and no `chown -R` on `$TRACE_DIR`.
  - `a download that fails or does not match is never installed, and the install goes on` (Review Focus) — no `FAKE_CLEANUP_SRC` (empty download): no `lib/server-cleanup.mjs`, no question, a warning, `C'est prêt`; same with a dry run exiting 1 (`$FAKE/cleanup-exit`): no question asked, nothing approved.
  - `--sans-menage turns the cleanup off without a project` — after an approved run: `bash dev-server.sh --sans-menage` → exit 0, `cleanup-approved` = `0`, log has `systemctl disable --now factory-dev-cleanup-code.timer` (and keys), no `gh api repos/` call, no runner touched.
  - `as root, the owner's duplicates are not measured and the command says so` — run with the fake `id -u` = 0: no `measure-owner` call.

- [ ] **Step 2: Run them to see them fail** — `node --test test/dev-server.test.mjs`: FAIL on the new tests (the existing ones stay green with the default empty download).

- [ ] **Step 3: Implement.** In `main`: parse `--sans-menage` first (`check_machine`, `take_run_lock`, `cleanup_off`, exit 0 when no project is named, else go on without the cleanup setup); otherwise call `install_cleanup && write_cleanup_confs && cleanup_units && cleanup_dry_run_and_ask` right after `install_disk_report` (never stops the command: every failure is a `warn` and `return 0`). Only accounts that exist get a settings file and units. `cleanup_dry_run_and_ask` runs only when `approved <` the module's `version`; it marks places with `since > approved > 0` as « (nouveau) »; on « oui » writes `$LIB_DIR/cleanup-approved` (root 644) then rewrites the settings files with it and enables both timers; on a no with `approved` 0 disables them (`systemctl disable --now`, failures ignored).

- [ ] **Step 4: Run them to see them pass** — `node --test test/dev-server.test.mjs test/dev-server-cut-stage.test.mjs`: PASS, including « every runner is registered by root alone » and « a runner folder swapped for a link… »; `bash -n scripts/dev-server.sh`.

- [ ] **Step 5: Commit** — `git add scripts/dev-server.sh test/dev-server.test.mjs test/fixtures/fake-dev-server/curl test/fixtures/fake-dev-server/node && git commit -m "feat(dev-server): cleanup set up after a dry run and « oui », off switch (#749)"`

---

### Task 5: the reporter sends the last cleanup, and the French guide — séquentielle (après la tâche 4)

**Files:**
- Modify: `scripts/dev-server.sh` (`disk_reporter`, `install_disk_report`: add `TRACE=$TRACE_DIR` to `disk-report.conf`), `docs/serveur-de-dev.md`
- Test: `test/dev-server.test.mjs` (reporter tests near line 1176, guide tests at the end)

**Interfaces:**
- Consumes: `last.json` shape (Task 2), `FACTORY_DEV_DISK` shape (shared contract, read by Task 3).

- [ ] **Step 1: Write the failing tests:**
  - `the reporter adds the last cleanup, numbers only` — write `$TRACE/code/last.json` `{"at":A,"freed":1000}` and `$TRACE/keys/last.json` `{"at":A-600,"freed":24}` → `reported(log).cleanup` deep-equals `{ at: A, freed: 1024 }`; keys of the body `['at','cleanup','free']`.
  - `a pass more than an hour older is not added` — keys `at: A-7200` → `freed: 1000`.
  - `a broken or missing trace never stops the reading` — `last.json` = `{"at":"x"}` or absent → body keys `['at','free']`, exit 0 (the existing « two numbers only » test stays green).
  - `the reporter still removes nothing and names no project` — existing test unchanged and green.
  - guide: `the French guide explains the cleanup in plain words` — owner part (before `## Pour la technique`) matches `/passage à blanc/`, `/« oui »/`, `/chaque nuit/`, `/15 %/`, `/--sans-menage/`, `/7 jours/`, `/30 jours/`, and does not match `/systemd|atime|jsonl|timer/i`; tech part matches `/factory-dev-cleanup/`, `/server-cleanup\.mjs/`, `/cleanup-approved/`, `/trace\.jsonl/`.

- [ ] **Step 2: Run them to see them fail** — `node --test test/dev-server.test.mjs`: FAIL on the new tests.

- [ ] **Step 3: Implement.** In the reporter (still no `rm`, no `sudo`): read each `$TRACE/{code,keys}/last.json` with `jq -e` checking integers (`freed >= 0`), combine per the shared contract, and build the body with `jq -nc`; any failure in this part leaves the plain two-number body. Guide: a section « Le ménage automatique » (what is removed, what never is, the dry run and « oui », each night and under 15 %, where the panel shows it, `--sans-menage`, the owner's own account never touched) and the technical paths under « Pour la technique » (`/var/lib/factory-dev-cleanup/<code|keys>/trace.jsonl` read with `sudo cat`).

- [ ] **Step 4: Run them to see them pass** — `npm test`, `npm run lint`, `npm run typecheck`, `bash -n scripts/dev-server.sh`: all green.

- [ ] **Step 5: Commit** — `git add scripts/dev-server.sh test/dev-server.test.mjs docs/serveur-de-dev.md && git commit -m "feat(dev-server): last cleanup sent with the free space, guide (#749)"`

---

## Pitfalls (« Pièges connus » of CLAUDE.md) per task

- **All tasks:** run tests with `npm test` / `node --test test/<file>` (never a bare `node --test`); never a project name or a link to one in a file of the public factory branch (`status.json`, `FACTORY_DEV_DISK`, docs, fixtures other than `phoibe/prive`/`phoibe/autre`).
- **Task 1 & 2:** the cleanup is never root (spirit of the #748 rule: never follow a link, never copy, re-check the path right before acting, give up on error instead of insisting).
- **Task 3:** panel memory rule (no module-level `let`/`Map`/`Set` added in `panel/*.mjs`, else `onReset`); phone widths 320–390 px (the banner and settings line wrap, nothing cut); the token rule is untouched (no new GitHub call in the panel).
- **Task 4:** root moving or deleting in a folder a runner account can modify (#748): root only creates in root-owned parents, `chown -h` without `-R`, no `mv`, never writes in `$TRACE_DIR/<acct>`; runner registration by root alone (#734) unchanged; job families: no workflow is added or changed (the cleanup is a systemd service of the server, not a GitHub job).
- **Task 5:** the reporter sends numbers only; no project name in the guide.
