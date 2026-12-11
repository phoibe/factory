# Mise au contrat (#794) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the factory opens, once per followed project, a trusted, already-decided request « Se conformer au contrat de la factory » (same body everywhere, no project name), from the heartbeat once the project is synced or from a panel button; the template repository is born conformant.

**Architecture:** pure helpers in `scripts/lib/contract.mjs` (shared with the panel); relay part `scripts/relay/contract.mjs` (`contractPart`, state ref `contract`), a copy of the resilient pattern of `scripts/relay/suites.mjs` (opening → createIssue → look again on failure → `startIfBare`); panel part `panel/contract-box.mjs` shown in « Paramètres › Ce projet ».

**Tech Stack:** Node ESM, `node:test`, Playwright e2e. **Spec:** issue #794, ADR `docs/adr/0065-chaque-projet-est-ramene-au-contrat-par-une-demande-ouverte-par-la-factory.md`.

## Global Constraints

- Tests: `npm test` or `node --test test/<file>.test.mjs`, never a bare `node --test`. Commit after each task (attribution lines from the session).
- Pièges connus that apply: trusted authors only (`trustedCard`, after `writersOnly` in the client); every list read on all pages, stop on an empty page; no project name nor link in a factory file or a body (constant body, nothing project-controlled in it — if that ever changes, through `plainField`); every relay step survives one failed GitHub call; panel: keep `project`/session in a variable before the first `await`, module memory cleared in `onReset`; 320–390 px with no cut text.
- Exact copy: title `Se conformer au contrat de la factory`; marker `<!-- factory-contract -->`; payload `{"contractCard":true}`; labels `factory:feature` + `factory:kept`; button « Mettre ce projet au contrat »; link « Mise au contrat : #n ».

## Review Focus

1. A closed contract card (done or refused) — no second card, by the heartbeat or by the button pressed again.
2. A card with the marker written by an outsider (public project) — ignored: the factory still opens its own.
3. `createIssue` answers an error but GitHub opened the card — the next pass finds it, never opens a second.
4. The state ref lost or reset while a card exists — `contractCards()` finds it before any create.
5. The button pressed before the project is synced — nothing opens now; the heartbeat opens it once synced (no doubling).

---

### Task 1: Pure helpers

**Files:** Create `scripts/lib/contract.mjs`, `test/contract.test.mjs`; Modify `scripts/stamp-panel.mjs` (add `'scripts/lib/contract.mjs'` to `SHARED`, after `machine-suites.mjs`).

**Produces:** `CONTRACT_TITLE`, `CONTRACT_MARKER`, `CONTRACT_PAYLOAD = '{"contractCard":true}'`, `contractBody(): string` (starts with `CONTRACT_MARKER` then `DECIDED_MARKER` imported from `./machine-suites.mjs`; the relay prepends `AGENT_MARKER`, since `labels.mjs` is not shared with the panel), `contractCard(issues, owner): issue|null` — first non-PR issue whose body has the marker and `trustedCard(issue, owner)`, **any state** (unlike `alignCard`). Imports only `./trust.mjs` and `./machine-suites.mjs`.

- [ ] Test `contract.test.mjs`: body has both markers and `### For the agent`; body matches none of `/phoibe\//`, `/factory-template/`, `/acme/`, nor a `<`/`>` outside the two notes; French part before `### For the agent`; agent part names `commands`, `quick`, `full`, `deploy`, `5 minutes`, `FACTORY_VERSION`, `scripts/deploy-version.mjs`, `docs/journal/`, `300`, `secret`, `vulnerab` (the spec's list: duplicates to remove incl. push-on-main tests, merge verification + its alerts, second machine lock, own previews, preprod verdicts, scheduled mutation/nightly jobs → integration into `full`, keep the app's own alerts; deploy kept end to end with its emergency stop, reads no preprod verdict nor deleted workflow; sensitive project → PR says so, owner flips the switch; machine-side cron/services → one exact command per line with what it removes; PR lists removed / replacement / lines ± / measured quick duration). `contractCard`: closed trusted card found; outsider (`author_association: 'NONE'`) ignored; PR ignored; `CONTRACT_PAYLOAD` equals the literal. A `stamp-panel` test (existing one listing `SHARED`) stays green.
- [ ] Run → FAIL; implement; run → PASS; commit.

### Task 2: Relay part

**Files:** Create `scripts/relay/contract.mjs`, `test/relay-contract.test.mjs` (world/fake `gh` modelled on `test/relay-suites.test.mjs`); Modify `scripts/relay.mjs` (import + add `contractPart` to the parts list after `suitesPart`), `test/relay-parts.test.mjs` (`contract: 'contractPart'`), `scripts/relay/suites.mjs` (export `cardStarter(ctx, stateName, what) → { start, startIfBare }` extracted from `start`/`startIfBare`, `suitesPart` uses it; `suitesSynced(what = 'machine suites')` logs with its caller's name), `scripts/relay/watch.mjs` (`heal`: `await ensureContractCard().catch(…)` after `ensureSuitesCard`, same rethrow of rate limit / lost turn, log `contract: not checked (${errorCode(e)})`), `scripts/relay/events.mjs` (parse `contractCard` in `eventFromPayload` → kind `'contract-card'`; add it to both own-kind lists near lines 314/319; dispatch `await part.ensureContractCard(); return { action: { type: 'contract-card' }, outputs };`).

**Produces:** `contractPart(ctx) → { ensureContractCard, contractCards }`. `contractCards()`: `gh.listIssues({ labels: L.feature, state: 'all', page })` page by page until an empty page, kept by `contractCard([i], owner)`. `ensureContractCard()` in order: needs `getState/setState/createIssue`; `repo === FACTORY_REPO` (from `launches.mjs`) → return with no GitHub call; state `{card: n}` → `started || !synced ? stop : startIfBare(n)`; state `'opening'` → found card remembered then `startIfBare`; `framingUnderWay(gh, repo)` → stop; not `suitesSynced('contract')` → stop; any `contractCards()` (open or closed) → remember `{card: n}` and `startIfBare(n)`; else `setState({card:'opening'})`, `createIssue(CONTRACT_TITLE, [AGENT_MARKER, contractBody()].join('\n'), [L.feature, L.kept])`, on throw look again (`found ? {card} : null`) and rethrow, then `{card: n}` (`.catch(log)`) and `start(n, await liveLabels(n))`. The button runs the same function: no `asked` path, so a card in any state always wins.

- [ ] Tests (`relay-contract.test.mjs`): `opened once` (synced private project → one `createIssue` with title, three notes, both labels, started; next heartbeat → no create); `never twice: closed card` (closed trusted card, empty state → no create, state `{card}`); `never twice: button pressed again` (payload `CONTRACT_PAYLOAD` after the card exists, open or closed → no create); `an outsider's card is ignored` (open card with marker by `NONE` → factory opens its own); `waits for the project's sync` (fingerprint differs → no create; same → created); `skipped in the factory repository` (`repo: FACTORY_REPO` → zero GitHub calls); `skipped while framing` (open trusted `factory:project` card → no create); `failure while opening opens no second` (`createIssue` throws after creating → state `{card: n}`, next pass no create and starts it via `startIfBare`); `lost start is started again` (state `{card:n}` without `started`, bare open card → started once); `eventFromPayload('{"contractCard":true}')` → `['contract-card', null, []]`. `test/relay-suites.test.mjs`, `test/relay-chaos.test.mjs`, `test/github-lists.test.mjs` stay green.
- [ ] Run → FAIL; implement; run → PASS (`npm test`); commit.

### Task 3: Panel button and link

**Files:** Create `panel/contract-box.mjs`; Modify `panel/screen-rules.mjs` (import `contractBox`, `refreshContract`; add `contractBox(app.current)` after `suitesBox(app.current)` in the `rules-project` section; call `refreshContract` where `refreshSuites` is called), `e2e/phone-widths.e2e.mjs` (« Paramètres » waits also for `#contract-box`), panel CSS only if the box needs it (reuse `runner-alert`/`secondary`).

**Produces:** `contractBox(project) → Element|null` with id `contract-box`: null for the factory repository; link `Mise au contrat : #n` (`https://github.com/<full>/issues/<n>`, `target=_blank rel=noopener`) when `contractCard(call('openIssues'), owner)` finds one or the state ref read shows `card` as an integer; « La demande va s'ouvrir dans ce projet d'ici une minute. » while asked (≤ `ASK_MS` 10 min); else button « Mettre ce projet au contrat » dispatching `CONTRACT_PAYLOAD` to `factory.yml` exactly like `askCorrection` of `panel/suites.mjs`. `refreshContract(project)` reads `refs/factory/state-contract` like `readState` of `panel/suite.mjs` (404 → null), at most every 5 minutes. Module memory (`seen`, `asked`, `round`, `redraw`) cleared in `onReset`; `const project = app.current` and `const session = app.token` kept before every `await`, checked after.

- [ ] Tests: `test/panel-session.test.mjs` and `test/panel-after-await.test.mjs` pass on the new file; `e2e/contract.e2e.mjs` (modelled on `e2e/machine-suites.e2e.mjs`): button shown with no card; link `Mise au contrat : #7` for an open card or a state `{card: 7}` (closed); nothing for `phoibe/factory`; dispatch body has `inputs.payload === '{"contractCard":true}'`; a sign-out during the dispatch draws nothing. `npm run test:e2e` green, phone widths 320–390 px on « Paramètres » included.
- [ ] Run → FAIL; implement; run → PASS; commit.

### Task 4: Docs

**Files:** Modify `README.md` (one bullet after the « suite complète » line: the contract request, once per project, the panel button, link to ADR 0065), `docs/adr/0065-…md` (add « Mise en œuvre : `scripts/relay/contract.mjs`, `panel/contract-box.mjs` »). No changelog in this repo: the PR notes carry it.

- [ ] `npm test` green (doc tests included); commit.

### Task 5: Template repository (separate repo, commit and PR in `/home/user/factory-template`)

**Files:** `.github/workflows/factory.yml` — same as this repo's (`run-name`, `reopened`, full label filter) but `uses: phoibe/factory/.github/workflows/relay.yml@stable`, no `with: factory_ref`, no `schedule`; `.github/workflows/factory-sync.yml` — `schedule` block removed; `.github/ISSUE_TEMPLATE/feature.yml` — copied from this repo; `factory.config.json` — add `"commands": { "quick": "", "full": "", "deploy": "" }`.

- [ ] Verify: `grep -rn "schedule\|cron" .github/workflows` empty; `diff .github/ISSUE_TEMPLATE/feature.yml /home/user/factory/.github/ISSUE_TEMPLATE/feature.yml` empty; `node -e` with `parseCommands` of `/home/user/factory/scripts/lib/config-core.mjs` on the new `commands` → `{}` and no warning; `CLAUDE.md` ≤ 300 lines. Commit and open its own PR.
