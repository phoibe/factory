# Issue #866: a project that turns public loses its dev-server runners

> **For agentic workers:** use superpowers:executing-plans or subagent-driven-development. Steps are `- [ ]`.

**Goal:** the 15-minute check removes a public project's self-hosted runners, moves its waiting runs to GitHub, alerts once, and the panel warns when it could not.
**Architecture:** `checkRunners` (scripts/runners.mjs) now reads the runners of public projects too; two pure helpers in scripts/lib/runners.mjs;
the status entry carries `exposed` / `install`, read by `machineLine` (panel/machine.mjs) and rendered by panel/screen-rules.mjs. Nothing ever re-registers.
**Tech:** Node 22 `node:` modules only, `node --test`. **Spec:** issue #866 (validated). **Order:** tasks 1 → 3, test first, commit after each.

## Global constraints
- Never write the name of a followed project (files, test titles, commits). The status file keeps hashed keys only; only the phone alert may carry `repo.name`.
- Tests with `npm test` or `node --test test/<file>`, never a bare `node --test`. Lists stay one page with `// one page: <raison>` (runners list already does).
- Exact copy: alert « Projet devenu public : ses runners ont été retirés du serveur de dev » ; panel « Projet public avec des runners encore inscrits sur le serveur de dev : retirez-les ».
- New mechanism: the PR carries `<!-- factory-engine-grows -->` and the `node scripts/engine-size.mjs --base origin/main` section.
- The factory keeps no CHANGELOG (no `docs/CHANGELOG.md`, no `changelog.d/`): no entry file.

## Review focus (each gets a test in its task)
1. Public project, runners list 403/404, never on the server (`was` empty): no `exposed`, no error, no call — today's silence kept (Task 1).
2. A DELETE refused twice (one retry in the same check) → `exposed: true`, no alert; next check succeeds → alert sent then, `exposed` gone (Task 1).
3. Public project whose variable step throws 403: the reruns of the cancelled runs are kept in `entry.rerun`, not dropped by the existing catch (Task 1).
4. Public project with only non-server runners (other labels): nothing deleted, no alert (Task 1).
5. Private again with a key runner left but no code runner: `install` not set (only when no runner at all is registered) (Task 1).

### Task 1: the check removes the runners — `scripts/lib/runners.mjs`, `scripts/runners.mjs`
**Files:** modify both; test `test/runners-check.test.mjs` (extend the `account` fake: `DELETE /repos/{r}/actions/runners/{id}` removes from `runners[r]`,
a `refuseDelete` set of ids answers 422, a `runnersStatus` map makes the list throw `{status: 403|404}`).
**Produces:** `serverRunners(runners, labels): runner[]` (registeredRunners' match for `labels` or `[KEY_LABEL]`, objects kept for their `id`);
`publicAlert(name: string): string` = `` `Projet devenu public : ses runners ont été retirés du serveur de dev (${name}).` ``;
status entry fields `exposed: true`, `install: true`.
- [ ] Failing tests: public project with two server runners (code + `factory-cles`), one queued run on each family → two `DELETE …/actions/runners/<id>`,
  both runs cancelled then `rerun-failed-jobs`, exactly one alert equal to `publicAlert('site')`, a second check sends none; DELETE refused twice →
  `entry.exposed === true` and no alert; list 403 with `was.machine === 'dev-server'` (also `was.keys`, `was.exposed`, `was.online > 0`) → `exposed`;
  review-focus cases 1, 3, 4, 5; private project wanting the server with `runners: []` → `install: true`; status JSON still never contains a name.
- [ ] Run `node --test test/runners-check.test.mjs`: FAIL.
- [ ] Implement in `checkRunners`: read the runners list for every project; for `!repo.private` with a 403/404 list keep today's path unless the server
  history above holds (then `entry.exposed = true`). With `serverRunners(...)` non-empty: DELETE each, retry the failures once, then
  `moveStuck(settings.labels)` and `moveStuck([KEY_LABEL], (jobs) => labelStuckJobs(jobs, KEY_LABEL))`; any left → `exposed`; none left → push
  `publicAlert(repo.name)` onto the alerts sent after the loop. Keep `rerun` from this step when the variable step's 403/404 catch runs (do not reset it
  if the public step cancelled something). Private + wanted `dev-server` + `registeredRunners(runners, [...settings.labels, KEY_LABEL]) === 0` → `install`.
  `comparable()` must see `exposed`/`install` so the status file is rewritten when they change.
- [ ] Run the test: PASS; `npm test`: PASS. Commit.

### Task 2: the panel line — `panel/machine.mjs`, `panel/screen-rules.mjs`
**Files:** modify both; test `test/panel-machine.test.mjs`. **Consumes:** entry `exposed`, `install` from Task 1.
**Produces:** `machineLine` returns `{ text, tone: 'warn', steps: string[] }` for public + `exposed`; `{ text: INSTALL_TEXT, tone: 'warn', secure: true }` for private + `install`.
- [ ] Failing tests: `isPrivate: false` + entry `{ exposed: true }` → text matches « Projet public avec des runners encore inscrits sur le serveur de dev : retirez-les »,
  `steps` = [« Sur GitHub : Paramètres du projet, Actions, Runners. », « Supprimez chaque runner de la liste. », « Ou cochez le projet dans la clé
  factory runners : le contrôle les retire seul, dans 15 minutes au plus. »]; public without `exposed` → unchanged muted line; private + `install` → `secure === true`; `install` never shown for a public project.
- [ ] Implement: the public test in `machineLine` reads `status?.projects?.[hash]` first; `INSTALL_TEXT` exported next to `SECURE_TEXT`
  (« Serveur de dev : aucun runner inscrit pour ce projet, lancez la commande d'installation sur le serveur »). screen-rules.mjs renders `line.steps` as an
  `<ol>` under the warn paragraph (l. 289); the `secure` box already shows `installCommand`.
- [ ] Run `node --test test/panel-machine.test.mjs test/phone-widths.test.mjs`: PASS (320–390 px, no cut text). Commit.

### Task 3: rule and guide — `CLAUDE.md`, `docs/serveur-de-dev.md`
- [ ] CLAUDE.md « Pièges connus »: « Un projet devenu public perd ses runners du serveur de dev au contrôle suivant (retirés, tâches relancées sur GitHub,
  une alerte) ; si la clé ne le permet pas, le panneau le dit. » Tenue par : test/runners-check.test.mjs. Cas : #866.
- [ ] docs/serveur-de-dev.md « Un projet public ? » (l. 350): add that a project made public later has its runners removed automatically, and what to do when
  the panel shows the warning; private again: rerun the install command shown in the panel. `npm test` PASS. Commit.
