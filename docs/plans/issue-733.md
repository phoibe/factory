# The thread lock holds in every launch mode (issue #733) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan in one go. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The lock that reserves thread reading to `thread.mjs` (#565) no longer depends on the folder where the agent starts; where it cannot be set up, the agent stops and says so on the issue.

**Architecture:** Today the lock is a PreToolUse hook in each project's `.claude/settings.json`. A routine serving several projects starts in the parent folder, Claude Code loads no project settings there, so `gate.mjs` never runs (`agent/scripts/transcript.mjs` already says so). Fix in two parts: (1) `gate.mjs` leaves a **witness** for its session each time it runs; (2) `thread.mjs`, the mandatory first read of every run, refuses to read anything unless the witness of this session is there, and then tells the agent to stop, post the fixed sentence on the issue and set `factory:blocked`.

**Amendment from the pilot (supersedes the first version of this plan):** nothing is installed into the user-level `~/.claude/settings.json`. Claude Code snapshots hooks at session start, so hooks written mid-session would not protect the current session, and silently editing user-level settings is an unwanted side effect. Without that install, moving the hook list out of `scripts/sync.mjs`, `hookCommand(script, scriptsDir)`, `markLocked`/`sessionLocked` and the `RETRY_NOTE` retry have no purpose: they are dropped (smallest change). The gate keeps refusing other read paths exactly as today.

**Why this design (3 lines):** A hook can only be loaded from the start folder or the user settings, and sync can only write inside a project, so the only place every launch mode shares is the script the agent must run first: the check lives there and fails closed (the spec allows it: « si la protection ne peut pas être mise en place, l'agent s'arrête et vous le dit »). In a multi-project routine the run therefore stops before reading anything instead of working without the lock. Everything ships in `agent/scripts/`, so installed projects get it at their next sync with nothing to redo.

**Tech Stack:** Node 22 ESM, `node --test`, no dependency. `STACK.md` unchanged.

**Spec:** issue #733, last `<!-- factory-spec -->` comment (read it with `node .factory/scripts/thread.mjs 733`).

## Global Constraints

- The refusal rule itself does not change: `readsThread`, `THREAD_REFUSAL`, `filterThread` stay byte-identical.
- No existing test or check removed, skipped or weakened; existing tests stay green untouched (`test/gate.test.mjs`, `test/thread.test.mjs`, `test/run-root.test.mjs`, `test/sync.test.mjs`).
- Routine creation does not change; one routine per project stays the normal way. Project `.claude/settings.json` produced by sync stays byte-identical; `scripts/sync.mjs` is not touched.
- Never edit `.factory/` nor `.claude/skills/` (source: `agent/`). Agent scripts import only `node:*` and `./*.mjs` siblings.
- Fail closed: no witness, no thread. A missing or stale witness, or any error while checking it, never lets a read through. Nothing is ever written to the user-level Claude Code settings.
- Never touch the real `~/.claude` in a test or a trial: always a temp `HOME` / `CLAUDE_CONFIG_DIR`; witnesses go to a temp `TMPDIR` in tests.
- Agent-facing text French « tu »; owner-facing French, vouvoiement, plain words; code and comments English. Each test written first and seen red. `npm test`, `npm run lint`, `npm run typecheck`, `npm run build` green at the end.
- Exact owner-facing sentence (`OWNER_NOTE`): « Je m'arrête : la protection qui m'empêche de lire les messages des personnes extérieures au projet n'a pas pu être mise en place dans ce mode de lancement, et je ne travaille pas sans elle. Lancez ce projet avec sa propre routine (une routine par projet), puis relancez la demande. »

## Review Focus

- `CLAUDE_CODE_SESSION_ID` absent from the Bash environment (other Claude Code version): no witness counts, not even a fresh one of another session, so `thread.mjs` stops with the note (fail closed; task 1 test).
- A witness of another session, or older than 10 min, never lets the read through (task 1 test).
- The gate writes its witness before anything else and even when the session is not a factory run (no journal), and a failure to write it never breaks the hook (task 1 test).
- One routine per project: the first `thread.mjs` call of a run passes (the gate ran for that very Bash call) and other read paths are refused as before (task 2 test).

---

### Task 1: the witness (`agent/scripts/run-root.mjs`, `agent/scripts/gate.mjs`)

**Files:** Modify `agent/scripts/run-root.mjs`, `agent/scripts/gate.mjs`; tests in `test/run-root.test.mjs`, `test/gate.test.mjs`.

**Interfaces — Produces (all in `run-root.mjs`):**
- `sessionId(raw)` → the existing sanitising (`replace(/[^\w-]/g, '').slice(0, 36)`, `'session'` when empty).
- `witnessGate(session, now = Date.now())`: writes `String(now)` to `tmpdir()/factory-runs/<sessionId>.gate` (best effort).
- `gateWitnessed(session, now = Date.now())` → boolean. With a session: its file exists and `0 <= now - value <= 10 * 60_000`. With `null`/empty: always `false` (fail closed, the folder is never listed).

- [ ] **Step 1: failing tests.** `test/run-root.test.mjs`: witness round trip (written then `gateWitnessed` true; 11 min later false; other session false; no session: false even right after a witness). `test/gate.test.mjs`: spawned hook, PreToolUse on `ls`, no journal at all → afterwards `gateWitnessed(session)` is true (temp `TMPDIR`).
- [ ] **Step 2:** `node --test test/run-root.test.mjs test/gate.test.mjs` → the new tests fail.
- [ ] **Step 3: implement.** In `gate.mjs` main: first thing, `witnessGate(session)` in its own `try`; the rest unchanged.
- [ ] **Step 4:** `npm test` green. **Step 5:** commit.

### Task 2: `thread.mjs` reads only under the lock

**Files:** Create `test/lock-multi.test.mjs`; modify `agent/scripts/thread.mjs` (constants + CLI block only, `main` untouched).

**Interfaces — Produces (`thread.mjs`):**
- `OWNER_NOTE` (exact sentence above).
- `STOP_NOTE = "Fil : le verrou de la factory ne tourne pas dans cette session (mode de lancement où il n'est pas chargé). Ne lis ce fil d'aucune autre façon et ne travaille pas : publie sur la demande exactement « " + OWNER_NOTE + " », mets le label `factory:blocked`, puis termine le run."`
- CLI block: `if (!gateWitnessed(process.env.CLAUDE_CODE_SESSION_ID))` → `stderr` gets `STOP_NOTE`, exit code 1, `main` is not called.

- [ ] **Step 1: the replay test** `test/lock-multi.test.mjs`. It imports only what exists before the fix (`sync` from `../scripts/sync.mjs`, `THREAD_REFUSAL`, `LEFT_ASIDE`), so it runs on the old code. Helpers: `layout()` (temp `start/` holding `start/factory`, `git init` + real `sync({ projectDir })`; temp `home/`, temp `TMPDIR`, temp `bin/gh` answering the repo, issue 733 by `alice` and one comment by outsider `mallory`); `claudeCode({ startDir, home, session })` that, like Claude Code, loads hooks only from `<startDir>/.claude/settings.json` and `<home>/.claude/settings.json`, fires them on `UserPromptSubmit` / `PreToolUse`, and, when not denied, really runs `node .factory/scripts/thread.mjs …`. Tests: **a routine serving several projects reads nothing and is told to stop** (status 1, empty stdout, stderr carries the exact owner sentence and `factory:blocked`); **one routine per project works as before** (thread printed with `LEFT_ASIDE`, no `mallory`; `gh api …/comments` and the MCP `get_comments` denied with `THREAD_REFUSAL`; `home/.claude` never created).
- [ ] **Step 2: prove red on the code before the fix (criterion 2).** `git worktree add <scratch>/pre-733 origin/main`, copy only `test/lock-multi.test.mjs` into it, run `node --test test/lock-multi.test.mjs` there: the multi-project test must fail on its assertions (the thread is printed), not on an import error. Keep the output for the PR summary, then `git worktree remove`.
- [ ] **Step 3: implement** the constants and the CLI block. **Step 4:** `npm test` green. **Step 5:** commit.

### Task 3: instructions, « Pièges connus », decision record

**Files:** Modify `agent/AGENT.md` (step 3 of « Comment tu es lancé »), `CLAUDE.md`; create `docs/adr/0051-le-verrou-des-fils-ne-depend-plus-du-dossier-de-depart.md` (format of 0047); test in `test/thread.test.mjs`.

- [ ] **Step 1: failing test** `the agent is told to stop and say so when the lock cannot be set up`: `agent/AGENT.md` contains `OWNER_NOTE` and `factory:blocked` in the same paragraph as `thread.mjs`; `CLAUDE.md` ends with a `## Pièges connus` part whose line cites `test/lock-multi.test.mjs` and `Cas : #733`, and that test file exists.
- [ ] **Step 2: AGENT.md.** After « Si le script échoue, ne lis pas le fil autrement : arrête-toi, le passage suivant reprendra. » add: the script first checks that the lock runs in this session; if it says it does not, read nothing, do no work, publish exactly `OWNER_NOTE` on the issue, put `factory:blocked`, end the run. Then regenerate `.factory/` with `node scripts/sync.mjs` (the way this repo does).
- [ ] **Step 3: CLAUDE.md**, new last part (first rule of the list, format of `agent/stages/audit.md` « Passe de sécurité » point 4):
  `- **La lecture d'un fil ne doit jamais dépendre d'un verrou chargé selon le dossier de départ : thread.mjs vérifie lui-même que le verrou tourne dans la session et refuse de lire sinon.** Tenue par : test/lock-multi.test.mjs. Cas : #733.`
- [ ] **Step 4: ADR 0051** (French, short): context (hooks of a project are not loaded from a parent folder), decision (witness + stop; no install at user level, and why), consequences (a multi-project routine stops at its first thread read and says so; one routine per project stays the way).
- [ ] **Step 5:** `npm test`, `npm run lint`, `npm run typecheck`, `npm run build` green; commit.

### Task 4: real conditions (for the PR summary, criterion 5)

Read-only, nothing real written, real `~/.claude` untouched.

- [ ] In this session (one routine per project): run `node .factory/scripts/thread.mjs 733` (the gate hook of this session runs first and leaves its witness) → the real thread is printed. With a made-up `CLAUDE_CODE_SESSION_ID` and a scratch `TMPDIR` (no witness) → exit 1, `STOP_NOTE`, nothing printed.
- [ ] Multi-project live run (`claude -p` from a parent folder): if it cannot run here, write it under « Pas vérifié en vrai », and say that in that mode no thread is read without the lock.
- [ ] PR summary: « Essayé en vrai : … » / « Pas vérifié en vrai : … », the red output of task 2 step 2, and the decision not to write anything into the user-level settings (ADR 0051).
