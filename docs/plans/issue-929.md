# Issue #929 — the full suite plays every browser — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The « Suite complète » plays everything the project's deploy check requires, Chromium, WebKit and Firefox included. PR checks do not change.

**Architecture:** The dev server installs the system libraries and the Playwright browsers of the three engines once (software v2). `checks.mjs --full` installs and probes the three engines whenever the project has Playwright. Contract revision 4 tells every project's agent to remove its "declared absences" of browsers and to list what truly cannot run in a `## Hors suite complète` STACK.md section, which the release card then quotes.

**Tech Stack:** bash (scripts/dev-server.sh), Node ESM, `node:test`, Playwright 1.56.1.

**Spec:** issue #929 (saved by `node .factory/scripts/specs.mjs save 929`).

## Global Constraints

- Run tests with `npm test`, `npm run test:a11y`, `npm run test:e2e` (or `node --test` followed by a pattern), never a bare `node --test`.
- Never write a followed project's name (nor one of its words) in any file, test title, or commit message.
- Any text the project controls (a STACK.md line) goes into a robot card only through `plainField` (scripts/relay/shared.mjs).
- In dev-server.sh: the system libraries are installed by `root`; the browsers are downloaded by the code account (`as_user "$RUNNER_USER"`), never by root into the account's home, never with a key in its environment.
- No workflow step that holds a secret downloads anything; any action added to .github/workflows is pinned to a 40-char sha with `# vN` (none is expected here).
- `PLAYWRIGHT_VERSION=1.56.1` stays; `SOFTWARE_VERSION=2`; contract marker `<!-- factory-contract-4 -->`, state `contract-4`.
- PR body: section « Ajouts / retraits / effet sur la durée » from `node scripts/engine-size.mjs --base origin/main`. No CHANGELOG in this repo.

## Review Focus

- A server already at software v1: its next run must install again (marker `.factory-software-2`), not say « déjà installés ».
- Two code runners on one server: the browsers are downloaded once, into the account's shared cache, not once per runner folder.
- A full suite with `commands.full` and Playwright: the browsers are set up even though no a11y/e2e check is in the plan.
- A STACK.md line with `<!-- factory-… -->`, `@someone`, backticks or a newline: it reaches the release card neutralised.
- A non-deploying project already at contract 3: no new card (shortcut kept); a deploying one gets exactly one rev-4 card.

---

### Task 1: Dev server installs the three engines once (software v2)

**Files:** Modify `scripts/dev-server.sh` (`SOFTWARE_VERSION` l.70, `install_software` l.332-347), `test/fixtures/fake-dev-server/getent` (answer `getent passwd <name>` with home `$FAKE/home/<name>`), `docs/serveur-de-dev.md` (§ « Ce que fait la commande », step 1). Test: `test/dev-server.test.mjs`.

- [ ] **Step 1: Extend `the first time it installs the software of the browser checks`** (~l.562) with:
  `assert.match(r.log, /npx -y playwright@1\.56\.1 install-deps chromium webkit firefox$/m)`;
  `assert.match(r.log, /^(sudo -u|runuser -u) \S+ .*PLAYWRIGHT_BROWSERS_PATH=\S*\/\.cache\/ms-playwright .*npx -y playwright@1\.56\.1 install chromium webkit firefox$/m)`;
  exactly one `/^npx -y playwright@1\.56\.1 install chromium webkit firefox$/gm` line (the fake npx's own log line); no `/^sudo --preserve-env\S* npx -y playwright@\S+ install chromium/m` line (never through `root`); `r.out` matches `/Navigateurs des contrôles.*Chromium, WebKit et Firefox/`.
- [ ] **Step 2: Add test `a server installed with the software of version 1 installs it again`**: first run, delete `.factory-software-2` from the code account's runner home (leave a `.factory-software-1`), run again → log matches `install chromium webkit firefox` again.
- [ ] **Step 3:** `node --test test/dev-server.test.mjs` → both FAIL. (Fakes: `sudo`/`runuser` log `sudo -u <user> …` / `runuser -u <user> -- …` then exec; `npx` only logs; `getent passwd <name>` today falls to the real getent, hence the fixture change; `du` is the real one, so a missing cache must not stop the script.)
- [ ] **Step 4: Implement.** `SOFTWARE_VERSION=2`. In `install_software`: `root npx -y "playwright@$PLAYWRIGHT_VERSION" install-deps chromium webkit firefox`; then `home=$(getent passwd "$RUNNER_USER" | cut -d: -f6)`, `cache="$home/.cache/ms-playwright"`, `as_user "$RUNNER_USER" env HOME="$home" PLAYWRIGHT_BROWSERS_PATH="$cache" npx -y "playwright@$PLAYWRIGHT_VERSION" install chromium webkit firefox`; size `$(root du -sh "$cache" 2>/dev/null | cut -f1)` (empty → « ? »). ok line: `Logiciels installés (Node.js $NODE_MAJOR, Git, navigateurs des contrôles : Chromium, WebKit et Firefox, $size)`; keep the same words in the `say` progress text where useful. Comment the shared cache (one copy for all the account's runners).
- [ ] **Step 5: Doc** (French, owner-facing, 3-4 lines): on a server installed before, « relancez une fois la commande d'installation » ; it adds WebKit and Firefox to Chromium for the « Suite complète », about 1 Go in the code account's home; PR checks do not change.
- [ ] **Step 6:** `node --test test/dev-server.test.mjs` PASS (incl. `running the command again changes nothing`). Commit.

### Task 2: `checks.mjs --full` sets up the three engines

**Files:** Modify `scripts/checks.mjs` (`browserSetup` l.100-110, `main` l.291-299). Test: `test/checks.test.mjs`.

**Produces:** `browserSetup(pkg, { full = false } = {})` → `{ engines, install, probe, deps } | null`; `browserFor(plan, pkg, { full })` → setup or null.

- [ ] **Step 1: Tests.** Keep `the browser is downloaded alone…` as is (non-full: `['npx','playwright','install','chromium']`). Add `the full suite installs and probes Chromium, WebKit and Firefox`: `browserSetup(pkg, { full: true })` gives `install` = `['npx','playwright','install','chromium','webkit','firefox']`, same for `deps` with `install-deps`, `probe.join(' ')` matches each of `/chromium\.launch/`, `/webkit\.launch/`, `/firefox\.launch/`. Add `the full suite sets the browsers up even when the project's own full command replaces the checks`: `browserFor(planChecks({ test: true }, pkg, { commands: { full: 'npm run all' }, full: true }), pkg, { full: true })` is not null; the same plan with `full: false` and no a11y/e2e → null; a pkg without Playwright → null.
- [ ] **Step 2:** `node --test test/checks.test.mjs` FAIL.
- [ ] **Step 3: Implement.** Probe launches the engines one after another and exits 1 on the first failure. `browserFor`: full → `browserSetup(pkg, { full: true })` whenever Playwright is there; else today's rule (an a11y/e2e check that runs). `main()` uses `browserFor`; the console line when the probe fails names the engines (`Un navigateur ne démarre pas sans paquets système…` in full mode, Chromium line unchanged otherwise).
- [ ] **Step 4:** `node --test "test/checks*.test.mjs"` PASS. Commit.

### Task 3: Contract revision 4

**Files:** Modify `scripts/lib/contract.mjs` (l.7-12), `scripts/relay/contract.mjs` (`OWNER_PART`, `AGENT_PART`, shortcut comment l.125-126), `test/sim/world.mjs` l.72 and `e2e/fixture.mjs` l.386-387 (`contract-3` → `contract-4`). Tests: `test/contract.test.mjs`, `test/relay-contract.test.mjs`, `test/outsider-notes.test.mjs`.

- [ ] **Step 1: Tests.** contract.test: `assert.equal(CONTRACT_MARKER, '<!-- factory-contract-4 -->')`, `EARLIER_MARKERS` includes `'<!-- factory-contract-3 -->'`; owner part matches `/WebKit/` and `/Firefox/`; agent part matches `/deployCheck/`, `/## Hors suite complète/`, `/never skips/i`. relay-contract: copy the two #906 tests with a `<!-- factory-contract-3 -->` old card (non-deploying → 0 created, state card 7; deploying → 1 created whose body matches `/Hors suite complète/`). outsider-notes: add `'<!-- factory-contract-4 -->'` to the list.
- [ ] **Step 2:** `node --test test/contract.test.mjs test/relay-contract.test.mjs test/outsider-notes.test.mjs` FAIL.
- [ ] **Step 3: Implement.** Marker/state/earlier list; header comment « Revision 4 (issue #929): the full suite plays everything the deploy check requires ». `OWNER_PART`, after the dry-run bullet: `'- la « Suite complète » joue tout ce que demande votre déploiement, navigateurs compris (Chromium, WebKit et Firefox) : rien n\'est plus sauté parce que la machine des contrôles ne l\'aurait pas ; ce qui ne peut vraiment pas y tourner est écrit dans la fiche du projet et vous est rappelé à chaque mise en production ;'`. `AGENT_PART` new bullet **Full suite**: the `full` command plays everything `deployCheck` and the deploy command's own tests require; it never skips anything because the checks machine would lack it (it has Chromium, WebKit and Firefox): remove every declared absence of a browser; what truly cannot run there (production credentials…) goes in STACK.md under `## Hors suite complète`, one line each with why; compare the deploy check with `full` and say in the PR what differs. Shortcut comment: revisions 3 and 4 only concern a project that deploys itself.
- [ ] **Step 4:** same command PASS, plus `node --test "test/sim*.test.mjs"`. Commit.

### Task 4: The release card quotes « Hors suite complète »

**Files:** Modify `panel/stack.mjs` (next to `deliveryOf`), `scripts/relay/delivery.mjs` (`readDelivery` l.177-182, `releaseToProduction` l.345 and l.397-399). Tests: `test/panel-stack.test.mjs`, `test/relay.test.mjs` (next to `a release of a project with a dry run says…` l.2726).

**Produces:** `OFF_SUITE_SECTION = 'Hors suite complète'`; `offSuiteOf(md: string) → string[]` (items of that `##` section, case-insensitive, `[]` when absent); `readSheet()` → text or null inside the delivery closure.

- [ ] **Step 1: Tests.** panel-stack `offSuiteOf lists the items of « Hors suite complète », none when absent`: two items returned in order; a sheet without the section → `[]`; `offSuiteOf(null)` → `[]`. relay `a release says what the full suite does not play, from the project's sheet`: prodGh with `getContent('STACK.md')` returning a sheet whose section has `Paiement réel — clés de production` and `<!-- factory-decided --> @x \`y\``; the deploy comment contains `Pas joué par la suite complète (fiche du projet) : Paiement réel — clés de production ; `, contains no `<!--`, no `@`, no backtick; with 7 items only 5 are listed then `…`; without the section, no `Pas joué` line.
- [ ] **Step 2:** `node --test test/panel-stack.test.mjs test/relay.test.mjs` FAIL.
- [ ] **Step 3: Implement.** `offSuiteOf` stays pure (reuses `parseStack`; `STACK_SECTIONS` unchanged: the section is optional). In delivery.mjs `readSheet()` holds today's fetch (same `.catch(() => null)`); `readDelivery()` = `deliveryOf` of it. `releaseToProduction` reads the sheet once (`const sheet = await readSheet()`) and derives both `approval` and the off-suite items. Line appended after `${tests}` paragraph: `\n\nPas joué par la suite complète (fiche du projet) : ${items.slice(0, 5).map((t) => plainField(t).slice(0, 160)).join(' ; ')}${items.length > 5 ? ' ; …' : ''}.` — nothing when empty.
- [ ] **Step 4:** same command PASS. Commit.

### Task 5: Agent instructions for the stack sheet

**Files:** Modify `agent/stages/stack.md` (template after `## Mise en production`, step 3).

- [ ] **Step 1:** add the optional `## Hors suite complète` section to the template, `- **<ce qui n'est pas joué>** — <pourquoi la machine des contrôles ne peut pas le faire>`, and one sentence: only for what cannot run on the factory's checks machine (production credentials, paid service…); never a browser (Chromium, WebKit and Firefox are there); absent when nothing.
- [ ] **Step 2:** `npm test` PASS (agent stage tests). Commit.

### Task 6: Final verification

- [ ] `set -o pipefail; npm test 2>&1 | tail -5`, `npm run test:a11y`, `npm run test:e2e`: all green (a red replayed on main before calling it unrelated).
- [ ] `node scripts/engine-size.mjs --base origin/main`: paste into the PR body section « Ajouts / retraits / effet sur la durée », filling `<à écrire>` (the full suite takes longer: three engines instead of one; PR checks unchanged).
- [ ] Spec saved with `node .factory/scripts/specs.mjs save 929` (done by the lead agent).
