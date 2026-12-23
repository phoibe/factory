# Nightly vulnerability watch (issue #904) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** every night, one « Sécurité : … » idea per followed project hit by a high/critical runtime vulnerability (Dependabot alerts); the per-PR `audit` check is removed.

**Architecture:** `.github/workflows/vulns.yml` runs `node scripts/vulns.mjs` with the owner's key `FACTORY_RUNNERS_TOKEN`. `checkVulns({ keyApi, clientFor, log })` lists the owner's repos (`keyClient(token).repos()` of scripts/runners.mjs), keeps factory projects, reads their alerts and opens/updates one idea per project, remembered by the hidden note `<!-- factory-vulns GHSA-… -->`.

**Tech Stack:** Node 22 (`node:test`), GitHub REST, GitHub Actions. **Spec:** issue #904 (`node .factory/scripts/specs.mjs save 904`).

## Global Constraints

- The idea: body starts with `<!-- factory-agent -->`, labels `[factory:feature]` only (so `isIdea` of scripts/lib/labels.mjs, never started by the relay); title « Sécurité : N bibliothèque(s) vulnérable(s) »; one line per alert: package, « élevée »/« critique », `first_patched_version` or « pas encore de correction », alert `html_url`; last sentence « Gardez-la pour que la factory mette ces bibliothèques à jour. » Every project/advisory text through `plainField` (scripts/relay/shared.mjs).
- Logs are public: a project only as `repoKey(String(repo.id))` (scripts/lib/runners.mjs), errors only as HTTP status; no project name in code, tests, commits.
- Every list read on all pages until an empty page or no `next` link (test/github-lists.test.mjs).
- Workflow: cron `'37 2 * * *'` + `workflow_dispatch`, `ubuntu-24.04`, `permissions: contents: read`, `persist-credentials: false`, actions pinned to runners.yml's SHAs with `# v4`, `concurrency: factory-vulns`, `timeout-minutes: 15`. No key → log and exit 0.

## Review Focus

- Alerts endpoint answers 403 (alerts off / key lacks Dependabot read) → project skipped, nothing closed or opened; test « alerts read fails ».
- Same advisory on two packages, or alert listed twice across pages → one line per alert, ids de-duplicated in the note; test « several alerts grouped ».
- Waiting idea the owner kept meanwhile (`factory:kept`) → counts as known, a fresh id opens a new idea; test « kept idea is not updated ».
- Rate limit mid-run → whole run stops (throws), nothing half-written for the next project; test « rate limit stops the run ».
- An outsider's issue (or a PR) carrying the note is ignored; test « outsider issue ignored ».

---

### Task 1: `scripts/vulns.mjs` (TDD)

**Files:** Create `scripts/vulns.mjs`, `test/vulns.test.mjs`.
**Interfaces:** Consumes `keyClient`, `github()` client (`request(method, path, body)`, `paginate(path)` following Link), `trustedAuthor(item, owner)`, `plainField`, `repoKey`. Produces `checkVulns({ keyApi, clientFor, log }) → Promise<{ opened: number, updated: number, skipped: number }>`; `clientFor(fullName)` returns a client for that repo.

- [ ] **Step 1: Write failing tests** with a fake client recording calls: opens one issue grouping two alerts (body starts `<!-- factory-agent -->`, labels `['factory:feature']`, note lists both GHSA ids); the alerts path asserts `state=open&severity=high,critical&scope=runtime&per_page=100`; waiting idea → `PATCH`, no `POST`; closed idea with same id → no write; closed idea + new id → `POST`; alerts read 5xx/403 → no write; outsider issue with the note ignored; no `factory.config.json` → skipped, alerts never read; kept idea not updated; rate limit throws; every `log` line free of the repo name; vulnerability-alerts 404 → `PUT` tried, its refusal only logged.
- [ ] **Step 2:** `npm test -- test/vulns.test.mjs` → FAIL (module missing).
- [ ] **Step 3: Implement.** Per repo: `GET contents/factory.config.json` (null → skip); `GET /vulnerability-alerts` (404 → `PUT`, refusal logged); paginate alerts (failure → skip, `isRateLimited` → rethrow); paginate `issues?state=all&creator=<owner>`, keep non-PR, `trustedAuthor`, note present; `known` = note ids of all except the waiting one (open, no `factory:kept`); `fresh` = alert ids ∖ known; none → nothing; waiting → `PATCH` body (alerts not known elsewhere, note = old ids ∪ listed); else `POST`. CLI entry like runners.mjs: no `FACTORY_RUNNERS_TOKEN` → log, exit 0.
- [ ] **Step 4:** `npm test -- test/vulns.test.mjs test/github-lists.test.mjs test/no-project-names.test.mjs` → PASS. Commit.

### Task 2: Workflow `.github/workflows/vulns.yml` (« Veille de nuit des failles »)

- [ ] Write it per Global Constraints; env `FACTORY_RUNNERS_TOKEN: ${{ secrets.FACTORY_RUNNERS_TOKEN }}` on the run step only.
- [ ] `npm test -- test/workflow-pins.test.mjs test/workflow-test-scope.test.mjs test/job-families.test.mjs` → PASS. Commit.

### Task 3: Remove the `audit` check

**Files:** `scripts/checks.mjs` (CHECKS line 32, `replaced` filter line 45, DOWNLOADS line 98, special case ~190), `defaults/factory.config.json:29`, `schema/factory.config.schema.json:42`, `panel/screen-rules.mjs:32`, `README.md:23`; tests `test/checks.test.mjs` (lines 5, 45 → use `install`, 67, 97, 123-132), `test/config.test.mjs:121`, `test/checks-retry.test.mjs:51`; `grep -rn "audit" test/` for the rest.

- [ ] Add to test/config.test.mjs: an old config with `"checks": { "audit": true }` still resolves (no error, no `audit` key used). Run → passes or fails as the schema dictates; fix schema only if it rejects unknown keys.
- [ ] Remove `audit` everywhere listed; `npm test` and `npm run test:a11y` (panel touched) → PASS. Commit.

### Task 4: Docs

- [ ] `docs/serveur-de-dev.md` key permissions: add « Dependabot alerts : Read-only », « Issues : Read and write »; one click for all projects at https://github.com/settings/security_analysis; Administration stays read-only on purpose (write could delete projects). Commit; `npm test` and `npm run test:e2e` on the final tree.
