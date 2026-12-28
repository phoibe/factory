# Issue #964: notifications by GitHub mentions, ntfy removed

> **For agentic workers:** use superpowers:executing-plans. Checkbox steps, TDD. No code here on purpose: names, decisions, tests, traps.

**Goal:** when the factory needs the owner, its robot (`github-actions[bot]`) mentions them on the card that waits, or on a card it opens and closes by itself for what concerns no card; ntfy disappears.

**Architecture:** `scripts/lib/notify.mjs` loses `sendAlert` and gets two small helpers: `tellOnCard` (one hidden-keyed robot comment per wait) and `openCard` / `closeCards` (a label-less robot issue recognised by a marker, shared with `wake-watch.mjs`). The comment or the card on GitHub is the record of « told »; the factory states (`notified`, `stuck`, `sync`, `status.json`) are only a cache written **after** it.

**Tech stack:** Node 22, no dependency, `npm test`. **Spec:** issue #964 (spec v1, built without validation) + ADR 0081 on `origin/claude/docs-964` (merge that branch first: GLOSSARY « Notification »).

## Global constraints
- Robot texts are written with the workflow token (`GITHUB_TOKEN`: its events start no workflow), never the owner's account. Mention = `@${owner}` with the relay's `ownerLogin` (`GITHUB_REPOSITORY_OWNER`), as wake-watch does.
- A marker counts only on a comment/issue whose `user.login` is `github-actions[bot]` (detail cards written with the owner's key: only `repo.owner.login`). Never `includes(marker)` alone.
- Text a project controls (name, label, variable, title) goes through `plainField`; reasons are the fixed `STUCK_REASONS` strings.
- Factory cards (public repo): counts and what to do, never a project's name or one of its words. Logs: `repoKey` only. Test titles/fixtures name no followed project (use test/followed-names.mjs to check a text).
- One notification per wait, no reminder; a failed or unknown send is retried at the next pass and never doubles.
- Problem cards: no label, no `AGENT_MARKER`, so they take no place, are never picked, never stuck, never on the board.
- Lists on all pages; an error is never an answer (`isRateLimited` / `isGitHubDown` / `isLostTurn` rethrown before a `catch` returns a value).
- Engine ceiling is at 32096 with **0 margin**: run `node scripts/engine-size.mjs --base origin/main` after each task. Removals to bank first (Task 1). If the total still ends above: `--write` + `<!-- factory-engine-grows -->` (the PR then waits for the owner's « ok »), said in the PR.
- No panel code change expected (the panel already hides `AGENT_MARKER` + `NOTIFIED_MARKER` comments and bot comments): if a panel file is touched, `npm run test:a11y` and `npm run test:e2e` too.

## Decisions (the seven points)
1. **Questions (`factory:grilling`).** Added last to `WAITS` (« Questions de l'agent : répondez par numéro, ou « oui à tout ». »). The card waits only if, among its trusted comments, the latest agent message carrying the round marker (`/<!-- factory-(round -->|upstream stage=)/`, exported once as `ROUND_RE` from scripts/lib/labels.mjs and reused by state.mjs:112) has no later message of a trusted human without `AGENT_MARKER`. No round comment yet (not started, agent running, queued) or owner answered: no notification. `L.running` and `L.relaunch` rules of `waitingCards` unchanged. Key = `factory:grilling@c<id of that round comment>`: one per round, no re-labelling needed. The four older labels keep `label@<id of the latest « labeled » event>`. Cost: one comments read per grilling card at rest per pass (same as blocked cards today, via `cardComments`).
2. **The robot's message.** Body = `NOTIFIED_MARKER` + `<!-- factory-notified-key <key> -->` + `say('@owner …')` (so `AGENT_MARKER` and the « Message automatique » footer: the exact form the panel and `agentReply` of agent/scripts/release.mjs already set aside). Posted with `gh.comment` on the item that carries the waiting label (the PR for captures/recette, the issue otherwise); stuck: `card.issue?.number || card.pr.number`. Texts lose the project name (« Recette prête : testez, puis répondez « ok » ou ce qui ne va pas. »). Sites to fix so it is never a move, an agent message or an answer: stuck.mjs `lastMove` and `ownerSpokeLast` (already exclude it), the quiet-card `trusted` count in `watchStuck` (add the exclusion), state.mjs `handedOver` line 110 and any sibling `AGENT_MARKER` filter there (`lastReply`, `issueHandedOver`). waits.mjs is safe because the body has `AGENT_MARKER`.
3. **Unknown outcome / stopped run.** Order flipped everywhere: look on the card for a robot comment with this key → if absent post it → then write the key in the state. State says told: no read, no send. State lacks it but the comment is there (stopped run, timeout that did post): only the state is written. Post failed: state untouched, retried next pass. The early `setState` + `assertTurn` before the send go away (a comment is a GitHub write).
4. **Problem cards.** `openCard` = find an **open** robot issue with the marker, else create it (title, marker, `@owner` lines, footer; labels `[]`); `closeCards` = close the open ones with a one-line message. « Told » lives in the existing state so a card the owner closed by hand is not reopened while the same problem lasts; a card open on GitHub but missing from the state is adopted, never doubled. wake-watch keeps its own per-stop key and `state=all&since` search, reusing only the predicate, the body builder and the close.
   - **Sync a day late** (project's own relay, `decide` job already has `issues: write`): open while `state.fingerprint === mine && now - state.since >= SYNC_ALERT_MS`; `state.alerted` written after the card. Back in step: close the cards **then** clear the state (a failed close keeps the state for the next pass).
   - **Runners** (factory): kinds `key` (not ok after having been ok), `expiry` (key ok and expiring within `EXPIRY_WARN_MS`; told = the expiry date), `disk` (`low || full`; told = `low|full`; low→full is one robot comment mentioning the owner on the open card), `offline` (some project `offline` or `outage`), `public` (`publicRemoved` or `exposed`; `announce` stays the retry flag), `secure` (some `toSecure`). Each computed from `next`; `status.told[kind]` replaces `expiryAlerted` and `secureNotified`. « De nouveau en ligne » and « la place est revenue » become the closing line.
   - **Settings copy**: `check` opens one card while its report is non-empty (none open → create; a clean check closes it). `rebuild` closes older result cards, then opens one that stays open only if something is left by hand or unreached (else created and closed at once).
   - Permissions: `issues: write` on job `check` of runners.yml (job-level, with `contents: write`) and on `settings-check` of update-skills.yml; rebuild.yml has it.
5. **No names in the factory.** Factory card = counts + what to do. Detail = a card in each **private** concerned project, written with the owner's key (`github({ token: key, repo })`, same helpers, author `repo.owner.login`), recorded as `projects[k].cards` in status.json for its closing. Key refused there (403/404/410): the factory card says for how many projects the detail could not be written (« permission Issues »). A project public at this check gets no detail card: the factory card gives their count and points to « Machine des tâches » in the panel (settings copy: to its `factory-settings` branch). Lines about the factory itself in its own card keep only what is before « : » (no variable or secret name).
6. **Old callers.** Every caller seen (the factory's own factory.yml, the template fixtures of test/panel-trigger.test.mjs and e2e/project-trigger.e2e.mjs) uses `secrets: inherit`, which never fails on an undeclared secret: remove `NTFY_TOPIC` from `workflow_call.secrets` and from the six `env:` blocks. Before removing, confirm no fixture or `knownTrigger` of panel/trigger.mjs passes it by name; if one does, keep the two declaration lines with a comment « unused, kept so a caller that names it still starts ».
7. **Security.** `plainField` on every project-controlled word in detail cards; bot-only markers (tests with the marker on an outsider's and on the owner's comment); workflow pins and `persist-credentials` untouched.

## Review focus
1. Two question rounds under one `factory:grilling` label → two notifications, each once; owner answered and agent not yet relaunched → none.
2. `gh.comment` throws after having posted (unknown outcome) → next pass posts nothing, state gets the key.
3. A stuck notification posted while a dead agent holds its lock is not read as the agent's reply by `handedOver`, nor as a move by `lastMove`.
4. Owner closes a problem card by hand while the problem lasts → not reopened; resolved then back → a new card.
5. A project gone public between two checks → no detail card there; no name in the factory card.

---

### Task 1: remove ntfy (banks the lines)
**Files:** scripts/lib/notify.mjs (drop `NTFY_URL`, `sendAlert`), scripts/factory.sh (drop `alerts()`, its call, renumber the steps), .github/workflows/{relay,runners,rebuild,update-skills}.yml, scripts/settings-copy.mjs (`HINTS.NTFY_TOPIC`), STACK.md:19,44, README.md, docs/serveur-de-dev.md (« notification » wording), GLOSSARY.md:28 after the docs merge, comments in scripts/lib/stuck.mjs, scripts/lib/job-output.mjs.
- [ ] Failing tests: test/notify.test.mjs « no tracked file of scripts/, agent/, panel/, .github/ mentions ntfy » (case-insensitive, `git ls-files`); test/factory-sh.test.mjs « adding a project asks nothing about alerts and sets no secret » (replaces the two ntfy tests).
- [ ] Callers still compile with a temporary `tell` stub only if needed; run both files → PASS; size check; commit.

### Task 2: `tellOnCard`, waiting cards and questions
**Produces** (scripts/lib/notify.mjs): `BOT`, `NOTIFIED_MARKER` (kept), `noteKey(key) -> string`, `told(comments, key) -> boolean` (bot author only), `roundOf(comments, owner) -> id|null`, `tellOnCard({ gh, n, owner, key, text, comments }) -> Promise<true>` (throws when the post fails), `alertText(label)`, `waitingCards` (+ grilling). `FOOTER` moves to scripts/lib/labels.mjs (re-exported by relay/shared.mjs).
**Modify:** scripts/relay/watch.mjs `notifyWaiting` (no topic gate; `ownerLogin` passed from relay.mjs:141,179 and events.mjs:342), scripts/relay/state.mjs (`ROUND_RE`, exclusion), scripts/relay/pause.mjs comment.
- [ ] Failing tests (test/notify.test.mjs, rewritten around a fake `gh` with comments): one comment per wait over several passes, with `@owner`, both markers and the key; review focus 1 and 2; post fails once → one comment after the next pass; state write fails → still one comment; marker+key on an outsider's or the owner's comment does not count; not started / running / relaunch-pending / waits for another request's merge / auto-go spec → nothing; plan-limit pause → first card only (test/relay-plan-limit.test.mjs).
- [ ] test/panel-chat.test.mjs, test/panel-live.test.mjs: the new body is no message, no round, no hand-back; agent side: `agentReply` false for it (test of release.mjs).
- [ ] Implement; `npm test -- test/notify.test.mjs test/relay-plan-limit.test.mjs test/panel-live.test.mjs test/panel-chat.test.mjs` → PASS; commit.

### Task 3: stuck cards
**Modify:** scripts/relay/stuck.mjs `alert(card, entry, comments)` → `tellOnCard` with key `stuck@${entry.since}` and `stuckAlertText(minutes, reason)` (scripts/lib/stuck.mjs, no project); `told: true` only after it; quiet `trusted` count excludes `NOTIFIED_MARKER`.
- [ ] Failing tests (test/relay-stuck.test.mjs, test/stuck-step-trust.test.mjs, test/relay-stuck-part.test.mjs, test/stuck.test.mjs): one robot comment when red, none at later passes nor after « réessaie »; review focus 3; a waiting notification on a quiet card does not restart its clock.
- [ ] test/sim/world.mjs: drop the `ntfy` option and the ntfy fetch; `w.alerts` = comments carrying `NOTIFIED_MARKER`. Notifications are now always on: fix count/read assertions in the sim tests by filtering those comments in the world's views, never with an engine switch. test/rehearsal.test.mjs, test/relay-chaos.test.mjs (each call failing once → exactly one notification), test/relay-relaunch.test.mjs, test/relay.test.mjs, test/scope-754-outside.test.mjs.
- [ ] `npm test` → PASS; commit.

### Task 4: `openCard` / `closeCards`, wake-watch, sync
**Produces** (scripts/lib/notify.mjs): `robotCard(marker, author = BOT) -> (issue) => boolean`, `cardBody(owner, mark, lines) -> string`, `openCard({ gh, owner, marker, title, lines, author }) -> Promise<number>` (existing open card's number or the new one), `closeCards({ gh, marker, text, author, log }) -> Promise<number>`. Markers: `<!-- factory-problem <kind> -->`.
**Modify:** scripts/lib/wake-watch.mjs (reuse, same marker and behaviour: its 14 tests unchanged), scripts/relay/watch.mjs `syncIfBehind`, scripts/lib/outage.mjs `syncStep` (returns `late` from the current state; `alerted` set by the caller after the card).
- [ ] Failing tests (test/outage.test.mjs for `syncStep`, test/relay.test.mjs for `syncIfBehind`): card opened once after a day, adopted when already open, closed when in step, close failing once keeps the state; owner closed it → no new card for the same version. One relay test: an open problem card changes neither `inFlight`, nor the queue pick, nor the stuck state.
- [ ] Implement; `npm test -- test/wake-watch.test.mjs` + touched files → PASS; commit.

### Task 5: runners and settings copy
**Produces** (scripts/lib/runners.mjs, replaces `alertsFor`, `diskAlerts`, `secureAlert`, `publicAlert`): `problems(prev, next, now, publicRemoved) -> { [kind]: { title, lines, level?, projects?: string[] } }`. scripts/runners.mjs: `checkRunners({ …, cards, owner })` with `cards = { own: gh, forProject: (fullName) => gh }` injected (CLI builds them), one loop over the kinds (decision 4/5), `topic`/`fetchImpl` removed. scripts/settings-copy.mjs: `checkCopies` / `rebuildAll` take `{ cards, owner }`; targets carry `private`.
- [ ] Failing tests (test/runners-check.test.mjs, test/runners.test.mjs for `problems`, test/server-cleanup-scope.test.mjs if it names a removed helper, test/settings-copy.test.mjs, test/panel-machine.test.mjs untouched): each kind opened once over several checks and closed when resolved; review focus 4 and 5; factory card text checked against the followed names and the fixture project names; key refused on one project → count in the card, the others written; card creation failing once → told at the next check, never twice; rebuild with nothing by hand → card created closed.
- [ ] Workflows: permissions of decision 4; `npm test -- test/job-families.test.mjs test/workflow-pins.test.mjs test/workflow-test-scope.test.mjs` → PASS; commit.

### Task 6: docs, size, PR
- [ ] STACK.md, README.md, docs/serveur-de-dev.md (the key needs « Issues » to write the detail), CHANGELOG entry per `.factory/AGENT.md`.
- [ ] `set -o pipefail; npm test`, `npm run test:a11y`, `npm run test:e2e` on the final tree.
- [ ] PR body: the `engine-size --base origin/main` section with the duration line; each « Ce qui change » point of the spec ticked or said missing; the owner is told which leftovers to delete: the `NTFY_TOPIC` secret of the factory and of each project added with the install script, and the `ntfy` file of the tools' config folder on the computer; phone notifications need the GitHub app.

## Risks
- Ceiling: 0 margin; Tasks 4–5 add a mechanism, so the PR likely needs the owner's « ok ».
- Sim tests: notifications always on may move many comment/read counts.
- `@owner` on a project owned by an organisation notifies nobody (same limit as wake-watch): say it in the PR.
- A detail card written with the owner's key starts one ignored relay run in that project at its opening and one at its closing (`issues` events of a PAT).
- A project that goes offline while the `offline` card is already open gets no new mention (one notification per problem).
- Other projects' own factory.yml could not be read from here: decision 6 rests on the template form.
