# A runner that cannot move to the shared software no longer blocks the command — Implementation Plan

**Goal:** a registered runner moves to the shared copy; one that still cannot is put back, noted, not retried until a new
runner version, and the command goes on to the deploy preparation and its dry run.

**Spec:** issue #1005, spec version 1 (`node .factory/scripts/thread.mjs 1005`). **Files:** `scripts/dev-server.sh`,
`test/dev-server.test.mjs`, `test/fixtures/fake-dev-server/{systemctl,gh}`, `docs/serveur-de-dev.md`. No ADR (no new rule
of the domain: one optional step stops being fatal); no new option, no new setting.

**Cause (likely, unproven: GitHub's server side; say so in the PR).** `switch_one` drains the runner by deleting its custom
labels and gives them back only once it is online. A key or deploy runner is registered `--no-default-labels` with one
label: it restarts with no label at all, and GitHub answers 400 to its session. The undo path gives the labels right after
the start, and `Restart=on-failure` (15 s) brings it back: all observations fit. Runner 2.339.0 → 2.339.1, `.runner`,
`.runner_migrated` ruled out by reading the runner's source (session code identical, body = id, name, version, OS).

## Global Constraints

- Security stops stay fatal (`switch_step` failure, `verify_shared_copy`, unreadable runner list). Notes are root's
  (`$STATE_DIR`, 600); nothing read in a runner folder decides anything. No followed project's name anywhere.

## Decisions

1. **Labels before the start.** New `start_runner <id> <unit> <labels>`: `restore_labels` (a failure is kept, not fatal),
   `systemctl start` (sets `STARTED=0` when it fails), then the PUT again if it failed (fatal as today: the state file
   lets the next run resume). Used by `switch_one` (after `.done`), `leave_unchanged`, and `resume_one`'s undo and
   « none » branches (only when `github_line` knows the runner; its final `restore_labels` goes away for those).
2. **A job counts as online.** `came_online <name> <dir>`: `wait_online`, then `ONLINE=1` if `job_running "$dir"`. Used
   after both starts; a runner with a job is never stopped.
3. **Failure.** Stop, `undo_switch`, `leave_unchanged`, `came_online`; `SWITCH_RESULT=kept` (online) or `offline`
   (name added to `OFFLINE_LEFT`); no `die`. Note `$STATE_DIR/kept-<id>` = « `$REPO` name version » (`latest_version`),
   written only when `STARTED=1` on the shared software: a `systemctl start` that itself failed gives `SWITCH_RESULT=stale`
   wording (« à la prochaine relance »), no note. `resume_one` writes no note.
4. **Not retried.** `switch_candidates`, after its safety skips: `skip <name> kept` when the note's repo, name and
   version equal `$REPO`, the name, `latest_version`. So it is not counted (`count_switches`, room, hand question).
   `switch_runners` warns once per run: « Runner X garde son propre logiciel : il n'a pas pu passer au logiciel partagé
   (version V). Nouvel essai à la prochaine version. », plus « il n'est pas en ligne » + settings link when GitHub lists
   it offline. Note removed on `switched`, in `remove_runner`, and when its version is not the latest.
5. **Said at the very end.** `on_exit` also prints, whatever the code, the `OFFLINE_LEFT` runners with the settings link.
   `trap 'on_exit $?' EXIT` moves to the top of `one_project` too (the `--tous` subshell loses main's trap; setting it
   twice replaces, never doubles). With `OFFLINE_LEFT`: `one_project` says « runners en place », not « C'est prêt », and
   `prepare_deploy` adds a `not_ready` line after `try_deploy` (returns 3: a key or deploy runner offline cannot deploy).

## Review Focus

- A PUT that fails twice: runner started, command stops, next run resumes; never a stopped runner left behind.
- A note of another project with the same id is never read as this project's; a kept runner offline later is still named.
- No job of a code runner is cut: `came_online` never leads to a stop while `Runner.Worker` runs.

### Task 1: the fakes reproduce GitHub's refusal

- [ ] `systemctl` fake: `start` of a runner whose labels field is `-` leaves it offline and writes `$FAKE/refused/<name>`;
  `gh` fake: a PUT of labels on a refused runner puts it online (systemd's restart) and removes the mark.
- [ ] Run the suite unchanged: « the project's factory runners move… » must now FAIL on the key runner (bug reproduced).

### Task 2: labels first, job counts as online (decisions 1–2)

- [ ] Tests: per runner `drain < stop < labels < start`, next `stop` after the previous `start`; new « a runner with a
  job when the wait runs out is kept on the shared copy » (`never-online` + `jobRunning`, wait 0: switched, not stopped twice);
  new « a failed label PUT never leaves the runner stopped ».

### Task 3: kept, noted, command goes on (decisions 3–5)

- [ ] Tests: first run code 0, runner back as it was, `state/kept-<id>` there, next runners still switched, `verify_separation`
  line present; second run: no `systemctl stop` of it, the « garde son propre logiciel » line, code 0; a run with
  `FAKE_RUNNER_VERSION=2.330.0`: switched, note gone; removed runner: note gone; `FAKE_DEPLOY=1` + still offline: dry run
  runs, code 3, runner named after the last line, no « C'est prêt » ; `--tous`: named in its project's block.

### Task 4: docs and whole-tree checks

- [ ] `docs/serveur-de-dev.md`: owner bullets (~l. 372–378: put back, noted, goes on, retried at the next version, named at
  the end) and technical bullet (~l. 474–492: labels before start, `kept-<id>`, `OFFLINE_LEFT`); script header l. 12–15 and
  the comment above `switch_one`. `npm test`, then `node scripts/engine-size.mjs --base origin/main` for the PR.

## Existing tests whose expectations change (`test/dev-server.test.mjs`)

- l. 1738 « …move to the shared copy one at a time… »: `start < labels` becomes `labels < start`; order check on `start`.
- l. 1904 « a runner that does not come back online… and the command stops naming it »: code 0, renamed, note + end message.
- l. 1925 cut loop: `^systemctl start actions` and `-X PUT .*labels` no longer stop the first run (code 0); the second
  run still ends with every runner on the shared copy (no note for a failed start; the PUT is retried in place).
- l. 2033 « a link planted… put back as it was when the runner does not come back »: code 0.
- Unchanged, to re-check: l. 1846 and l. 2050 (file-step failures stay fatal, « relance » message), l. 1796 (stale).
