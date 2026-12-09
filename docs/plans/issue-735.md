# Fallback agent: one rights level per stage (issue #735) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On the "GitHub Actions" engine, every agent run gets exactly one of three static rights levels (answer / prepare / build), chosen by the factory from the stage alone, with no `id-token` right.

**Architecture:** `decide` outputs `agentLevel` (pure function of the stage; continuation stages read the card's labels). `relay.yml` replaces the single `agent` job by three jobs with static minimal `permissions`, each gated on `agentLevel`, all passing `github_token: ${{ github.token }}` to the action. At the prepare level the agent holds no `contents: write` token: it commits documents on a local branch, a factory step bundles that branch as an artifact, and a separate key job (`docs-save`, never touched by the agent) verifies the changed paths and pushes / opens the PR itself. Because the workflow token raises no workflow event, `release` now replays what the agent's writes used to trigger.

**Tech Stack:** Node 22 ESM, `node:test`, GitHub Actions YAML read as text (no YAML library).

**Spec:** issue #735 (validated spec), `docs/adr/0054-l-agent-de-secours-est-garde-avec-un-niveau-de-droits-par-etape.md`, `GLOSSARY.md` ("Agent de secours", "Niveau de droits").

## Global Constraints

- Run tests with `npm test` or `node --test test/<file>` — never a bare `node --test`.
- Every `uses:` of another repo is pinned `@<40-char sha> # vN` (reuse the shas already in `relay.yml`: checkout `11d5960a…`, setup-node `49933ea5…`, claude-code-action `d305b0f2…`, upload-artifact `ea165f8d…`, download-artifact `d3f86a10…`). No new action.
- Job families (`test/job-families.test.mjs`): the three agent jobs read a secret → `runs-on: ubuntu-24.04` literally; `docs-save` and `release` are key jobs → `runs-on: ${{ vars.FACTORY_RUNS_ON_KEYS && fromJSON(vars.FACTORY_RUNS_ON_KEYS) || 'ubuntu-24.04' }}`.
- Do not edit `.factory/` nor `.claude/skills/` (edit `agent/…`; the sync commit regenerates the copies).
- Cloud Claude path unchanged: `fireAgent`'s routine branch, the payload shape and the panel are not touched. Stage files keep their current text for Cloud Claude; fallback-only text is added as a clearly scoped paragraph.
- The level depends on the stage (and, for `resume`/`feedback`, on the card's labels) only — never on message text, never on a field the agent or the payload author supplies other than `stage`, `issue`, `pr`.
- No agent job ever gets `actions: write` (it could dispatch itself a `build` payload) nor `id-token`.
- Project names never go in public files/messages; GitHub lists are paginated; item reads ask only the needed fields (see "Pièges connus").

## Review Focus

1. **Events no longer raised.** With `github.token`, the agent's label removals, pushes and PR openings start no workflow. Expected: the card still moves on (replay of the `factory:running` removal, checks of a PR left with `factory:checks`, merge of a docs PR). Pinned in Task 4.
2. **Continuation stage on a card with no phase label** (`resume` on a card blocked before any phase). Expected: lowest level, answer. Pinned in Task 1.
3. **Docs branch built on an old base / existing open docs PR.** Expected: only the diff from the merge base with the default branch is judged and pushed. Pinned in Task 3.
4. **Renames, deletions, symlinks, submodules of a document path** (`GLOSSARY.md` → symlink, `docs/adr/x.md` renamed from `src/x.js`). Expected: refused. Pinned in Task 3.
5. **Stack sheet that needs code** (the `package.json` hookup of `stack.md` step 4). Expected at prepare level: refused with a clear message, card blocked; the owner is told Cloud Claude can do it. Pinned in Task 3. Known limit, to state in the PR summary: at answer/prepare level `usage.mjs` cannot push to `claude/factory-usage` (it already "continues on failure"), so these fallback runs are missing from « Consommation ».

---

### Task 1: `levelOf` — every stage in one level

**Files:**
- Create: `scripts/lib/agent-level.mjs`
- Test: `test/agent-level.test.mjs`

**Interfaces:**
- Produces: `export const LEVELS = ['answer', 'prepare', 'build']`; `export function levelOf(stage: string, labels: string[] = [], hasPr = false): 'answer' | 'prepare' | 'build'`; `export const STAGE_LEVELS: Record<string, 'answer'|'prepare'|'build'|'phase'>`.

Table (exact):
- `answer`: `question`
- `prepare`: `grilling`, `spec`, `framing`, `stack`, `docs`
- `build`: `build`, `bugfix`, `fix-checks`, `audit`, `hunt`, `foundation`, `ui-polish`, `visual-fix`, `acceptance-fix`, `update-branch`, `skills-fix`, `screenshots`, `code-review`, `design-pass`, `readme`
- `phase`: `resume`, `feedback` → `build` when `hasPr` or labels include `L.building` or `L.resumeQueued` or any of `L.checks`, `L.fixing`, `L.visualReview`, `L.acceptance`; else `prepare` when labels include `L.grilling` or `L.specReview`; else `answer`.
- anything else (unknown, empty, non-string, `__proto__`) → `answer` (use `Object.hasOwn`).

- [ ] **Step 1: failing tests** in `test/agent-level.test.mjs`:
  - `every stage file is ranked`: for each `agent/stages/*.md` basename, `Object.hasOwn(STAGE_LEVELS, name)`.
  - `every stage the relay emits is ranked`: collect `fire\('([a-z-]+)'` and `stage: '([a-z-]+)'` from `scripts/lib/decide.mjs`, `scripts/lib/labels.mjs` (the `buildStage` literals) and `scripts/relay/*.mjs`; each is in `STAGE_LEVELS`.
  - exact table above via `assert.equal(levelOf(stage), level)`.
  - `levelOf('nope') === 'answer'`, `levelOf('') === 'answer'`, `levelOf(undefined) === 'answer'`, `levelOf('constructor') === 'answer'`.
  - phase: `levelOf('feedback', [L.building]) === 'build'`; `levelOf('resume', [L.grilling]) === 'prepare'`; `levelOf('resume', [L.specReview]) === 'prepare'`; `levelOf('feedback', [], true) === 'build'`; `levelOf('resume', []) === 'answer'`; `levelOf('resume', [L.grilling, L.building]) === 'build'`.
  - `levelOf('question', [L.building], true) === 'answer'` (labels never raise a non-phase stage).
- [ ] **Step 2:** `node --test test/agent-level.test.mjs` → FAIL (module missing).
- [ ] **Step 3:** implement.
- [ ] **Step 4:** run again → PASS. **Step 5:** commit (`feat: rights level of each agent stage (#735)`).

### Task 2: `decide` outputs `agentLevel`

**Files:**
- Modify: `scripts/relay/events.mjs` (`handleEvent`, the `ev.kind === 'dispatch'` branch, ~line 301), `scripts/relay.mjs` (both `writeOutputs({ … agent: 'false' …})` defaults: add `agentLevel: ''`)
- Test: `test/relay-agent-level.test.mjs` (same relay harness as `test/relay.test.mjs`)

**Interfaces:**
- Consumes: `levelOf` (Task 1).
- Produces: job output `agentLevel` ∈ `answer|prepare|build` whenever `outputs.agent === 'true'`.

Behaviour: parse `ev.payload` as JSON inside try/catch (unparsable → stage `''` → `answer`). For `resume`/`feedback` only, read live labels of `payload.pr || payload.issue` with the existing `liveLabels(n)`; a failed read → `answer` is **not** acceptable for a passing GitHub failure: let a rate-limit/outage error propagate (it is replayed by `retriedLater`), any other error → `answer`. `hasPr = Boolean(payload.pr)`.

- [ ] **Step 1: failing tests:** dispatch event with payload `{stage:'question',issue:3}` → `outputs.agentLevel === 'answer'`; `{stage:'spec'}` → `prepare`; `{stage:'build'}` → `build`; `{stage:'feedback',issue:3}` with issue labels `[L.building]` → `build`, with `[L.specReview]` → `prepare`; `{stage:'zzz'}` → `answer`; payload `not json` → `answer`; a payload carrying `"level":"build","stage":"question"` → `answer`.
- [ ] **Step 2–4:** fail, implement, pass. Also run `node --test test/relay.test.mjs test/relay-chaos.test.mjs`. **Step 5:** commit.

### Task 3: the documents save (`docs-save`), factory side

**Files:**
- Create: `scripts/lib/docs-save.mjs` (pure), `scripts/relay/docs-save.mjs` (IO: git in a bare repo + GitHub client)
- Modify: `scripts/relay.mjs` (new command `docs-save`), `scripts/relay/shared.mjs` (export `isStackDocFile`)
- Test: `test/docs-save.test.mjs`

**Interfaces:**
- `saveKind(branch: string, issue: number): 'docs' | 'stack' | null` — `claude/docs-<issue>` → `docs`; `claude/issue-<issue>-stack` → `stack`; anything else (other number, suffix, case) → `null`.
- `allowedFor(kind)`: `docs` → existing `isDocFile` (`GLOSSARY.md`, `GLOSSARY-MAP.md`, `docs/adr/<name>.md`); `stack` → `isStackDocFile = (f) => f === 'STACK.md' || /^\.factory\/journal\/[^/]+\.jsonl$/.test(f)`. (Derived from `agent/stages/docs.md` and `stack.md`; `framing.md` commits no file — `PRODUCT.md`/`DESIGN.md` are written at `foundation`, build level. Before keeping the journal pattern, check in `scripts/checks.mjs`/`scripts/lib/fabrication.mjs` that a stack PR needs its journal; if not, drop it.)
- `saveProblems(rawDiff: string, kind): string[]` — input is `git diff --raw --no-renames -z <base> <tip>`; returns the refused paths. A path is refused unless: status `A` or `M`, new mode `100644`, and `allowedFor(kind)(path)`. Empty diff → `[]` and nothing to save.
- `relay.docsSave({ bundlePath, branch, issue, git }): Promise<{ saved: boolean, refused: string[], pr?: number }>`.
- CLI: `node scripts/relay.mjs docs-save --bundle <file> --branch <name>`; `issue` comes from `PAYLOAD` (as `release` does), never from the artifact.

`docsSave` algorithm (decisions, in order):
1. `kind = saveKind(branch, issue)`; `null` → log, return `{ saved: false, refused: [] }` (nothing posted).
2. In a fresh `git init --bare` under `RUNNER_TEMP` (no working tree is ever written): `git -c transfer.fsckObjects=true fetch <authenticated origin> <default>` then `git -c transfer.fsckObjects=true fetch <bundle> <branch>:refs/factory/incoming`. A fetch of the bundle that fails → treated as a refusal with path list `[]` and reason "illisible".
3. `base = git merge-base origin-default incoming`; none → refusal. `problems = saveProblems(diff(base, incoming), kind)`.
4. **Refused** (`problems.length`): comment on `issue` with `say(…)` then add `L.blocked` (and for `stack`, nothing is pushed, the card keeps `L.building`). Text (French, exact):
   « Je n'ai pas enregistré les documents de cette étape : sur le moteur « GitHub Actions », elle n'a le droit d'enregistrer que les documents du projet, et l'enregistrement contenait autre chose (`<up to 5 paths>`…). Rien n'a été modifié dans le projet. Répondez ici pour que je reprenne, ou passez le « Moteur des agents » sur « Cloud Claude » dans Paramètres si cette étape doit vraiment toucher au code. »
   Paths go inside backticks through the existing escaping used for file names in `say` messages (they are agent-written text: no HTML comment may survive — strip with `NOTE` of `scripts/lib/trust.mjs`).
5. **Accepted:** `commit = git commit-tree incoming^{tree} -p base -m 'docs: glossary and decisions (#<issue>)'` (stack: `'docs: stack sheet (#<issue>)'`), author/committer `github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>`; `git push --force <origin> <commit>:refs/heads/<branch>` (the factory owns these two branch shapes). Then, PR: an open PR with this head (list pulls by `head=<owner>:<branch>`, `// one page: one head branch has at most one open PR`) is reused; else `gh.createPr` toward the default branch (`workBranch(config.production, def)` as `mergeDocsPr` does) with a factory-written title/body — `docs`: « Glossaire et décisions (#n) », no `Closes`, no label, then `mergeDocsPr(pr)`; `stack`: title « Fiche stack technique (#n) », body = the French sentence of `stack.md` step 6 + `<!-- factory-nothing-to-test -->` + `Closes #n`, add `L.checks`, comment the PR link on the issue, `gh.dispatch(PROJECT_WORKFLOW, def, { payload: JSON.stringify({ checksFor: pr }) })`.
6. Every GitHub write after the push goes through `inPlace` (`scripts/relay/shared.mjs`); a failure before the push throws and is retried by `retriedLater` (add `docs-save` to `rateLimitHandled` commands if that list is closed).

- [ ] **Step 1: failing tests** (`test/docs-save.test.mjs`; real git in `mkdtempSync` repos for the IO part, fake `gh` as in `test/relay.test.mjs`):
  - `saveKind`: `('claude/docs-7', 7) → 'docs'`, `('claude/issue-7-stack', 7) → 'stack'`, `('claude/docs-8', 7) → null`, `('claude/docs-7x', 7) → null`, `('main', 7) → null`.
  - `saveProblems` accepts `A GLOSSARY.md`, `M docs/adr/0001-x.md` for `docs`; refuses `M src/app.js`, `A docs/adr/sub/x.md`, `D GLOSSARY.md`, `GLOSSARY.md` with new mode `120000`, a `160000` entry, `A STACK.md` for kind `docs`, `M package.json` for kind `stack`, `A .github/workflows/x.yml`; a path with a newline or quotes is read correctly (`-z`).
  - **a save with code is refused**: bundle of a branch that changes `GLOSSARY.md` and `src/app.js` → `saved === false`, no push happened (remote bare repo has no `claude/docs-7`), one comment containing `src/app.js`, `L.blocked` added to issue 7, no `createPr`.
  - **code added then removed in two commits** → accepted, and the pushed branch has exactly one commit on top of `base` (history squashed).
  - **documents only** → pushed, `createPr` called once with title « Glossaire et décisions (#7) », `merge` called (via `mergeDocsPr`).
  - **old base**: branch cut from `main~1` → accepted, diff judged from the merge base.
  - **open docs PR already exists** → no second `createPr`.
  - **stack**: `STACK.md` only → PR body contains `Closes #7` and `factory-nothing-to-test`, `L.checks` added, dispatch `{checksFor}` sent; `STACK.md` + `package.json` → refused, blocked.
  - **corrupt bundle** → refused, nothing pushed.
- [ ] **Step 2–4:** fail, implement, pass. **Step 5:** commit.

### Task 4: `release` replays what the agent's token no longer triggers

**Files:**
- Modify: `scripts/relay/events.mjs` (`release`, ~line 857)
- Test: `test/relay-release-events.test.mjs`; update existing release expectations in `test/relay.test.mjs` / `test/release.test.mjs` if they assert "no dispatch when the agent removed the lock".

Behaviour of `release(payload)` (the job only exists on the fallback engine):
1. For each `n` of `[payload.issue, payload.pr]`: remove `L.running` if still there (as today); then **always** dispatch `{ replay: n }` (today: only when the lock was left and `L.pending` is on). The replay run is exactly an `unlabeled factory:running` decision on live labels (`eventFromPayload`), so close requests, deferred messages, auto-go and step-less PRs are handled as on Cloud Claude.
2. For every open PR of the repo's own branches linked to `payload.issue` (`prIssue(pr) === issue`, list read on all pages, labels/branch fields only) and not already in step 1: `isDocsBranch(head)` → `mergeDocsPr(n)`; carries `L.checks` and not `L.running` → dispatch `{ checksFor: n }` (the checks job's concurrency group cancels a duplicate).
3. Each dispatch is independent: one failing does not skip the others; errors are logged, a rate limit is rethrown (existing `retriedLater` path).

- [ ] **Step 1: failing tests:** (a) agent removed `factory:running` itself → `{replay: issue}` still dispatched; (b) build run that left PR #12 (`Closes #7`, `factory:checks`) → `{checksFor: 12}` dispatched; (c) open `claude/docs-7` PR with only `GLOSSARY.md` → merged; (d) a fork's PR or an outsider's PR linked to #7 → ignored; (e) first dispatch throws once → the others still sent.
- [ ] **Step 2–4:** fail, implement, pass; run `node --test test/relay-chaos.test.mjs test/relay.test.mjs test/github-lists.test.mjs test/agent-trusted-lists.test.mjs`. **Step 5:** commit.

### Task 5: `relay.yml` — three agent jobs, `docs-save`, no `id-token`; the guard and the "Pièges connus" rule

**Files:**
- Modify: `.github/workflows/relay.yml`, `test/relay-workflow.test.mjs:309` (`job('agent')` → loop on the three jobs), `test/job-families.test.mjs` (the "fallback agent always runs on GitHub's machines" test → the three names), `CLAUDE.md`
- Create: `test/agent-levels-workflow.test.mjs`

**Workflow (decisions):**
- `decide.outputs.agentLevel: ${{ steps.relay.outputs.agentLevel }}`.
- Jobs `agent-answer`, `agent-prepare`, `agent-build`: same `needs: decide`, `runs-on: ubuntu-24.04`, `timeout-minutes: 120`, same steps as today's `agent` (checkout `fetch-depth: 0`, payload step, action). Conditions:
  - `agent-build`: `needs.decide.outputs.agent == 'true' && needs.decide.outputs.agentLevel == 'build'`
  - `agent-prepare`: `… && needs.decide.outputs.agentLevel == 'prepare'`
  - `agent-answer`: `… && needs.decide.outputs.agentLevel != 'build' && needs.decide.outputs.agentLevel != 'prepare'` (empty or unknown → answer).
- Permissions (exact, nothing else):
  - `agent-answer`: `contents: read`, `issues: write`, `pull-requests: read`
  - `agent-prepare`: `contents: read`, `issues: write`, `pull-requests: read`
  - `agent-build`: `contents: write`, `issues: write`, `pull-requests: write`, `actions: read`
  (`pull-requests: read`: on a private repo the agent reads open PRs and their threads, cf. #726; it is no write right.)
- Action inputs, all three: add `github_token: ${{ github.token }}`; keep `claude_code_oauth_token`, `allowed_bots`, `claude_args`. Prompt: today's three lines + one static line per job:
  - answer: `Niveau de droits de ce run : Répondre (lire le projet, écrire ta réponse). Si GitHub te refuse une action, n'essaie aucun autre chemin : dis-le dans ta réponse et termine.`
  - prepare: `Niveau de droits de ce run : Préparer (écrire sur les demandes ; les documents du projet restent en commit local, la factory les enregistre). Si GitHub te refuse une action, arrête-toi, dis-le sur la carte, mets factory:blocked, n'essaie aucun autre chemin.`
  - build: `Niveau de droits de ce run : Construire. Si GitHub te refuse une action, arrête-toi, dis-le sur la carte, mets factory:blocked, n'essaie aucun autre chemin.`
- `agent-prepare` extra steps after the action, `if: always()`, plain bash (no factory script runs on this agent-controlled machine with a token): read `issue` from `steps.payload.outputs.json` with `jq -r '.issue // empty'` passed through `env:`; for `b` in `claude/docs-$issue` `claude/issue-$issue-stack`: if `git rev-parse -q --verify "refs/heads/$b"` and it has commits not on `origin/<default>` → `git bundle create "$RUNNER_TEMP/save/$b.bundle" "origin/HEAD..$b"` (flatten `/` to `__` in the file name) ; then `actions/upload-artifact` (name `factory-docs-save`, `if-no-files-found: ignore`, `retention-days: 1`).
- Job `docs-save`: `needs: [decide, agent-prepare]`, `if: always() && needs.decide.outputs.agent == 'true' && needs.decide.outputs.agentLevel == 'prepare'`, key runner `runs-on`, `timeout-minutes: 10`, permissions `contents: write`, `pull-requests: write`, `issues: write`, `actions: write`. Steps: checkout of `phoibe/factory` into `.factory-src` (as `release`), setup-node, `download-artifact` (`continue-on-error: true`: no artifact = nothing to save), then for each `*.bundle`: `node .factory-src/scripts/relay.mjs docs-save --bundle <file> --branch <name restored>` with `GITHUB_TOKEN`, `PAYLOAD`; the usual `Rate limited: retried at the next tick` step. No checkout of the project repository in this job.
- `release`: `needs: [decide, agent-answer, agent-prepare, agent-build, docs-save]`, condition unchanged.
- Update the header comment of the workflow (the fallback agent = three jobs, one level each, ADR 0054).

- [ ] **Step 1: failing test** `test/agent-levels-workflow.test.mjs` (uses `workflowJobs` of `scripts/lib/job-families.mjs`; a helper `perms(body)` reads the job-level `permissions:` map; must **fail on today's `relay.yml`**):
  - every job of every file in `.github/workflows/` whose body matches `anthropics/claude-code-action@`: has no `id-token`, no `actions: write`, no `permissions: write-all`, has a job-level `permissions:` block, passes `github_token: ${{ github.token }}`, and its name is one of `agent-answer|agent-prepare|agent-build`.
  - no workflow file contains `id-token: write` in a job that reads `CLAUDE_CODE_OAUTH_TOKEN`.
  - exact `deepEqual` of the three permission maps above.
  - the three `if:` lines equal the strings above; exactly one of them is true for each of `'' | 'answer' | 'prepare' | 'build' | 'zzz'` (evaluate with a 5-line string check, not an expression engine: assert `agent-answer`'s condition contains both `!= 'build'` and `!= 'prepare'`).
  - the steps of the three jobs are identical once the `Niveau de droits` prompt line and the prepare-only save steps are removed.
  - each prompt contains `n'essaie aucun autre chemin`.
  - `docs-save` has no `claude-code-action`, no `secrets.CLAUDE_CODE_OAUTH_TOKEN`, does not check out the project (every `actions/checkout` in it has `repository: phoibe/factory`), and `needs` `agent-prepare`; `agent-prepare` contains no `.factory-src`.
  - `release` needs the three agent jobs and `docs-save`.
  - "the old organisation is refused": the same assertions, run as a function over an inline copy of today's `agent` job (with `id-token: write`), report a problem.
- [ ] **Step 2:** `node --test test/agent-levels-workflow.test.mjs` → FAIL (`agent` job has `id-token: write`).
- [ ] **Step 3:** edit `relay.yml`; fix the two existing tests that name the `agent` job.
- [ ] **Step 4:** `node --test test/agent-levels-workflow.test.mjs test/relay-workflow.test.mjs test/job-families.test.mjs test/workflow-pins.test.mjs test/workflow-test-scope.test.mjs test/key-runners-scope.test.mjs test/key-runners-docs.test.mjs test/job-output.test.mjs` → PASS.
- [ ] **Step 5:** add to `CLAUDE.md`, end of "Pièges connus" (exact text):

  `- **L'agent de secours (une tâche de .github/workflows qui lance claude-code-action) n'a jamais le droit « id-token » ni « actions: write », reçoit le jeton du workflow (\`github_token\`) et tourne dans une des trois tâches \`agent-answer\`, \`agent-prepare\`, \`agent-build\`, dont les droits sont fixes ; le niveau vient de \`levelOf\` (scripts/lib/agent-level.mjs) d'après l'étape seule, une étape inconnue reçoit Répondre, et toute nouvelle étape y est rangée.** Tenue par : les tests test/agent-levels-workflow.test.mjs et test/agent-level.test.mjs. Cas : #735.`
- [ ] **Step 6:** commit.

### Task 6: agent instructions for the fallback levels

**Files:**
- Modify: `agent/AGENT.md` (new short section before `## Interdits`), `agent/stages/docs.md` (step 4 of « La petite PR de documents »), `agent/stages/stack.md` (step 6), `agent/stages/question.md` (step 5)
- Test: `test/agent-level-instructions.test.mjs`

Text to add (French, exact meaning; keep each under ~6 lines):
- `agent/AGENT.md`, section `## Agent de secours : niveau de droits` — the run's prompt names the level (Répondre, Préparer, Construire); absent line = Cloud Claude, nothing changes. A refused action (HTTP 403, « Resource not accessible by integration », push refusé) is a limit of the level, not an outage: stop, say it in one plain sentence on the card (in the answer itself for a question), put `factory:blocked` (not for a question), remove `factory:running`, never try another way (other token, API instead of git, other branch, other tool). `usage.mjs` and other pushes may fail at Répondre/Préparer: that one is not a refusal to report, continue.
- `docs.md` step 4: « **Agent de secours au niveau Préparer** : ne pousse pas et n'ouvre pas de PR. Laisse ton commit sur la branche locale `claude/docs-<n>` : à la fin du run, la factory l'enregistre et le fusionne s'il ne contient que `GLOSSARY.md`, `GLOSSARY-MAP.md` et `docs/adr/*.md` ; sinon elle le refuse et bloque la carte. »
- `stack.md` step 6: same, branch `claude/issue-<n>-stack`, only `STACK.md`; the factory opens the PR and posts its link; if step 4's hookup (code) is needed, do not write it: say on the issue that this step needs the Cloud Claude engine, put `factory:blocked`.
- `question.md` step 5: one clause — a refused action is said in the answer.

- [ ] **Step 1: failing test:** `agent/AGENT.md` contains `## Agent de secours : niveau de droits`, `n'essaie` / `jamais` + `autre chemin`, `factory:blocked`; `docs.md` and `stack.md` contain `Agent de secours au niveau Préparer` and `ne pousse pas`; the branch names in those paragraphs satisfy `saveKind(name.replace('<n>', '7'), 7) !== null` (ties the instructions to Task 3). No `.factory/` file changed (`git diff --name-only` is not asserted; just do not edit them).
- [ ] **Step 2–4:** fail, write, pass. **Step 5:** `npm test` (whole suite) → PASS; commit.

## Self-check against the acceptance criteria

- (5) every stage ranked, unknown → answer: Task 1, Task 2.
- (6) answer has no file/PR write right: Task 5 exact maps; prepare refuses a save with code: Task 3.
- (7) no `id-token`: Task 5.
- (8) refusal → message + blocked: Task 3 (factory side), Task 6 (agent side), prompts in Task 5.
- (9) "Pièges connus" rule + guard failing on today's workflow: Task 5.
