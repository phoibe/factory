# Retire three finished legacy passages, after a one-off read-only check (issue #991)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development or superpowers:executing-plans. Steps use `- [ ]`.

**Goal:** check once, on every project the key sees, that the former trial branch, the projects' own scheduled wake-up and the old round marker are finished, then remove the code that only served them.
**Architecture:** two PRs, because the check needs `FACTORY_RUNNERS_TOKEN`, which only a factory workflow running code merged on main may hold (never dispatch an unmerged branch). PR A adds a throwaway tool outside the counted engine and one step in `vulns.yml`. After its merge the run resumes, dispatches the workflow on main, posts the counts, and PR B removes the passages found finished everywhere, plus the tool.
**Spec:** `node .factory/scripts/thread.mjs 991` (Spec version 1, binding). **Tech:** Node 22 ESM, no dependency, `npm test -- <file>`.

## Global Constraints
- The tool only reads: every call is a GET, a non-GET throws before it leaves. Logs are public: counts and HTTP statuses only, never a project name, a path or GitHub's error text.
- Unreadable = « not checked », never « finished ». A passage is retired only if, over the followed projects, `left = 0` **and** `unread = 0`, **and** no listed repository is of unknown status (see Task 1). Otherwise its code stays and issue 991 says which passage and what to do.
- Key listing refused or no key ⇒ nothing checked, exit 1. A rate limit ⇒ stop, exit 1, nothing concluded.
- Engine: 32691 lines, ceiling 32694; `tools/` and `test/` are not counted (`CODE` of scripts/lib/engine-size.mjs). PR A adds **exactly 3 lines** to `.github/workflows/vulns.yml` and nothing else under scripts/, agent/, panel/, .github/workflows/. `engine-ceiling.json` is touched in neither PR (a PR that changes it waits for « ok »).
- PR A: branch `claude/festive-hypatia-i8kxsn`, no `Closes`, no `claude/issue-991-…` branch, `<!-- factory-nothing-to-test -->`. PR B: branch `claude/issue-991-…`, `Closes #991`.
- No followed project's name anywhere (tests: `pierre/app`). `.factory/` and `.claude/skills/` are never edited by hand.

## Decided here (differs from, or completes, the brief)
1. **A 403 on the pull list is not « unread » when the branch is absent.** The key has no « Pull requests » right (docs/serveur-de-dev.md l.43-52: Administration, Variables, Actions, Contents, Dependabot alerts, Issues). GitHub closes a PR when its base branch is deleted, so « branch absent » already proves « no open PR on it ». The branch 404 is trusted only because the same repository's root was just read with the same « Contents » right. The pull list is still tried; a 403/404 there is counted apart (`implied`) and said in the message to the owner. Branch present ⇒ `left`, whatever the pulls say. Pull list 5xx ⇒ `unread`.
2. **« Followed » cannot be told from « no access » by a 404 on factory.config.json.** The root listing (`/contents`) is read first: not 200 ⇒ `unknown` (an empty repository lands there too), and one `unknown` blocks the three retirements. 200 without the file ⇒ `notFollowed`, no further call.
3. **The check reaches what the key reaches** (`/user/repos?affiliation=owner`, 10 pages): a followed project of an organisation, or one the key was not ticked for, is not seen and nobody can count it. The message on 991 says « projets vus par la clé », not « tous les projets ».
4. **`scripts/runners.mjs:73` (`p.event === 'schedule'`) is NOT legacy and stays.** `cancelStuck` lists every run of the project, its own branch suites at a fixed hour included (docs/serveur-de-dev.md l.337, test/runners-check.test.mjs l.145): a cancelled scheduled suite is not re-run. For the same reason `isTickRun` (scripts/lib/tick.mjs) keeps its `schedule` half: it tags those runs at runners.mjs:40. Only the comments there are reworded. Nothing to remove in `scripts/stable.mjs` (the factory's own hourly run).
5. **`scripts/lib/merge-generated.mjs` cannot be deleted**: `isGenerated` is used by agent/scripts/merge-guard.mjs. Only `MergeConflict`, `mergeBranchesSettling`, `touched` and the header story go.
6. **`ANNOUNCES` of agent/scripts/merge-guard.mjs keeps `preprod`**: it is the guard's detection of a commit that claims an update with the base; dropping the word saves no line and narrows a guard. Only the l.1 comment changes. `journal-check.mjs` loses `origin/preprod` from `closestBase` (no rule lost: the ref cannot exist once the branch is gone).
7. **Old-marker tests that hold a trust rule switch to the new marker, they are not deleted**: test/release.test.mjs « an outsider's comment with the questions marker does not free the lock » (named in CLAUDE.md), test/writers-markers.test.mjs l.77-78.
8. Without its special case, a `schedule` event becomes `kind: 'none'` (end of `eventFromPayload`): it takes the lock and decides nothing. test/relay-cli.test.mjs uses `schedule` as its default event (l.25): rerun it, it must stay green as it is.
9. The dispatch of `vulns.yml` also runs the nightly watch itself (a 4th line to skip it would pass the ceiling): same effect as any night, said in PR A.

## Review Focus
- A repository listed but answering 404 everywhere (key not ticked for it): `unknown`, never `notFollowed` nor `done`.
- An outsider's comment carrying the old marker on an open card: never counted (else anybody blocks the retirement).
- A GitHub error whose text holds the repository path: the log shows the status only.
- `# schedule:` in a comment of the trigger: not a schedule. A project with no `factory.yml` at all: `done` for that passage.
- A card answered after its old-form round, or with a newer new-form round: `done`.

---
## PR A — the check

### Task A1: `tools/legacy-check.mjs`
**Files:** create `tools/legacy-check.mjs`, `test/legacy-check.test.mjs`.
**Consumes:** `keyClient` (scripts/runners.mjs), `github` (scripts/lib/github.mjs; see there how a 404 surfaces, and reuse the `-> (\d{3})` status reading of scripts/vulns.mjs), `trustedAuthor` (scripts/lib/trust.mjs), `AGENT_MARKER`, `SESSION_MARKER`, `ROUND_RE` (scripts/lib/labels.mjs), `isRateLimited`.
**Produces:**
- `checkProject(read, repo) → { status: 'followed'|'notFollowed'|'unknown', preprod, schedule, round, pulls }` where the three passages are `'done'|'left'|'unread'` and `pulls` is `'read'|'implied'`. `read(path) → { status, data }`, GET only, all pages for a list (`paginate(`).
- `checkLegacy({ keyApi, clientFor, log }) → { listed, followed, notFollowed, unknown, preprod: { left, unread, implied }, schedule: { left, unread }, round: { left, unread } }`, or `null` when the listing is refused.
- CLI: prints four lines of counts (`listed: … followed: … not followed: … unknown: …`, then one per passage); exit 1 without key, on a refused listing or a rate limit, else 0.

Rules per followed project (owner = `repo.owner.login`; `repo.owner.type === 'Organization'` ⇒ `round: 'unread'`, writers are not asked here):
- **preprod:** `/repos/{r}/git/ref/heads/preprod` 200 ⇒ left; 404 ⇒ absent; else unread. Then `/repos/{r}/pulls?state=open&base=preprod&per_page=100`: ≥ 1 ⇒ left; 403 or 404 ⇒ `pulls: 'implied'`; other error ⇒ unread.
- **schedule:** `/repos/{r}/contents/.github/workflows/factory.yml` 200 ⇒ left when its text matches `/^\s*schedule:/m`; 404 ⇒ done; else unread.
- **round:** `.factory/stages/grilling.md` and `spec.md` must each be 200, hold `<!-- factory-round -->` and not `factory-upstream` (404 or old text ⇒ left; else unread). Then every open issue (not a PR) with comments (`// raw count: only says whether to read`): among its comments by a `trustedAuthor`, the last with `AGENT_MARKER`, without `SESSION_MARKER`, matching `ROUND_RE`; left when it holds `<!-- factory-upstream stage=` and no later trusted comment lacks `AGENT_MARKER`.

- [ ] Tests (fake `keyApi`, fake client from a `path → { status, data }` map that records method and path): clean project ⇒ three `done`; each rule above, one test per branch of it; the five Review Focus lines; listing refused ⇒ `null`, no project call; root 200 without factory.config.json ⇒ no further call; every recorded method is `GET` and `read` refuses anything else; with a fake error text holding `pierre/app`, the captured log matches `/^[a-z :;,()0-9-]+$/m` on every line and holds neither `pierre` nor `app`; rate limit ⇒ thrown.
- [ ] `npm test -- test/legacy-check.test.mjs` red, implement, green. Commit.

### Task A2: the workflow step
**Files:** `.github/workflows/vulns.yml` (3 lines, placed **before** `node scripts/vulns.mjs` so a failure of the watch cannot hide the check), `test/legacy-check.test.mjs`.
```yaml
      - if: github.event_name == 'workflow_dispatch'
        run: node tools/legacy-check.mjs
        env: { FACTORY_RUNNERS_TOKEN: '${{ secrets.FACTORY_RUNNERS_TOKEN }}' }
```
- [ ] Test: the step exists, carries that `if`, comes before the watch step, and the job still has `contents: read` only and `persist-credentials: false`.
- [ ] `set -o pipefail; npm test -- test/legacy-check.test.mjs test/vulns.test.mjs test/pages-install.test.mjs test/workflow-pins.test.mjs test/workflow-test-scope.test.mjs test/job-families.test.mjs test/no-project-names.test.mjs test/github-lists.test.mjs test/trusted-moves.test.mjs test/engine-ceiling.test.mjs`, then `npm test` in full (large request). `node scripts/engine-size.mjs --base origin/main` must show 32694, « Sous le plafond ».
- [ ] Commit, push, PR A: the engine-size section (« Durée : inchangée »), `<!-- factory-nothing-to-test -->`, what it is for, decision 9, « the tool and its step leave with the next PR ». No `<!-- factory-engine-grows -->`: no setting, label or stage, and the lines stay under the ceiling; say so in the PR.
- [ ] Issue 991: `factory:blocked`, message « En attente de la n° <PR A> … » with `<!-- factory-waits-for #<PR A> -->`.

## Outcome (2026-12-29)
- Check run on main: listed 8, followed 8, not followed 0, unknown 0. Former branch: left 0, not read 0, pull list refused 6. Own schedule: left 0, not read 0. Old round marker: left 0, not read 6.
- B1, B2 and B4 done. B3 not done, by the global constraint (`unread` must be 0): `ROUND_RE` and `ROUND` keep the old form. To finish it, the key needs the « Issues » right on the projects, then a new request checks again.
- Beyond the plan, found unused once B1 was out: `getTree` of the client, and the `def`/`target` read of `mergePr`.
- Engine: 32655 → 32528 lines.

## On resume (PR A merged)
- [x] `gh workflow run vulns.yml --ref main`; `gh run watch <id>`; `gh run view <id> --log` (the legacy-check step). A failed step or exit 1 ⇒ nothing is retired: say why on 991 and stop there.
- [x] Post on 991, in plain French, before any removal: projects seen by the key, followed, not followed, unknown; for each passage: leftovers, not read; the pull lists the key could not read and why the absent branch settles it (decision 1); decision 3. Then which passages go and which stay.

## PR B — the removal (each task only if its passage is finished everywhere)

### Task B1: the former trial branch
**Files:** `scripts/relay/delivery.mjs` (`PREPROD`, the `setPrBase` block of `mergePr` l.89-95, `retirePreprod` l.200-224 and its export l.878, the `merge-generated` import l.6; comment l.178-180 rewritten: only the `production` branch of the first version is still moved; `PROD_BRANCH`, `moveProduction`, `followMain` stay), `scripts/relay/watch.mjs` l.33 and l.174, `scripts/lib/github.mjs` (`deleteBranch`, `mergeBranches`, `setPrBase` with their comments: no other caller in scripts/, agent/, panel/), `scripts/lib/merge-generated.mjs` (decision 5), `agent/scripts/journal-check.mjs` l.19-37, comments only in `agent/scripts/merge-guard.mjs` l.1 and `.github/workflows/relay.yml` l.457, l.472.
**Stay:** scripts/relay/contract.mjs l.36-37 (contract text for projects), docs/serveur-de-dev.md l.337 and l.632 (the projects' own suites), e2e/project-trigger.e2e.mjs, test/flaky-docs, test/machine-turn, test/sync, test/changelog* (`preprod` is a plain fixture there).
- [x] New test first (test/relay-watch.test.mjs): a tick with `gh.getBranch` wrapped to record its names never asks `preprod`, and the client of `github()` has no `deleteBranch`, `mergeBranches`, `setPrBase`. Red.
- [x] test/relay.test.mjs: delete l.2654 (PR left on preprod), l.2721 (conflict card), l.2907 (brought into main), l.2926 (conflict opens a card); l.2644 loses its `setPrBase` stub and assertion; `mergeBranches` leaves the lists of l.66, 77, 209, 2668 and the wrapper l.4432 if the fake no longer has it; l.2896 drops `preprod` from its branches. test/merge-generated.test.mjs keeps l.21 only. test/journal-check.test.mjs l.37-75 on `origin/HEAD` and `origin/main`. test/scope-754-outside.test.mjs l.166 loses `'preprod-retired'`. Check test/plain-field.test.mjs for the removed card site.
- [x] No security rule goes: the conflict card and its `plainField` leave together; `isGenerated` and the merge guard are untouched.
- [x] `npm test -- test/relay.test.mjs test/relay-watch.test.mjs test/relay-chaos.test.mjs test/merge-generated.test.mjs test/merge-guard.test.mjs test/merge-guard-rule.test.mjs test/journal-check.test.mjs test/scope-754-outside.test.mjs test/plain-field.test.mjs test/sync.test.mjs`. Commit.

### Task B2: the projects' own scheduled wake-up
**Files:** `scripts/relay/events.mjs` l.57-58 and `ignoredEvent` l.130, `scripts/relay.mjs` (import and re-export l.41, l.45, branch l.127), `panel/trigger.mjs` (`dropSchedule`, its call and the comments l.37-38, l.49), `panel/screen-rules.mjs` l.451 (commit message without « no own schedule »), comments of `scripts/lib/tick.mjs` and `scripts/runners.mjs` l.47 (decision 4: code unchanged).
- [x] Tests: test/relay.test.mjs l.333-338 deleted and `ignoredEvent` out of the import l.11; test/relay-events.test.mjs l.70-73 keeps its dispatched-tick half; test/panel-trigger.test.mjs: l.54 test deleted, l.42 loses the schedule fixture and assertion, l.61 stays. `{ kind: 'tick', event: 'schedule' }` fixtures everywhere stay as they are (decision 4), test/tick-run.test.mjs too.
- [x] No security rule goes (the event was ignored, not refused; it now decides nothing as `none`).
- [x] `npm test -- test/relay.test.mjs test/relay-events.test.mjs test/relay-cli.test.mjs test/panel-trigger.test.mjs test/tick-run.test.mjs test/runners-check.test.mjs test/decide.test.mjs`; `npm run test:e2e -- e2e/project-trigger.e2e.mjs`. Commit.

### Task B3: the old round marker (NOT done: 6 projects not read)
**Files:** `scripts/lib/labels.mjs` l.96 (`ROUND_RE = /<!-- factory-round -->/`; scripts/relay/state.mjs and scripts/lib/notify.mjs follow without a change, fix the state.mjs comment if it names the old form), `agent/scripts/release.mjs` l.19-22 (`ROUND` built from `ROUND_MARKER`, comment shortened).
- [ ] Tests: test/release.test.mjs l.137 « an old round marker still hands the card back » becomes « no longer hands it back » (`[]`); l.108, l.119, l.149 (decision 7) and test/writers-markers.test.mjs l.77-78 use `<!-- factory-round -->`; test/specs.test.mjs l.228 keeps the new marker only; test/relay-watch.test.mjs l.134, l.224 fixtures end with the new marker. test/fixtures/upstream-spec-559.md: leave it if nothing reads its marker.
- [ ] No security rule goes: `trusted()` still guards the marker, and its two tests stay.
- [ ] `npm test -- test/release.test.mjs test/writers-markers.test.mjs test/specs.test.mjs test/relay-watch.test.mjs test/notify.test.mjs test/relay-contract.test.mjs`. Commit.

### Task B4: the tool leaves, whole suites, PR
**Files:** delete `tools/legacy-check.mjs`, `test/legacy-check.test.mjs`, the 3 lines of `.github/workflows/vulns.yml` (even if a passage stays: the spec says the check is provisional); `docs/specs/` through `node .factory/scripts/specs.mjs save 991` then `index`.
- [x] `git grep -nE "retirePreprod|PREPROD|setPrBase|mergeBranches|deleteBranch|MergeConflict|ignoredEvent|dropSchedule|factory-upstream|legacy-check" -- scripts agent panel tools .github test e2e` shows only what a kept passage or decisions 4-6 explain.
- [x] `set -o pipefail`, then `npm test`, `npm run test:a11y`, `npm run test:e2e` in full; a red is replayed on main before it is called unrelated.
- [x] PR B: `Closes #991`, `<!-- factory-nothing-to-test -->`, the `node scripts/engine-size.mjs --base origin/main` section (expected about −90 lines against the « environ 70 » announced, no label, setting or stage more; « Durée : inchangée »; the ceiling file is left as it is), the spec's points ticked one by one, the counts posted on 991, each passage kept and why, and what is not covered: projects the key does not see (decision 3).
