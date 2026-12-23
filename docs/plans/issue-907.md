# Light checks for text-only PRs (issue #907) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** on a project delivered « on approval », a PR that only changes written text runs only its tests; the card says « Contrôles allégés : seulement du texte a changé ». In exchange, docs PRs (`claude/docs-<n>`) are no longer merged without checks.
**Architecture:** pure predicates in `scripts/lib/mix.mjs`; `scripts/checks.mjs` lists the changed files, decides `light` and trims the plan; the workflow carries `light` to the report; the relay writes the line in « Fabrication ». Docs PRs go through the checks stage and the report merges them.
**Tech Stack:** Node (`node:test`), GitHub Actions. **Spec:** issue #907 (saved with `.factory/scripts/specs.mjs`).

## Global Constraints
- Light only when ALL hold: not `--full`, `effectiveProduction(config, delivery) === 'approval'` (`scripts/lib/config-core.mjs`), change list readable and non-empty, every path text. Any doubt → all checks, as today.
- Text = `*.md` / `*.markdown` anywhere except `STACK.md` (holds the delivery mode); png/jpg/jpeg/gif/webp/svg under `docs/` only. `factory.config.json` is never text.
- Automatic delivery and the full suite before release: unchanged.
- Pièges connus: `light` is a fixed-form job output (only `'true'` counts); a code job never gets `GITHUB_OUTPUT`; GitHub calls in the relay survive one failure (`retriedLater` / `inPlace`); tests with `npm test`.

## Review Focus
- `STACK.md` at the root AND in sub-folders? Decide: any path whose basename is `STACK.md` is not text.
- Renames: `--no-renames` so a `.js` → `.md` rename lists the deleted `.js` and stays full.
- Delivery read from the checked-out `STACK.md` of the PR head: a PR changing `STACK.md` is never light, so the PR cannot grant itself the light path.
- Docs PR: `prIssue` would close the card's issue — a red report must never reach fix/recette/close-issue.
- `stillGreen` erroring is never read as « green » (rethrow `isRateLimited` / `isGitHubDown`).

### Task 1: `scripts/lib/mix.mjs` (+ `test/mix.test.mjs`)
**Produces:** `isTextFile(path) => boolean`, `textOnly(paths) => boolean`.
- [ ] Failing tests: `README.md`, `docs/a/b.markdown`, `docs/img/x.PNG`, `docs/x.svg` → text; `STACK.md`, `sub/STACK.md`, `img/x.png` (outside docs), `factory.config.json`, `a.mdx`, `src/x.js` → not; `textOnly([])`, `textOnly(null)` → false; one non-text path → false.
- [ ] Implement (case-insensitive extensions). Commit.

### Task 2: `scripts/checks.mjs` (+ `test/checks.test.mjs`)
**Produces:** `changedFiles(dir, base, head) => string[] | null`, `lightChecks({ full, config, delivery, changed }) => boolean`, `planChecks(enabled, pkg, { commands, full, light })`.
- [ ] Failing tests: temp git repo — `changedFiles` lists paths with `-z` (name with a space), returns null without base or on an unknown ref. `lightChecks` true only for approval + text-only + not full; false for auto delivery, `STACK.md`, null list, `full`. `planChecks(..., { light: true })` keeps only `test` (or `commands.quick` when set) plus the extra checks; no typecheck/lint/build/a11y/e2e.
- [ ] Implement: `git diff --name-only --no-renames -z base head` (spawnSync, cwd dir); delivery via `deliveryOf` (`panel/stack.mjs`) on the checkout's `STACK.md` (missing → null). In `main()`, `output('light=true')` and a summary line « Contrôles allégés : seulement du texte a changé » when light. Commit.

### Task 3: workflow + relay reading (`.github/workflows/relay.yml`, `scripts/relay.mjs`, `scripts/relay/events.mjs`)
- [ ] Failing tests (fake gh, relay-flaky style): `relay.report({ …, light: true })` → « Fabrication » comment holds the line once; a second report updates it in place, no duplicate; `light: false` → no line.
- [ ] relay.yml: checks job output `light: ${{ steps.run.outputs.light }}`, report step `--light "$LIGHT"` via `env:`; relay.mjs `light: arg('light') === 'true'`; `reportStep` passes `light` to `fabrication(prNumber, pr, { captures, prFiles, light })`. Commit.

### Task 4: docs PRs through the checks (`scripts/relay/delivery.mjs`, `scripts/relay/events.mjs`)
- [ ] Failing tests in `test/relay.test.mjs`, `test/relay-trust.test.mjs`, `test/relay-release-events.test.mjs`: a docs PR now gets label `factory:checks` + dispatch `{ checksFor }`; head already green (`stillGreen`) or checks stage off → merged as before; green report on a docs PR → merged through `mergeDocsPr`, card issue left open; red report → one message on the PR, no fix/recette/close-issue; each GitHub call failing once (relay-chaos) still ends right.
- [ ] Implement: `mergeDocsPr` checks stage + `stillGreen` before merging, else label + dispatch; `reportStep` detects `claude/docs-<n>` first and branches before `prIssue`. Commit.

### Task 5: changelog, engine size, verify
- [ ] CHANGELOG entry (glossary/ADR already in #920: « Modification texte seulement »).
- [ ] `npm test`, `npm run test:a11y`, `npm run test:e2e` with `set -o pipefail` on the final tree.
- [ ] PR body: « Ajouts / retraits / effet sur la durée » from `node scripts/engine-size.mjs --base origin/main`, duration effect written; `<!-- factory-engine-grows -->` if a setting or mechanism is net added.

## Final review follow-ups (done)

- [x] `textOnly` ignores the factory's own files (the run journal every build commits) as long as one text file changed.
- [x] `mergeDocsPr(n, { green: sha })` merges only the head its green checks saw.
- [x] The stuck detector (`cardsOf`) skips docs PRs; `unstickConflicts` leaves a conflicting docs PR with a comment, no agent.
- [x] A failed docs merge removes `factory:checks`; a rate limit or outage is rethrown and replayed.
