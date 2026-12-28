# Regular wake-up from GitHub, and a warning when it stops (issue #959) — Implementation Plan

**Goal:** `wake.yml` re-dispatches itself every ~5 min instead of being dispatched from Modal; when no wake-up succeeded for 30 min the factory relaunches the chain, opens one card that mentions the owner, and the panel shows an orange banner with « Relancer ».
**Architecture:** a self-dispatching workflow kept single by its concurrency group; a small watcher (`scripts/lib/wake-watch.mjs`) called by the factory's own relay passes and by GitHub's clock (`runners.yml`); a panel banner module reading the same « newest successful run ».
**Spec:** issue #959, last `<!-- factory-spec -->` comment (`node .factory/scripts/thread.mjs 959`). Read CLAUDE.md « Pièges connus » first.

## Global constraints
- Threshold: 30 min exactly (`WAKE_STALE_MS = 30 * 60_000`, one constant, in `panel/wake.mjs`; scripts import it from there, as `scripts/relay/stuck.mjs` imports `panel/eta.mjs`).
- « Last wake-up » everywhere = `created_at` of the newest run of `wake.yml` with `status=success` (`?status=success&per_page=1`, `// one page: only the newest run is read`).
- No project name in any file, log, card text or commit message; logs keep the hash/HTTP-status style of `scripts/wake.mjs`.
- `GLOSSARY.md` and `docs/adr/` are not touched (PR #963). French for every owner-facing text, with non-breaking spaces (`frenchSpaces`) around hours and « : ».
- Tests: `npm test -- test/<file>` (never a bare `node --test`), then the three full suites on the final tree.

## Changes to the draft design
1. **Ceiling: it will be raised, not « if needed ».** Margin is 18 lines; only `scripts/`, `agent/`, `panel/`, `.github/workflows/` count, so deleting `server/chat/wake*.py` and the guide gives nothing back. Plan for `--write`, `<!-- factory-engine-grows -->` and the owner's « ok » from the start, and keep the two new modules small.
2. **`if: !cancelled()` is invalid YAML** (`!` opens a tag): write `if: ${{ !cancelled() }}`.
3. **Sleep until start + ~270 s, not 285**: the next run only starts after this one ends, plus queue and set-up; 285 drifts past 5 min.
4. **Banner when there is no successful run at all** (404 or empty list): the e2e fixture answers `[]` to unknown paths, so every journey, a11y check and phone width would get the banner. Decision: « none » shows the banner (without an hour) and **the fixture answers a fresh successful run by default**, with an option to change it.
5. **« Unreadable » must be told from « none » in the watcher too**: an answer without a `workflow_runs` array (the relay-cli stub answers `[]`) does nothing; only `workflow_runs: []` means none. An error is never read as « stale ».
6. **« Relaunch accepted »** = the dispatch answered OK **or** an unfinished run younger than 30 min already exists (a pass replayed after a failed card write must say the same thing). Unfinished = status other than `completed` in `?per_page=5` (`// one page: the newest runs only`).
7. **Fresh again → close the card**: find it in `gh.listOpenIssues()` (already paginated, one read), not with a new search. The closed-card search (`state=all`, `creator=github-actions[bot]`, `since=<last wake>`, `gh.paginate`) runs only while stale. With no successful run ever, only an open marked card counts.
8. **The card is seen in one count**: see « Answers » below; accepted, said in the PR.
9. **`modal secret delete` is unverified** on the pinned `modal==1.6.3`: check `modal secret delete --help` before writing it; if it has no `--yes`, keep only `modal app stop --yes factory-wake`. Both silent, `|| true`.
10. **At delivery one card will open** (the stop since 24/12 is real: first relay pass after the merge sees it), then close by itself within ~10 min. Say it in the PR; do not special-case it.
11. Kept as drafted, checked in the code: a `GITHUB_TOKEN` dispatch does start `workflow_dispatch` (`wake.mjs` already wakes the factory that way); the concurrency group makes two chains merge (a new pending run cancels the older pending one, also if the Modal app comes back); `relay.yml` `decide` already has `actions: write`, `issues: write`, `contents: write`; a tick in the factory is a normal trusted event (`ignoredEvent` is only an old project cron), so each tick also runs the watcher (one GET when fresh); a card opened with `GITHUB_TOKEN` starts no workflow.

## Answers (read in the code)
- An open issue without factory label: **not** on the board (`boardItems` needs `columnFor`), **not** in « Idées à trier » (`ideaItems` needs the agent marker and a kind label), **no** dot (`projectDot` uses `boardItems`), not auto-picked (`autoPick` lists `factory:bug`/`factory:feature` only), not seen by the stuck detector (step labels), and an owner's message in it is `ignore('issue hors factory')`; the owner closing it gives a harmless `dequeue`. It **is** counted in the board's « demandes sur GitHub » link (`openIssueCount`, `#issues-link`) of the factory project while open. Do not add `<!-- factory-agent -->` to the card.
- Tests pinning what changes: `test/wake.test.mjs` (« dispatched only, actions: write only »), `test/schedule.test.mjs` (comment + regex still true), `test/panel-wake.test.mjs` (20 min, URL, guide, the two `screen-general` checks), `test/scope-754-outside.test.mjs` (l. 10, 171-175: `WAKE_GUIDE_URL`), `test/wake-modal.test.mjs` (delete), `test/chat-key-public.test.mjs` (stub l. 90, `wakeToken`, the two wake tests), `test/vouvoiement.test.mjs` (l. 13 lists the guide), `test/panel-session.test.mjs` (l. 46 list of files with `onReset`, l. 84 `screen-general` state), `test/panel-after-await.test.mjs`, `test/job-families.test.mjs` and `test/workflow-pins.test.mjs` (new job/steps read automatically), `test/github-lists.test.mjs` (`// one page:` comments), `test/engine-ceiling.test.mjs`, `e2e/fixture.mjs`, `e2e/general-settings.e2e.mjs` (check nothing waits for the removed line), `e2e/phone-widths.e2e.mjs`. Not pinned: `test/runners-check.test.mjs` and `test/relay-cli.test.mjs` (repo `o/r`), `test/panel-screens.test.mjs` (a non-screen module, like `suite.mjs`), `test/plain-field.test.mjs` (scans `scripts/relay/` only).

## Review focus
- GitHub answers 5xx/rate limit to the runs read: nothing dispatched, no card, the relay event still handled.
- Two passes at once (relay + clock): one card (queue lock + re-read inside it).
- The owner closes the card while the wake-up is still stopped: no second card.
- A marked card written by anyone but `github-actions[bot]`: ignored.
- Owner switches project or signs out while the banner reads or relaunches: nothing drawn for the old session.

---

### Task 1: The chain (`wake.yml`, `scripts/wake.mjs`)
**Files:** Modify `.github/workflows/wake.yml`, `scripts/wake.mjs`, `test/wake.test.mjs`, `test/schedule.test.mjs` (comment only).
**Produces:** `wakeExit({ woken, failed }) -> 0 | 1` (1 only when `woken === 0`); the CLI exits with it.
- [ ] Tests, workflow read as text: `on:` is `workflow_dispatch` only; concurrency group `factory-wake`, `cancel-in-progress: false`; permissions `actions: write` only; job `timeout-minutes: 10`; the wake step has `timeout-minutes: 4`; the last step has `if: ${{ !cancelled() }}`, comes after the wake step, uses `GH_TOKEN: ${{ github.token }}` and no other secret, and posts to `actions/workflows/wake.yml/dispatches` with `ref=main`.
- [ ] Test, the last step's script run for real (extract it from the YAML, stub `gh` and `sleep` on `PATH`, like `runChatServerStep` in `test/chat-key-public.test.mjs`): one dispatch; a `gh` that fails twice then works → still one success and exit 0; a `gh` that always fails → exit 1 after the retries; the start-time file missing (checkout failed) → dispatches without sleeping forever.
- [ ] Tests `wakeExit`: one project failing and the factory woken → 0 (spec: « un projet qui échoue programme quand même le suivant »); nothing woken → 1.
- [ ] Implement. First step writes the start time to `$RUNNER_TEMP`; the last step sleeps until start + 270 s (never a negative sleep), then retries the dispatch (5 tries, 10 s apart). No `GITHUB_TOKEN` in the checkout beyond what exists today; no install in a step that holds a secret. Update the header comments of both files (no more « scheduler outside GitHub »).

### Task 2: The watcher (`scripts/lib/wake-watch.mjs`)
**Files:** Create `scripts/lib/wake-watch.mjs`, `test/wake-watch.test.mjs`; Modify `scripts/wake.mjs` (`--watch`), `panel/wake.mjs` (constant only, see Task 4).
**Produces:** `watchWake({ gh, owner, now = Date.now(), log = console.log }) -> Promise<'fresh' | 'unknown' | 'waiting' | 'stopped'>`, never throws; `WAKE_MARK = '<!-- factory-wake-stopped -->'`.
- [ ] Tests with a fake `gh` (`request`, `dispatch`, `createIssue`, `comment`, `closeIssue`, `listOpenIssues`, `paginate`, `queueLock`):
  - last success 29 min ago → no write at all; 31 min → one `dispatch('wake.yml', 'main')`, then one `createIssue` with **no label**, body holding `WAKE_MARK`, `@owner`, the hour in `Europe/Paris` (runner clocks are UTC) and « relancé »;
  - three passes in a row while stale → one dispatch (the unfinished run stops the next ones) and one card;
  - the card closed by the owner, still stale → no new card; a marked card older than the last success → a new card; a marked card by another author → ignored, a new card;
  - dispatch refused → card says the relaunch failed and gives the Actions page link of the factory; the next pass dispatches again but opens nothing;
  - fresh with an open marked bot card → one comment, then closed; fresh without → one read, nothing else;
  - runs read fails, or answers without `workflow_runs` → `'unknown'`, no write; `workflow_runs: []` → stale, card without an hour;
  - each call failing once in turn (as `test/relay-chaos.test.mjs` does) → never two cards, never a throw;
  - the card text holds no `<!-- factory-agent -->`, no backtick, one `@` only.
- [ ] Implement: fresh check outside the lock; when stale, `withLock(gh.queueLock, …)`, re-read, dispatch unless a young unfinished run exists, look for the card, open it. Catch at the top: log `status` only, return `'unknown'`. Card author check: `user.login === 'github-actions[bot]'`.
- [ ] `node scripts/wake.mjs --watch`: only the watcher, exit 0 whatever it returns.

### Task 3: Who calls it (`scripts/relay.mjs`, `runners.yml`)
**Files:** Modify `scripts/relay.mjs`, `.github/workflows/runners.yml`, `test/relay-cli.test.mjs`.
- [ ] Tests (`runRelay` with a stub that records requests): `decide` with `GITHUB_REPOSITORY=phoibe/factory` and an owner event reads `wake.yml` runs before handling; with `o/r` → no request to `wake.yml`; a stranger's comment and an old `schedule` event in the factory → none either; a stub answering 500 to the runs read → `decide` still exits 0 and handles the event.
- [ ] `main()` `decide`: in the last `else`, before `withLock(… relay.handle …)`, `if (repo.toLowerCase() === FACTORY_REPO) await watchWake({ gh, owner: ownerLogin })`. Nothing in `relay.handle` (`test/relay-events.test.mjs` « dispatches no tick » stays true).
- [ ] `runners.yml`: second job `wake-watch`, `runs-on: ubuntu-24.04`, `timeout-minutes: 5`, permissions `contents: write` (the lock is a ref), `issues: write`, `actions: write`, no secret, pinned actions with `# v4`, `node scripts/wake.mjs --watch` with `GITHUB_TOKEN: ${{ github.token }}`. It does not `need` the `check` job. Static test of those lines in `test/wake.test.mjs`.

### Task 4: The banner (`panel/`)
**Files:** Create `panel/wake-banner.mjs`, `e2e/wake-banner.e2e.mjs`; Modify `panel/wake.mjs`, `panel/index.html` (`<div id="wake-alert" role="status" hidden></div>` after `#disk-alert`, inside `#project-view`: the general, usage and pile pages live there too), `panel/screen-rules.mjs` (start it where `loadMachine` runs), `panel/screen-general.mjs`, `panel/style.css` (remove `.wake-alert`), `e2e/fixture.mjs`, `e2e/phone-widths.e2e.mjs`, one `a11y/panel-*.a11y.mjs`, `test/panel-wake.test.mjs`, `test/panel-session.test.mjs`, `test/scope-754-outside.test.mjs`.
**Produces:** `readWake(api) -> { at: number | null, unreadable?: true }` (now `?status=success&per_page=1`); `wakeBanner({ at, now }) -> string | null` (null under 30 min; with the hour, or « jamais » wording when `at` is null); `WAKE_STALE_MS`. `wakeLine` and `WAKE_GUIDE_URL` are removed.
- [ ] Unit tests: 29 min 59 s → null, 30 min → text with the hour; `at: null` → text without hour; no line of the text can start with « : »; the URL read; 404 → `{ at: null }`, 500 → unreadable.
- [ ] Fixture: `GET /repos/phoibe/factory/actions/workflows/wake.yml/runs` answers one successful run one minute old by default; option `wake: { at } | { none: true } | { status: 500 }`; the dispatch POST is recorded in `writes`, refusable.
- [ ] e2e: 29 min → `#wake-alert` hidden; 31 min → visible with the hour and a `<button>` « Relancer », also after switching project and on « Réglages généraux »; GitHub 500 → hidden, and an already shown banner is left as it is; click → exactly one POST `wake.yml/dispatches` `{ ref: 'main' }` (two fast clicks: one), text « Relancé, repart dans quelques minutes », focus not lost to `<body>`; refused (403/404) → the banner says so, button usable again; a later fresh read hides it; sign out → empty and hidden; sign out during the read or the click → nothing drawn.
- [ ] Module: one state object (`shown`, `timer`, `busy`), all emptied in `onReset(() => {` (add the file to the list in `test/panel-session.test.mjs`; drop `wake: null` from `screen-general`'s). `const session = app.token` before each `await`, compared after. Rebuilt only when its text changes (as `showDisk`). Re-read every 5 min and when the tab becomes visible. `.runner-alert` box, no new CSS if possible. The token goes through `api()` only.
- [ ] `screen-general.mjs`: remove `readWakeLine`, `wakeAlert`, the import and their call sites.
- [ ] Phone journey at 320 and 390 px with the banner shown (longest text: the refusal); a11y check with the banner shown.

### Task 5: What goes away, docs, ceiling
**Files:** Delete `server/chat/wake.py`, `server/chat/wake_core.py`, `server/chat/test_wake.py`, `docs/cle-de-reveil.md`, `test/wake-modal.test.mjs`; Modify `.github/workflows/pages.yml`, `test/chat-key-public.test.mjs`, `test/vouvoiement.test.mjs`, `server/chat/app.py` (comment l. 10), `README.md` (l. 10), `STACK.md` (l. 19), `docs/serveur-de-dev.md`, `engine-ceiling.json`.
- [ ] `test/chat-key-public.test.mjs` first: no `FACTORY_WAKE_TOKEN` anywhere in `pages.yml`; the step never calls `deploy wake.py` nor `secret create factory-wake`; `app stop --yes factory-wake` is called in every case of `CHAT_CASES`, its failure changes nothing and prints nothing.
- [ ] `docs/serveur-de-dev.md`: add the old step 7 (a project must be ticked in the « factory runners » key to be woken); nothing there says it today.
- [ ] `grep -rn "cle-de-reveil\|FACTORY_WAKE\|wake\.py\|wake_core\|WAKE_GUIDE"` outside `docs/plans/`, `GLOSSARY.md`, `docs/adr/` → empty.
- [ ] `node scripts/engine-size.mjs --write`; PR summary from `node scripts/engine-size.mjs --base origin/main`: adds the relaunch, the banner, the card; removes the Modal wake-up, its key and guide; duration: shorter when a card is stuck, unchanged otherwise. Add `<!-- factory-engine-grows -->`.
- [ ] `npm test`, `npm run test:a11y`, `npm run test:e2e`, `python -m pytest server/chat` as the repo runs it — output to a file, exit codes read.

## Open points for the PR text (plain French)
- The PR waits for the owner's « ok » (ceiling raised, a mechanism added and one removed).
- After delivery: links to delete the « factory réveil » key and the `FACTORY_WAKE_TOKEN` repository secret; one card will open and close by itself at the first pass.
- Not testable here: « Réveil régulier » every ~5 min for an hour in the Actions tab — to check after the merge, and say so unticked.
- Accepted limits: the card counts in the « demandes sur GitHub » link while open; a card whose creation failed during the few minutes before the chain is fresh again is never sent; a wake-up that wakes nothing for 30 min raises the same card although the chain runs.

## Done differently
- The watcher always dispatches while stale (no look at unfinished runs): the concurrency group keeps one chain anyway.
- In `relay.mjs` it runs after `relay.handle`, not before: a wait for the lock must never cost the event its turn.
- The fixture needs no default: an answer that is no list of runs is « unknown » and shows nothing.
