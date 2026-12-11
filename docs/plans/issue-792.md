# Simplification 3/5 : le moteur — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** projects wake on GitHub events plus one 5-minute heartbeat; the engine keeps three automatic repairs; a stuck-card detector turns a card red with « bloquée depuis X » and sends one ntfy; the dev machine serves checks passes in arrival order with no schedule; two runners per private project; labels pruned; ntfy is the only notification channel.

**Architecture:** the heartbeat stays `wake.yml` → `scripts/wake.mjs`. `heal()` (`scripts/relay/watch.mjs`) shrinks to the two replays (`retryRateLimited`, `retryLaunches`), R3 `releaseStaleLocks`, the new `watchStuck()` (`scripts/relay/stuck.mjs`, which carries R1 and R2) and the normal-flow jobs. `scripts/relay/frozen.mjs`, `scripts/lib/frozen.mjs`, `panel/frozen.mjs`, the watch and outage retry ladders and the per-event safety nets go with their tests. The stuck state lives in a relay state ref (`gh.getState/setState('stuck')`), read by the panel like `state-suite`. `.factory/` is never edited.

**Spec:** issue #792 (items 1–7, « Pendant la transition »). Out of scope: step 4 (project-specific scripts, size cap, no-project-name test), step 5 (idea filtering, `ensureHunt`), `server-cleanup.mjs` (its « nuit » is the disk cleanup).

## Global Constraints

- `npm test` or `node --test test/<file>.test.mjs`, never a bare `node --test`. Tests of removed mechanisms are deleted with them; `test/relay-chaos.test.mjs` stays green.
- Every relay step survives one failed GitHub call (`retriedLater`, or the next heartbeat finds the work from GitHub); writes after a launch or a merge go through `inPlace`.
- Only trusted comments count as a move. Lists paginated. No project name in factory files.
- A read failure never turns a card red (unknown = busy).
- A phone alert is noted before it is sent; a failed send unsets the note.
- Panel: `const project = app.current` before the first `await`; module memory cleared in `onReset`; French, « vous »; 320–390 px.
- Timings in `scripts/lib/stuck.mjs`: `STUCK_MS = 60 min`, `RED_AFTER_MS = 15 min`.

## Review Focus

1. A card waiting for the owner is never stuck (unless the owner spoke last and nothing followed).
2. Waiting for the machine is never a failure (busy; no give-up in `machine-turn.mjs`).
3. One repair and one alert per card and step signature.
4. Cards left by the old engine: old frozen/watch/outage notes ignored; a started card stripped of its labels is resumed.
5. A GitHub failure during the detector: no red on an unreadable card, no doubled alert.

## Order

1. One wake-up source — keep `wake.yml`/`wake.mjs` (dispatched from outside GitHub every 5 minutes, reaches every project the key lists; GitHub's cron skips ticks; `wakeGuard` fires only when the project already has events). `wake.mjs` always dispatches (no `event=schedule` read). `factory.yml` loses `schedule:`; the panel's trigger upgrade strips it from projects; the relay ignores a `schedule` event before the lock. `wakeGuard` and the `guard` state go.
2. Machine queue without schedules — `machine-turn.mjs`: `nextInLine(tickets)` in arrival order (same-suite supersede kept); no night, no PR priority, no max wait, no give-up; `machine` transient cause and `MACHINE_RETRY_MS` go; the job backstop is GitHub's only limit. Settings `night`, `FACTORY_MACHINE_NIGHT`, `FACTORY_MACHINE_MAX_WAIT_MS` and the panel fieldset go.
3. Stuck-card detector (TDD) — `scripts/lib/stuck.mjs` (pure: phase, last move, step), `scripts/relay/stuck.mjs` (`watchStuck` on each heartbeat: busy check, R1 relaunch agent, R2 redo merge, R3 release stale lock, red + reason + one ntfy, state ref `stuck`), owner's « réessaie » on a red card, `panel/stuck.mjs` (red line « Bloquée depuis … : raison »).
4. Repairs removed — see the table in the PR; `frozen.mjs` (relay, lib, panel), outage ladder, watch retries, per-event safety nets.
5. ntfy only — `notifyWaiting` keeps its sent keys in a state ref, no « alerte envoyée » comment. Labels: `factory:release-checking` folded into the release watch note (`online: true`), added to `OBSOLETE_LABELS`.
6. Two runners per private project — `dev-server.sh` keeps `<prefix>1` and `<prefix>cles` and removes every other runner of the project on this server (busy ones left and named); light-runner code goes; `--tous` runs every private project.
7. Docs, ADR, PR notes.

## Repairs inventory

| # | Repair | Verdict |
|---|---|---|
| 1 | guard note (watch) | removed (item 1) |
| 2 | `wakeGuard` (events) | removed (item 1) |
| 3 | `retryRateLimited` | kept: replay |
| 4 | `retryLaunches` | kept: replay |
| 5 | `dropStaleRelaunchLabels` | removed: detector R1 |
| 6 | `closeMerged` on the tick | removed from the tick: R2 |
| 7 | `relaunchIdle` | replaced by R1 |
| 8 | `releaseStaleLocks` | kept = R3 |
| 9 | `reportLost` / `neverGotMachine` | removed: detector |
| 10 | `closeAsked` | removed: R3 |
| 11 | `retryOutages` + outage ladder | removed; one replay kept, then the detector |
| 12 | `retryLostChecks` preview | removed: detector |
| 13 | `retryLostChecks` live site | removed: detector |
| 14 | `frozenChecks` | removed: detector |
| 15 | `frozenLaunch` | replaced by R1 |
| 16 | `alertOutages` | replaced by one ntfy per card |
| 17 | `unstickRedos` | removed: detector |
| 18 | `repairLabels` | removed: detector (R1 `resume`) |
| 19 | `unstickConflicts` on every event | removed per event; kept on the heartbeat |
| 20 | `frozen-retry` | replaced by `stuck-retry` |
