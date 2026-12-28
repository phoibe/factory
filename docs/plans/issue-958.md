# Deploy runner: installed by the setup script, announced before and at the click (issue #958)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development or superpowers:executing-plans. Steps use `- [ ]`.

**Goal:** the setup script installs the project's runners over ssh; a deploy runner that is not connected shows in the panel before the click and on the release card when the deploy starts; the guard's message goes.
**Architecture:** the 15-minute check writes `deploy` in each status entry; one pure function (`panel/machine.mjs`, already loaded by the relay through `scripts/lib/runners.mjs`) turns status + settings into a state for both the panel banner and the relay comment.
**Spec:** `node .factory/scripts/thread.mjs 958` (Spec version 1). **Tech:** Node 20 ESM, bash 3.2 (macOS) for factory.sh, Playwright e2e.

## Global Constraints
- Engine lines: 31918 now, ceiling 31936 (18 free). Only `scripts/ agent/ panel/ .github/workflows/` count (tests, docs, e2e do not). Budget: runners.mjs +6, machine.mjs +18, screen-rules.mjs +14, index.html +1, delivery.mjs +16 −29, labels.mjs −2, watch.mjs −2, factory.sh +22 ⇒ **about +44, 26 over**. The ceiling must rise: `node scripts/engine-size.mjs --write` last, PR body carries `<!-- factory-engine-grows -->` and waits for the owner's « ok » (the spec said « sans attendre votre validation »: say so on the card).
- No followed project's name anywhere (tests use `pierre/app`, `phoibe/mon-appli`). `npm test`, never bare `node --test`.
- Owner-facing French: NBSP before « : » where a line could start with it; a number and its unit never split.
- State freshness: the check runs every 15 minutes (said in the texts); a status older than `FRESH_MS` (2 h) is unknown.

## Where the leaning design is wrong (decided here)
1. « once the variable step went through » is not enough: `canInstallDeploy()` may be false, then no variable and the deploy runs on GitHub's machines. `deploy` is written only when `FACTORY_RUNS_ON_DEPLOY` holds the wanted value after the step.
2. The relay cannot tell « unknown » from « not concerned » with the two files alone: it also needs `private` and the repository id (status key = `repoKey(String(id))`): `gh.getRepo()`. If that read fails: no warning (a public project must never get one). Settings unread: `readSettings(null)` (dev-server). Status unread: unknown.
3. A relay read must not rethrow: the comment comes after the tag and `ctx.outputs.deploy`; a replay would release twice. Catch ⇒ unknown (the safe value), logged.
4. `#deploy-alert` shows the project's full name (the command): unlike its two neighbours it needs `data-session`, and its « shown » memory must be cleared in `onReset` (resetSession empties the node afterwards).
5. `test/key-runners-docs` and `key-runners-scope` parse `local cmd="bash <(curl …"`: keep that exact line in factory.sh (printed as the manual way when ssh fails) so both stay green; the remote command is a second string.
6. Remote shell: `bash -lc` (a non-login ssh shell may lack `gh` in PATH), download to a temp file (`$0` is only used inside the embedded disk-report script; no BASH_SOURCE; `ask` reads stdin only without a project name, other reads use fd 3/4): safe under `ssh -t`.
7. Rerun of dev-server.sh: `ensure_deploy_runner` → `start_on_boot` → `systemctl enable --now` restarts a stopped deploy runner; one deleted on GitHub is re-added. So one command serves « missing » and « offline ».

## Review Focus
- Status older than 2 h, `key !== 'ok'`, entry without `deploy` (carried over): nothing in the panel, « pas pu être vérifié » on the card.
- Project switched or logout while the runner files load: the banner of the previous project never shows.
- Address typed as `-oProxyCommand=…`, with a space or `;`: refused, never passed to ssh, not saved.
- ssh exit 255 vs remote failure (exit 1): only 255 forgets the address; both end « C'est prêt ».
- `commands.deploy` blank (`"  "`) counts as absent everywhere (same rule as dev-server.sh `test("\\S")`).

---
### Task 1: the check writes `deploy`
**Files:** `scripts/runners.mjs` (loop l.120-272, l.277), `test/runners-check.test.mjs`.
- [ ] Tests: private + server + `commands.deploy` + variable set ⇒ `deploy` is `online` (a runner with label `factory-mise-en-ligne` online), `offline` (registered, not online), `missing` (none). No field: public, set to `github`, no/blank deploy command, `canInstallDeploy` false, runners 4xx (`unreadable`), variable step throwing.
- [ ] Tests: entries carried over (`rules unreadable`, `unread`, `stale`) lose a previous `deploy`.
- [ ] Implement: `hasDeploy` from `parseRawConfig(...).raw.commands?.deploy` (string with `\S`); after the DEPLOY_VAR step, when the value is in place and `!unreadable`: `entry.deploy = onlineRunners(runners, [DEPLOY_LABEL]) ? 'online' : registeredRunners(runners, [DEPLOY_LABEL]) ? 'offline' : 'missing'`. A local `carried = ({ deploy, ...p }) => p` on the three carry-over lines.
- [ ] `npm test -- test/runners-check.test.mjs test/runners.test.mjs`, commit.

### Task 2: `deployRunnerState` and texts
**Files:** `panel/machine.mjs`, `test/panel-machine.test.mjs`.
**Produces:** `deployRunnerState({ status, hash, isPrivate, project, general, hasDeploy, now = Date.now() })` → `null | 'online' | 'missing' | 'offline' | 'unknown'`; `deployAlertText(state, status)` → string or null (null for online/unknown/null); `deployCardLine(state, status, command)` → string ('' for online/null).
- [ ] Tests: null when `!isPrivate`, `wantedMachine` is `github`, `!hasDeploy`; unknown when no status, `checkedAt` older than `FRESH_MS`, `key !== 'ok'`, no entry, no `deploy`; else the field.
- [ ] Texts (exact): panel `Le runner de mise en ligne de ce projet n'est pas connecté\u00a0: une mise en production attendrait.` + missing ` Il n'a jamais été installé\u00a0: lancez cette commande sur le serveur.` / offline ` Il est installé mais éteint\u00a0: rallumez le serveur, ou relancez cette commande.` + ` (Contrôle de HH:MM.)`. Card missing/offline: same first sentence in the present (`la mise en ligne attend`), the command in a code span, `Elle repartira toute seule dès qu'il sera connecté.`; unknown: `Je n'ai pas pu vérifier que le runner de mise en ligne de ce projet est allumé\u00a0: regardez-le sur le serveur si la mise en ligne tarde.`
- [ ] `npm test -- test/panel-machine.test.mjs`, commit.

### Task 3: the panel banner
**Files:** `panel/index.html:52` (`<div id="deploy-alert" role="status" data-session hidden></div>`), `panel/screen-rules.mjs`, `e2e/deploy-alert.e2e.mjs` (new), `a11y/key-runners.a11y.mjs`, `e2e/phone-widths.e2e.mjs` (« Paramètres » screen opened with the banner).
- [ ] e2e: banner with command and « Copier la commande » for missing, other sentence for offline; none for online, unknown, public, `machine: github`, no deploy command; gone after project switch and after logout; not rebuilt when the status is unchanged (same node); 320–390 px without cut.
- [ ] Implement `showDeploy(project, status, hash, general)`: `hasDeploy`/`project` from `JSON.parse(project.saved)`, box = `.runner-alert` + `pre.runner-alert-command` + `copyButton` (as `secureBox`), key `full_name + '\n' + text` in a module `let deployShown` so it is redrawn only when changed. Called from `loadMachine` (after its `app.current !== project` checks; cleared at its top for the new project) and from `refreshRunnerAlert` beside `showMachineStatus` (it already holds `session`; compare `machine.repo` with `app.current`). `onReset`: `deployShown = ''`, hide and empty the box.
- [ ] `npm test -- test/panel-session.test.mjs test/panel-after-await.test.mjs`, `npm run test:e2e -- e2e/deploy-alert.e2e.mjs`, `npm run test:a11y`, commit.

### Task 4: the card says it when the deploy starts; the guard's message goes
**Files:** `scripts/relay/delivery.mjs` (l.4-5, 27-55, 399-410), `scripts/relay/watch.mjs:14,172`, `scripts/lib/labels.mjs:106`, `test/deploy-waiting.test.mjs`.
- [ ] Tests (in deploy-waiting.test.mjs, keeping the « cancelled » test): release with deploy and status `missing`/`offline` ⇒ exactly one comment, starting with « Je lance votre commande de déploiement », containing the warning and the command, no `<!-- factory-deploy` marker; `online`, public, `machine: github` ⇒ comment without warning; status 404 / stale / key refused ⇒ « pas pu vérifier »; `getRepo` throwing ⇒ no warning; a `request` throwing never stops the release (`ctx.outputs.deploy` set). `heal` posts nothing for a queued deploy job.
- [ ] Implement `deployLine()` inside `deliveryPart`: `gh.getRepo()`, then `settings.json` and `status.json` with `gh.request('GET', '/repos/phoibe/factory/contents/<file>?ref=factory-runners')` (base64 JSON, as `readJson` of pause.mjs), `readSettings`, `repoKey(String(id))`, `deployRunnerState`, `deployCardLine(state, status, installCommand(plainField(repo)))`; appended as its own paragraph before `tagged`. Each read in its own `catch` (see « wrong » 2-3).
- [ ] Remove `deployWaiting`, `DEPLOY_WAIT_TEXT`, `DEPLOY_WAIT_MS`, `DEPLOY_WAIT_MARKER`, the `DEPLOY_LABEL` import, the watch.mjs import and call.
- [ ] `npm test -- test/deploy-waiting.test.mjs test/relay-delivery.test.mjs test/release.test.mjs test/relay-chaos.test.mjs test/relay-release-events.test.mjs` (their fake `gh` needs `getRepo`/`request` answers for the three new reads), commit.

### Task 5: factory.sh installs over ssh
**Files:** `scripts/factory.sh:293-311,442`, `test/factory-sh.test.mjs` (fake `ssh` through `PATH_PREFIX`, logging its arguments, exit code from `FAKE_SSH_EXIT`).
- [ ] Tests: private ⇒ address asked, saved in `cfg/factory/dev-server` (mode 600), ssh called with `-t -- pierre@serveur` and a remote command naming `phoibe/mon-appli` and `dev-server.sh`; second run: not asked; exit 255 ⇒ file removed, « C'est prêt », `factory.sh) adopter mon-appli` printed; exit 1 ⇒ file kept, same relaunch line; bad address (Review Focus) ⇒ no ssh call, nothing saved; empty answer ⇒ skipped with the relaunch line; public ⇒ no ssh, no prompt; key reminder still printed. Rewrite the test at l.294 (it expects the paste step); every private run gets one more answer.
- [ ] Implement `dev_server_install` (replaces `dev_server_reminder`): address from `$CONFIG_DIR/dev-server` else `ask … || addr=""`; refuse with `case "$addr" in -*|*@-*|*[!A-Za-z0-9@._:-]*)`; `ssh -t -- "$addr" "bash -lc 'f=\$(mktemp) && curl -fsSL <url> -o \"\$f\" && bash \"\$f\" $REPO; rc=\$?; rm -f \"\$f\"; exit \$rc'" </dev/tty` under `set +e`; 255 ⇒ `rm -f` the file. Failure text: runners not installed, relaunch with `bash <(curl -fsSL …/factory.sh) adopter <name>` (its earlier steps are replayed and say « déjà »), or paste `$cmd` on the server.
- [ ] `npm test -- test/factory-sh.test.mjs test/key-runners-docs.test.mjs test/key-runners-scope.test.mjs`, commit.

### Task 6: guide, ceiling, whole suites
**Files:** `docs/serveur-de-dev.md` (§2 « La commande »: installed by the setup script, by hand otherwise; l.160-163: panel banner + card sentence, no guard message), `test/key-runners-docs.test.mjs:79` (expects « Mise en ligne en attente »: replace by the new sentence), `engine-ceiling.json`.
- [ ] `node scripts/engine-size.mjs --write`; then `set -o pipefail` and `npm test`, `npm run test:a11y`, `npm run test:e2e` in full on the final tree.
- [ ] PR body: the `engine-size.mjs --base origin/main` section with « Durée : inchangée », `<!-- factory-engine-grows -->`, the spec's points ticked one by one, and what is not done: a runner that stops after the deploy started is no longer told on the card (the spec accepts it).
