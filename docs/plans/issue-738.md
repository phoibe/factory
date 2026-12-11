# Trust follows the real write permission on organisation projects (issue #738) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a project owned by an organisation, a `MEMBER` or `COLLABORATOR` counts as trusted only when GitHub says they can write (write, maintain, admin); everyone else with read or triage becomes an outsider everywhere the factory already distinguishes one.

**Architecture:** Trust stays decided synchronously from `author_association` everywhere (`trustedAuthor`, `trusted`, the panel's role sets), but every GitHub answer that carries an author first goes through a `writersOnly` step that asks GitHub the permission of each candidate (`MEMBER`/`COLLABORATOR`, not the owner, not a bot) and rewrites the `author_association` of a read-only person to `READ_ONLY`, a value no role set contains. It runs at the existing chokepoints: the relay's GitHub client (`guard` in `scripts/lib/github.mjs`) plus the webhook payload in `relay.mjs decide`; the panel's `guardRead`; and, for the agent, the scripts that read comments (`thread.mjs`, the marker scripts) plus a new `writers.mjs` filter that the agent's lists are piped into. Answers are memoised for one pass only (one relay client = one run; one agent script process; five minutes in the panel). A personal project (owner `type: "User"`) asks nothing.

**Tech Stack:** Node 22 ESM, `node:test`, GitHub REST `GET /repos/{owner}/{repo}/collaborators/{username}/permission` (fields `permission`: admin/write/read/none and `role_name`: admin/maintain/write/triage/read/custom).

**Spec:** issue #738 (validated spec, owner said « go »), `GLOSSARY.md` entry « Inconnu » (updated in #764).

## Global Constraints

- Only `write`, `maintain`, `admin` count (in `permission` or `role_name`); `read`, `triage`, `none`, a 404 (not a collaborator) or any unreadable answer never do.
- Owner (login equal to the repository owner, case-insensitive), `github-actions[bot]`, `claude[bot]`, and `OWNER` association are trusted without asking. Connected robots (`[bot]` logins, `user.type === 'Bot'`) are never candidates: they stay treated as today.
- Personal project (repository `owner.type === 'User'`): no permission call at all, nothing changes. Unknown repository type (read failed or 404) counts as an organisation (asked).
- No cache across passes: the relay memo lives in the `github()` client (one per run), the agent memo in one script process, the panel memo 5 minutes (`WRITERS_TTL_MS = 5 * 60_000`) and cleared in `onReset`. Never persisted.
- Failure never trusts. Relay: an outage (`isGitHubDown`) or rate limit (`isRateLimited`) on the permission question is rethrown, so the step stops and is replayed (`retriedLater`, like any other read of the step — relay-chaos category 1); any other refusal (403, 422…) = untrusted for this pass. Agent scripts and panel: any failure = untrusted (the panel does not memoise a failure).
- Visibility rules unchanged: stripping notes from descriptions (`trustBodies`) stays public-only; `trustNotes`, `trustedAuthor`, `trusted` checks keep applying on private projects too, now with the downgraded association.
- Nothing already done is undone: no code closes, relabels or cancels a card because its author became read-only.
- Run tests with `npm test` or `node --test test/<file>`, never a bare `node --test`. Do not edit `.factory/` or `.claude/skills/` (edit `agent/…`; the sync commit regenerates the copies).
- Panel rules (CLAUDE.md): capture `app.token`/repo before the first `await`; every module memory cleared in its file's `onReset`; the token only goes to addresses built from the `API` constant.

## Review Focus

1. **GitHub down while asking a permission (relay).** Expected: the step throws a GitHub-down error (replayed later), nobody is trusted by default, and the next ask in the same client asks again (no memoised failure). Pinned in Task 1.
2. **Rights removed between two passes.** Expected: the next relay client (next pass) asks again and the person is untrusted; in the panel, an answer older than 5 minutes is asked again, and a 304 from the ETag cache is re-checked rather than served with the old trust. Pinned in Tasks 1 and 2.
3. **A former member no longer on the project (permission endpoint 404) or a repository read that fails.** Expected: untrusted, no throw; a failing repository read counts as an organisation. Pinned in Tasks 1 and 3.
4. **The human owner of an organisation project** (comments as `MEMBER`, role admin), and the agent writing as that account. Expected: trusted after one question per pass; his « Dernier lancement », spec and upstream markers keep working. Pinned in Tasks 1 and 4.
5. **Personal project collaborator.** Expected: trusted with zero permission calls (relay, agent, panel). Pinned in Tasks 1, 2, 3.

Known limit to state in the PR summary: if the relay's token cannot read permissions (403), every member of an organisation project is treated as an outsider (fail closed, as the spec asks).

---

### Task 1: Shared rule and relay client — parallélisable

**Files:**
- Modify: `scripts/lib/trust.mjs` (new exports; header comment says trust = owner, bots, `OWNER`, or a member/collaborator who can write)
- Modify: `scripts/lib/github.mjs` (`guard`, a `repoInfo` memo shared with `publicRepo`, `isWriter` memo, client method `writersOnly`; `routeOf` maps the segment after `collaborators/` to `:login`)
- Modify: `scripts/relay.mjs` (`decide`: payload through the client before `eventFromPayload`)
- Test: `test/org-writers.test.mjs` (new; holds the new CLAUDE.md rule)

**Interfaces:**
- Produces (in `scripts/lib/trust.mjs`, also copied next to the panel by `stamp-panel.mjs`):
  - `export const READ_ONLY = 'READ_ONLY'`
  - `export function canWrite(answer): boolean` — true iff `answer?.permission` or `answer?.role_name` is one of `admin`, `maintain`, `write`.
  - `export async function writersOnly(data, owner, isWriter: (login: string) => Promise<boolean>): Promise<typeof data>` — walks arrays and plain objects like `trustBodies`; a candidate is a plain object with `user.login` and `author_association` in `MEMBER`/`COLLABORATOR`, login ≠ owner (case-insensitive), not a bot (`[bot]` suffix or `user.type === 'Bot'`). Asks `isWriter` once per distinct lowercase login per call, all distinct logins in parallel; a `false` gives a copy with `author_association: READ_ONLY`. Never mutates; same reference back when nothing changed; an `isWriter` rejection propagates.
- Produces (relay client `github({...})`): method `writersOnly(data) => Promise<data>` (the function above bound to this client's owner and memo). `guard(data)` becomes: `seen = await writersOnly(data)`, then the existing `trustBodies` public-only step on `seen`.
- Memo inside `github()`: `const writers = new Map()` login → Promise<boolean>. `isWriter(login)`: `repoInfo()` (one `GET /repos/{repo}` per client, shared with `publicRepo`; a throw or `null` → organisation); `owner.type === 'User'` → true; else `rawRequest('GET', '/repos/{repo}/collaborators/<encoded login>/permission')` → `canWrite(answer)` (404 → `null` → false). On `isGitHubDown(e) || isRateLimited(e)`: delete the entry and rethrow; any other error → false. Permission and repo reads use `rawRequest` (never `request`, no recursion).

- [ ] **Step 1: Write the failing tests** in `test/org-writers.test.mjs`, with a URL-routed fake `fetchImpl` (same answer shape as `test/github.test.mjs`: `{ ok, status, json, text, headers: new Map() }`), repo `acme/app` with `owner: { login: 'acme', type: 'Organization' }`, `private: false`, and permission answers: `reader` `{permission:'read',role_name:'read'}`, `triager` `{permission:'read',role_name:'triage'}`, `writer` `{permission:'write',role_name:'write'}`, `keeper` `{permission:'write',role_name:'maintain'}`, `boss` `{permission:'admin',role_name:'admin'}`, `custom` `{permission:'write',role_name:'release-manager'}`; comments on issue 5 by each, all `MEMBER`/`COLLABORATOR`, body `ok <!-- factory-blocked -->`.
  - `canWrite keeps write, maintain, admin and a custom role on write; refuses read, triage, none and nothing`
  - `a read-only member of the organisation is no longer trusted` — `await gh.listComments(5)`: `reader` and `triager` items have `author_association === 'READ_ONLY'`, `untrusted === true`, no `factory-` note left, `trustedAuthor(c, 'acme') === false`; `writer`, `keeper`, `boss`, `custom` keep their association and body, `trustedAuthor === true`. (Fails today: every `MEMBER` is trusted.) Same result on a private organisation project (`private: true`).
  - `a read-only member's issue is not a project card and loses its notes` — `listOpenIssues()` with an issue by `reader` (`MEMBER`): `trustedCard(i, 'acme') === false`, body without notes.
  - `the owner, the factory bots and OWNER are trusted without asking GitHub` — comments by `acme`, `github-actions[bot]`, `claude[bot]`, someone with `OWNER`: no request path containing `/collaborators/`.
  - `a personal project asks nothing` — `owner.type: 'User'`, a `COLLABORATOR` comment: trusted, no `/collaborators/` and the repository read happens at most once.
  - `one question per person per pass, asked again by the next pass` — two `listComments(5)` on one client: one permission request for `reader`; a new client whose route now answers `write` for `reader`: trusted.
  - `GitHub down on the question stops the step and trusts nobody` — permission route always 503: `await assert.rejects(gh.listComments(5), isGitHubDown)`; a second call sends the permission request again.
  - `a refused or missing answer means untrusted, without stopping` — 403 for `reader`, 404 for `writer`: both `READ_ONLY`, no throw. Repository read 404: permission still asked (counted as an organisation).
  - `a read-only member's own issue event is an outsider's` — payload `issues`/`reopened`, `repository.owner.login: 'acme'`, sender and author `reader`, `MEMBER`: `strangerMessage(eventFromPayload('issues', await gh.writersOnly(payload))) === true`; with `writer`: `false`. And `scripts/relay.mjs` source matches `/eventFromPayload\(process\.env\.GITHUB_EVENT_NAME, await gh\.writersOnly\(payload\)\)/`.

- [ ] **Step 2: Run** `node --test test/org-writers.test.mjs` — Expected: FAIL (`canWrite`/`writersOnly` not exported, read-only members trusted).
- [ ] **Step 3: Implement** the interfaces above in `trust.mjs`, `github.mjs`, `relay.mjs`.
- [ ] **Step 4: Run** `node --test test/org-writers.test.mjs` then `npm test` — Expected: PASS (relay-chaos untouched: its simulated client never carries `MEMBER`/`COLLABORATOR` and does not go through `guard`).
- [ ] **Step 5: Commit** `git add scripts/lib/trust.mjs scripts/lib/github.mjs scripts/relay.mjs test/org-writers.test.mjs && git commit -m "feat(trust): an organisation member counts only with write permission (#738)"`

### Task 2: Panel — séquentielle (après la tâche 1)

**Files:**
- Modify: `panel/lib.mjs` (pure memo, testable in Node)
- Modify: `panel/github.mjs` (`guardRead` async, `askWriter`, memo instance, `onReset`, `api`, `cachedGet`)
- Modify: `panel/screen-chat.mjs` (`chatGet`)
- Modify: `panel/projects.mjs` (`slimRepo` keeps `owner: { login, type }`)
- Test: `test/panel-writers.test.mjs` (new)

**Interfaces:**
- Consumes: `writersOnly`, `canWrite` from `./trust.mjs` (Task 1).
- Produces:
  - `panel/lib.mjs`: `export const WRITERS_TTL_MS = 5 * 60_000`; `export function writerMemo({ ask, now = Date.now, ttlMs = WRITERS_TTL_MS })` → `{ isWriter(repo, login, personal): Promise<boolean>, clear(): void }`. `personal === true` → true, no ask. Key `` `${repo} ${login.toLowerCase()}` ``; entry `{ at, ok: Promise<boolean> }` set synchronously before any await; older than `ttlMs` → asked again; `ask` rejecting → resolves false and the entry is deleted.
  - `panel/github.mjs`: `async function askWriter(repo, login)` — captures `app.token` first, `fetch(API + `/repos/${repo}/collaborators/${encodeURIComponent(login)}/permission`, { cache: 'no-store', headers })`; 404 → false; other non-ok → throw; else `canWrite(await res.json())`. `const writers = writerMemo({ ask: askWriter })`; `writers.clear()` added to the file's existing `onReset` block. `export async function guardRead(path, data)`: for a `/repos/<o>/<n>` path, `personal = app.projects.find((p) => p.repo.full_name === full)?.repo.owner?.type === 'User'` read before any await, then `trustRead(path, await writersOnly(data, o, (l) => writers.isWriter(full, l, personal)), isPrivate)`; other paths unchanged.
  - `api()` returns `await guardRead(...)`. `cachedGet` and `chatGet` keep `{ etag, raw, data }`: a 200 stores the raw answer and its guarded `data`; a 304 returns `hit.data = await guardRead(path, hit.raw)` (so `knownIssues`/`knownWaits` in `screen-board.mjs` keep reading `hit.data`).

- [ ] **Step 1: Write the failing tests** in `test/panel-writers.test.mjs`:
  - `writerMemo asks once per person and project within five minutes, again after` — fake `ask` counting calls, fake `now`.
  - `writerMemo never asks for a personal project` — `isWriter('o/r', 'bob', true) === true`, zero asks.
  - `writerMemo never trusts on a failure and does not keep it` — `ask` rejects once then resolves true: first false, second true.
  - `writerMemo.clear forgets every answer`.
  - `a read-only member's message is shown as an external person's and his bug is not counted` — items with `author_association: 'READ_ONLY'`: `fromStranger(item) === true` (`panel/chat.mjs`), `bugsOpened([...])` (`panel/quality.mjs`) leaves it out, `fromOwnerOrFactory` false, `ideaItems` leaves it out.
  - Source checks (via `test/panel-source.mjs`): `guardRead` awaits `writersOnly(`; `api`, `cachedGet`, `chatGet` each `await guardRead(path, `; the 304 branches of `cachedGet` and `chatGet` call `guardRead(path, hit.raw)`; the `onReset` block of `github.mjs` contains `writers.clear()`; `askWriter` builds its address from `API +`; `slimRepo({ owner: { login: 'acme', type: 'Organization', avatar_url: 'x' } }).owner` deep-equals `{ login: 'acme', type: 'Organization' }`.
- [ ] **Step 2: Run** `node --test test/panel-writers.test.mjs` — Expected: FAIL (`writerMemo` missing).
- [ ] **Step 3: Implement** the interfaces above.
- [ ] **Step 4: Run** `node --test test/panel-writers.test.mjs` then `npm test` (`panel-session`, `panel-after-await`, `panel-lib`, `outsider-notes`, `panel-projects` must stay green) — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(panel): read-only organisation members shown as outsiders (#738)"` with the five files.

### Task 3: Agent helper, `thread.mjs` and the `writers.mjs` list filter — parallélisable

**Files:**
- Modify: `agent/scripts/specs.mjs` (inline copy of the rule, beside `trusted`)
- Modify: `agent/scripts/thread.mjs` (`readThread`, header comment)
- Create: `agent/scripts/writers.mjs` (CLI)
- Test: `test/writers.test.mjs` (new), `test/thread.test.mjs` (new cases)

**Interfaces:**
- Produces in `agent/scripts/specs.mjs` (sync; inlined because the scripts are copied alone into each project):
  - `export const READ_ONLY = 'READ_ONLY'`; `export const canWrite = (answer) => …` (same rule as `scripts/lib/trust.mjs`).
  - `export function writerCheck(getJson: (path) => any, repo: string, { project } = {}): (login: string) => boolean` — lazy: nothing is read until the first call; `project` (already-read `repos/<repo>` answer) or `getJson(`repos/${repo}`)` once (a throw → organisation); `owner.type === 'User'` → true; else `canWrite(getJson(`repos/${repo}/collaborators/${encodeURIComponent(login)}/permission`))`, any throw → false; memoised per login for this check (one process = one pass).
  - `export function writersOnly(items, owner, isWriter)` — an item or an array (flat); same candidate rule as Task 1; a non-writer becomes a copy with `author_association: READ_ONLY`; same reference when unchanged.
- `thread.mjs readThread`: after the reads, `const check = writerCheck(gh, repo, { project })` and `issue`, `comments`, `reviews`, `reviewComments` go through `writersOnly(…, owner, check)` before `raw` is returned. `filterThread` unchanged (a `READ_ONLY` author is an `'outsider'`).
- `agent/scripts/writers.mjs`: `export function main(args, { stdin, gh = defaultGh, remote = defaultRemote })` → `{ code, out, err }`. Usage: `… --jq '… "\(.user.login) …"' | node .factory/scripts/writers.mjs [--repo owner/name]`. Each non-empty stdin line is `<login> <rest>`; prints `<rest>` when the login is the owner, `github-actions[bot]`, `claude[bot]`, or `writerCheck(gh, repo)(login)`; drops it otherwise. Repo from `--repo` or the origin remote (`repoFromRemote`); bad arguments or no repo → code 1 with a French usage message. Reads no thread (no gate witness needed).

- [ ] **Step 1: Write the failing tests.** `test/writers.test.mjs` (fake `gh(path)` returning JSON per path, recording calls; org repo `acme/app` and the permission answers of Task 1):
  - `the agent's rule says the same as the relay's` — for each answer of the Task 1 table, `canWrite` of `specs.mjs` equals `canWrite` of `scripts/lib/trust.mjs`.
  - `writerCheck asks once per person, nothing on a personal project, and never trusts a failure` — read/triage false, write/maintain/admin true, a throwing `gh` false, a throwing repository read still asks, `owner.type: 'User'` → true with only the repository read.
  - `writersOnly turns a read-only member into an outsider for trusted()` — `trusted(writersOnly(c, 'acme', check), 'acme') === false` for `reader`; owner, bots, `OWNER`, `NONE` items come back as the same reference.
  - `writers.mjs keeps only the lines of people who can write` — stdin `acme #1 A\nreader #2 B\nboss #3 C\ngithub-actions[bot] #4 D\n`, `--repo acme/app`: `out === '#1 A\n#3 C\n#4 D'` (trailing newline allowed), code 0; no `--repo` and a failing remote: code 1.
  - `test/thread.test.mjs`: `a read-only member's message and description are left aside on an organisation project` — `main(['7', '--repo', 'acme/app'], { gh })`, project `private: false`, issue by `reader` (`MEMBER`) and a comment by `reader` with a secret: output contains `LEFT_ASIDE` and `OUTSIDER_TITLE`, not the secret; the same thread by `boss`: shown. `a personal project asks no permission` — `owner.type: 'User'`, `COLLABORATOR` comment shown, no `/collaborators/` call.
- [ ] **Step 2: Run** `node --test test/writers.test.mjs test/thread.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** the interfaces above.
- [ ] **Step 4: Run** the same command, then `npm test` (`lock-multi`, `gate`, `sync` tests stay green: `writers.mjs` is copied by `scripts/sync.mjs` like every `agent/scripts/*.mjs`) — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(agent): thread.mjs and writers.mjs follow the real write permission (#738)"`.

### Task 4: Agent marker scripts — séquentielle (après la tâche 3)

**Files:**
- Modify: `agent/scripts/alive.mjs` (`beat`), `agent/scripts/plan-limit.mjs` (`noteCard`, now exported), `agent/scripts/release.mjs` (`handedBack`), `agent/scripts/specs.mjs` (`saveSpec`, `argsJson`), `agent/scripts/journal-check.mjs` (exported `trustedComments`, used by its `comments:` callback)
- Test: `test/writers-markers.test.mjs` (new)

**Interfaces:**
- Consumes: `writerCheck`, `writersOnly` from `./specs.mjs` (Task 3).
- Produces: `export const argsJson = (gh) => (path) => JSON.parse(gh(['api', path]) || 'null')` in `specs.mjs` (adapter for the `gh(args)` style of `alive`, `plan-limit`, `release`). Each comment list is read as `writersOnly(list, owner, writerCheck(getJson, repo))` before `trusted(…)` is used: `beat` and `noteCard` per call; `handedBack` one check for the whole call; `saveSpec({ dir, repo, n, gh = defaultGh, check = writerCheck(defaultGh, repo) })`; `export function trustedComments(repo, n, gh = defaultGh)` in `journal-check.mjs` returning the issue's comments through `writersOnly`, and the CLI passes `comments: (r, n) => trustedComments(r, n)`.

- [ ] **Step 1: Write the failing tests** in `test/writers-markers.test.mjs` (org repo `acme/app`; `reader` read-only `MEMBER`, `boss` admin `MEMBER` = the human owner the agent writes as):
  - `a read-only member's « Dernier lancement » comment is never updated` — `beat` and `noteCard`: no `PATCH` on `reader`'s comment id (`noteCard` posts its own instead); with `boss`'s comment: patched.
  - `a read-only member's marker never ends the run` — `handedBack` with a `reader` upstream-marker comment after the lock: false; by `boss`: true (build the events/comments fixtures as in `test/release.test.mjs`).
  - `a read-only member's spec is never saved` — `saveSpec` with a fake async `gh` and `check` from `writerCheck(fakeGh, 'acme/app')`: spec by `reader` → rejects `/aucune spec validée/`; by `boss` → file written.
  - `the upstream proof reads comments through the permission check` — `trustedComments('acme/app', 5, fakeGh)` gives `reader` the `READ_ONLY` association and keeps `boss`.
- [ ] **Step 2: Run** `node --test test/writers-markers.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** as above (keep each `// one page:` comment on its line).
- [ ] **Step 4: Run** `node --test test/writers-markers.test.mjs` then `npm test` (`alive`, `release`, `specs`, `upstream`, `plan-limit*`, `journal-check` stay green) — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(agent): factory markers of read-only members are ignored (#738)"`.

### Task 5: Agent instructions and CLAUDE.md rule — séquentielle (après les tâches 1 et 3)

**Files:**
- Modify: `agent/AGENT.md` (step 3 notes paragraph ~l. 50-53; the two lists ~l. 303-307), `agent/stages/audit.md` (l. 102, 169, 227), `agent/stages/docs.md` (l. 39), `agent/stages/question.md` (l. 51)
- Modify: `test/agent-trusted-lists.test.mjs`
- Modify: `CLAUDE.md` (« Pièges connus »)

**Interfaces:**
- Consumes: the `writers.mjs` CLI of Task 3; test names of Tasks 1–3.
- Each of the 7 issue listings keeps its `select(TRUSTED)` filter, starts its jq output with `\(.user.login) ` and ends with ` | node .factory/scripts/writers.mjs` (audit.md l. 169, on the factory's repository: ` | node .factory/scripts/writers.mjs --repo <factory>`). Example: `gh api --paginate "R/issues?state=open&per_page=100" --jq '.[] | select(<TRUSTED>) | "\(.user.login) #\(.number) \(.title)"' | node .factory/scripts/writers.mjs`. PR listings filtered by `SAME_REPO` are unchanged.
- AGENT.md step 3 keeps the word `author_association` (asserted by `test/outsider-notes.test.mjs`) and says: on an organisation project a `MEMBER`/`COLLABORATOR` who can only read is an outsider; `thread.mjs` already marks his description and leaves his messages aside. The sentence after the two lists adds that `writers.mjs` takes out the lines of people who can only read.

- [ ] **Step 1: Write the failing test** — in `test/agent-trusted-lists.test.mjs`, export `WRITERS_PIPE = /\|\s*node \.factory\/scripts\/writers\.mjs\b/`; `untrustedListing` also returns true for an issue listing (or a PR listing without `SAME_REPO`) whose `cmd.text` lacks `WRITERS_PIPE` or whose `cmd.jq` lacks `"\\(.user.login) `. Update the first test's examples: the old `select(TRUSTED) | "#\(.number) \(.title)"` form without the pipe is now spotted; the new form is accepted.
- [ ] **Step 2: Run** `node --test test/agent-trusted-lists.test.mjs` — Expected: FAIL on the 7 commands of the instructions.
- [ ] **Step 3: Edit** the 7 commands and the two AGENT.md sentences; in CLAUDE.md, update the rule « Une liste d'issues ou de PR que lit l'agent… » to end its parenthesis with « …, puis la liste passe dans `| node .factory/scripts/writers.mjs` » and add after it:

  > - **Sur un projet d'une organisation, un membre ou un collaborateur (`MEMBER`, `COLLABORATOR`) n'est de confiance que si GitHub répond qu'il peut écrire dans le projet (write, maintain ou admin ; read et triage ne suffisent pas) : toute réponse de GitHub qui porte un auteur passe par `writersOnly` avant qu'on regarde sa confiance (client de scripts/lib/github.mjs et événement reçu par relay.mjs, `guardRead` du panneau, `writersOnly` de agent/scripts/specs.mjs et writers.mjs pour l'agent). La réponse n'est gardée que le temps d'un passage (cinq minutes dans le panneau), un projet personnel ne demande rien, et un échec ne fait jamais confiance : le moteur s'arrête et rejoue l'étape si GitHub est en panne, sinon la personne est traitée comme un inconnu.** Tenue par : les tests test/org-writers.test.mjs (« a read-only member of the organisation is no longer trusted »), test/writers.test.mjs et test/panel-writers.test.mjs. Cas : #738.
- [ ] **Step 4: Run** `node --test test/agent-trusted-lists.test.mjs test/outsider-notes.test.mjs test/error-hunt.test.mjs test/security-pass.test.mjs` then `npm test` — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "docs(agent): lists filtered by real write permission, new rule (#738)"`.

## Order

- Wave 1 (parallel): Task 1, Task 3.
- Wave 2 (parallel): Task 2 (after 1), Task 4 (after 3), Task 5 (after 1 and 3). No two tasks of a wave share a file or a test.
- No panel screen changes visually: a read-only member's messages use the existing « personne extérieure » look.
