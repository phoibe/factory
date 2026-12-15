# Issue #817: label gestures only count from trusted people

> **For agentic workers:** use superpowers:executing-plans. Steps use `- [ ]`. Tests: `npm test` (or `node --test test/<file>`), never a bare `node --test`.

**Goal:** on an organisation's project, a person who can only triage cannot move, start, close or pick a card with labels.
**Architecture:** the sender of an `issues` / `pull_request` labeled/unlabeled webhook is trusted (owner, factory bot, or GitHub says write/maintain/admin) or the event takes no relay pass. A label that unlocks a later step (auto-go, close, kept, queued) counts only if its last `labeled` event was made by a trusted actor.
**Spec:** issue #817. **Test file (already started, untracked):** `test/label-gesture-trust.test.mjs`. The plan follows its imports.

## Global constraints
- Untrusted gesture: ignored with no comment, no lock, no label removed, no GitHub write at all.
- If GitHub does not answer, nothing moves. The error is thrown, never caught as "untrusted". `decide` is already replayed (`retriedLater`, relay.mjs:77; `rateLimitHandled` includes `decide`).
- Owner, `claude[bot]` and `github-actions[bot]` gestures behave exactly as today.
- No CHANGELOG in this repo (neither `CHANGELOG.md` nor `docs/CHANGELOG.md`), so no entry. The PR carries the `node scripts/engine-size.mjs --base origin/main` section.

## Review focus
1. **`factory:queued` added by a triager (gap in the chosen design).** The workflow filter (factory.yml:35) sends no webhook for it, but `dequeue` (launches.mjs:528-543) starts every queued card at the next tick or event: a build with no « go ». This needs Task 3.
2. Replays have no sender: tick/stuck/watch replays (`kind:'replay'`, events.mjs:50) and `checksFor` (events.mjs:46, `pull_request labeled`) must keep `senderTrusted` undefined. `withSenderTrust` asks only when `ev.sender` is a non-empty string.
3. The close/auto-go filter must run after the live-label refresh (events.mjs:385-391, `ev = {...ev, labels: names(live?.labels)}`), otherwise it is overwritten. The later `reopen`/`replay` re-decides (events.mjs:441-458) decide a comment event, never reach the unlabeled branch, and need nothing.
4. Existing relay tests whose fake `listEvents` returns `[]` or is missing, while a card carries close/auto-go on an end of run, will now see those labels dropped. Give those fakes a `labeled` event by the owner. Grep for `L.close|L.autoGo` in relay-level tests such as relay.test, relay-watch, relay-plan-limit, error-hunt and notify.
5. `listEvents` answers are not downgraded by `writersOnly`, because events carry `actor` and no `author_association`. Trust must come from `trustedActor`, never from `trustedAuthor(event)`.

---

### Task 1: pure helpers + client `isWriter`
**Files:** `scripts/lib/trust.mjs` (next to `BOTS`, line 7), `scripts/lib/github.mjs:139-144,260-263`, test `test/label-gesture-trust.test.mjs`.
**Produces:**
- `export async function trustedActor(login, owner, isWriter): Promise<boolean>`: an empty login gives false. The owner (case-insensitive) or `BOTS` gives true without asking. Anyone else gets `await isWriter(login) === true`, and rejections propagate.
- `export async function labelSetByTrusted(events, label, isTrusted): Promise<boolean>`: takes the last `e.event === 'labeled' && e.label?.name === label`. If there is none, the result is false. Otherwise it is `isTrusted(e.actor?.login)`.
- The client returns `isWriter` (it is already cached per pass, throws on down/rate limit, and gives true on a personal project).
- [ ] Run the three « Who is trusted » / « a label counts » / « GitHub down » tests and confirm they FAIL (missing exports).
- [ ] Implement, then run `node --test test/label-gesture-trust.test.mjs` and check that those three pass.

### Task 2: the gesture's sender (webhook)
**Files:** `scripts/relay/events.mjs:26-101` (eventFromPayload), `:106-107` (strangerMessage), `scripts/relay.mjs:105-114`, `scripts/lib/decide.mjs:140` (top of `decide`).
**Produces:**
- For `issues` and `pull_request`, eventFromPayload adds `sender: p.sender?.login`. When the sender is the owner, `claude[bot]` or `github-actions[bot]`, it also adds `senderTrusted: true`.
- `export async function withSenderTrust(ev, isTrusted)`: when `ev.event` is issues/pull_request, `ev.action` is labeled/unlabeled, `ev.senderTrusted === undefined` and `ev.sender` is a non-empty string, it returns `{...ev, senderTrusted: await isTrusted(ev.sender)}`. Otherwise it returns `ev` unchanged.
- strangerMessage also returns true for a labeled/unlabeled gesture with `senderTrusted === false`.
- relay.mjs builds `const ev = await withSenderTrust(eventFromPayload(...), (l) => trustedActor(l, ownerLogin, gh.isWriter))` before `strangerMessage`, outside `withLock`. A throw is replayed.
- At the top of decide(), the same condition returns `ignore('geste de label de quelqu\'un qui ne peut pas écrire')`.
- [ ] Run the three « webhook » tests and confirm they fail. Implement, then confirm they pass.
- [ ] Add a test: a `checksFor` dispatch and a `replay` event leave `senderTrusted` undefined and are not stranger events.

### Task 3: sticky labels (close, auto-go, kept, queued)
**Files:** `scripts/relay/events.mjs` (handleEvent, between the refresh at :391 and `decide` at :436), `scripts/relay/launches.mjs:528-533` (dequeue), `:576` (autoPick), `scripts/relay/hunt.mjs:103-117` (startStranded).
- The shared trust function inside the relay is `const trusted = (l) => trustedActor(l, owner, gh.isWriter)`, with the owner taken from `repo.split('/')[0]`.
- handleEvent: when `action === 'unlabeled' && removedLabel === L.running` and the labels include `L.close` or `L.autoGo`, read `gh.listEvents(n)` once. Drop from `ev.labels` each of those two labels whose `labelSetByTrusted` is false. Nothing is written.
- autoPick: for a candidate whose body has `AGENT_MARKER` and whose labels include `L.kept`, require `labelSetByTrusted(events, L.kept)`. Read the events only for those candidates. Cards the relay opens (flaky, suite, takeover) carry no marker.
- startStranded: inside the loop, after the comment check, `continue` unless `labelSetByTrusted(events, L.kept)`.
- dequeue: after `liveLabels` (:532), `continue` unless `labelSetByTrusted(events, L.queued)`. The relay sets queued with its own token, so it is trusted. Do the same for `L.resumeQueued` when present. This happens before `launch`, so the relay-chaos replay stays safe.
- [ ] Run the close / auto-go / kept tests and confirm they fail. Add the hunt test (a `hunt`+`kept` card where a triager added kept is not started, and the owner's is) and the queued test (a triager's `queued` is not launched at the tick, while the relay's `github-actions[bot]` one is).
- [ ] Implement, then fix the existing fakes (Review focus 4). Run `npm test` and check it is all green, including relay-chaos and github-lists.
- Out of scope (mention in the PR): a triager removing `factory:no-pick` or adding `factory:urgent` only changes which card autoPick takes, and only among cards it would already take.

### Task 4: rule + PR
- [ ] `CLAUDE.md` « Pièges connus », a new line: **A label gesture (added or removed) only moves, starts, closes or picks a card if its author is the owner, a factory bot or someone GitHub says can write; a label that unlocks a later step (auto-go, close, kept, queued) only counts if the last one who added it is trusted; GitHub not answering moves nothing.** Tenue par : le test test/label-gesture-trust.test.mjs. Cas : #817.
- [ ] `node scripts/engine-size.mjs --base origin/main` → PR section (no new setting: no `factory-engine-grows`). Commit and open the PR.
