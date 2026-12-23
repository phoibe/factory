# Secret search on added lines (issue #902) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** every PR of every followed project gets a « Recherche de secrets » check on the lines it adds; a find turns the checks red and the card names file + line, never the secret.
**Architecture:** a pure parser `scripts/lib/secrets.mjs` reads `git diff -U0`; `scripts/checks.mjs` runs it before any project code, prints `::error::file:line`, writes a fixed-form job output; the relay reads that output strictly and writes the advice in the CHECKS_FAILED comment.
**Tech Stack:** Node (`node:test`), GitHub Actions. **Spec:** issue #902 (save it with `.factory/scripts/specs.mjs`).

## Global Constraints
- Only ADDED lines are scanned; a line holding `factory-not-a-secret` is skipped. The secret text never reaches a log, an output or a card.
- Advice: public (or unknown) project « changez cette clé ou ce mot de passe » ; private « retirez-la du code ».
- Switch `checks.secrets` (default `true`); sensitive projects' full scan unchanged.
- Pièges connus: project text in a card goes through `plainField`; a code job's outputs are fixed-form data; tests with `npm test` only; test files never hold a literal token (build fakes by concatenation, e.g. `'gh' + 'p_' + 'A'.repeat(36)`).

## Review Focus
- Renamed/binary files and `+++ /dev/null`: no crash, no find on deleted files; line numbers follow each `@@ -a,b +c,d @@` hunk.
- Placeholders (`password = "changeme"`, `"${API_KEY}"`, `"xxxxxxxx"`, `process.env.X`) are not finds.
- `--base` missing or unknown ref: check `skipped`, never red, never a crash.
- A secret find alongside a retryable red check: the relance keeps it red (`retryable` needs `run`, the secrets result has none).
- Forged output (`[{"file":"<!-- factory-x -->","line":-1}]`, 500 items, non-JSON): dropped or capped at 20, file plain.

### Task 1: `scripts/lib/secrets.mjs` + `test/secrets.test.mjs`
**Produces:** `findSecrets(diffText: string) => Array<{file: string, line: number, kind: string}>`, `NOT_A_SECRET = 'factory-not-a-secret'`.
- [ ] Failing tests, one per kind (private key header, `AKIA`/`ASIA`, `ghp_`/`github_pat_`, `xox[abp]-`, `sk_live_`, `AIza`, `sk-ant-`/`sk-proj-`, `https://user:pass@host`, generic `password|secret|api_key|token = "…8+ chars…"`), each asserting `{file, line}` from a two-hunk diff; marker line → `[]`; removed/context lines → `[]`; placeholders → `[]`; result JSON never contains the fake token.
- [ ] Implement: track file from `+++ b/`, line from `@@ … +c` hunk header, scan only `+` lines (not `+++`). Run `npm test -- test/secrets.test.mjs` → PASS. Commit.

### Task 2: check in `scripts/checks.mjs` (+ `test/checks.test.mjs`)
**Produces:** `secretsResult(dir, base, head) => {label: 'Recherche de secrets', status: 'pass'|'fail'|'skipped', note, found: [{file,line}]}`.
- [ ] Failing tests in a temp git repo: added fake token → `fail` with file/line; marker → `pass`; no base → `skipped`; stdout/GITHUB_OUTPUT never contain the token; `retryable([result])` is `[]`.
- [ ] Implement with `git diff --no-ext-diff --no-textconv -U0 base head` (spawnSync, cwd dir). In `main()`, run it when `config.checks.secrets && opt('--base')`, right after config is resolved and BEFORE `npm ci`; `::error::Recherche de secrets : <file> ligne <n>` per find; `output('secrets=' + toJobOutput(JSON.stringify(found)))`; add the result to the results list (next to `claudeMd`). Commit.

### Task 3: workflow + relay reading (`.github/workflows/relay.yml`, `scripts/relay.mjs`)
**Produces:** `readSecrets(value: string) => Array<{file: string, line: number}>` (exported, beside `readFlaky`).
- [ ] Failing tests (relay-flaky style): forged/oversized/non-JSON values; `file` through `plainField`, sliced to 200; `line` positive integer else item dropped; max 20.
- [ ] relay.yml checks job outputs (~line 418): `secrets: ${{ steps.run.outputs.secrets }}`; report step env `SECRETS: ${{ needs.checks.outputs.secrets }}` and `--secrets "$SECRETS"` (~line 566); relay.mjs passes `secrets: readSecrets(arg('secrets'))` to `relay.report`. Commit.

### Task 4: card message in `scripts/relay/events.mjs` `reportStep` (+ test in `test/relay-flaky.test.mjs` style, fake gh)
- [ ] Failing tests: `relay.report({result:'failure', …, secrets:[{file:'src/a.js',line:3}]})` → CHECKS_FAILED comment names `src/a.js` line 3 and « changez cette clé ou ce mot de passe » when `getRepo()` returns `private:false` or fails/null; « retirez-la du code » when `private:true`; names the false-alarm path (`factory-not-a-secret` on the line + reason in the PR summary).
- [ ] Implement in the `next === 'fix'` branch (~line 882): add the sentence to `what` only when `secrets.length`; `getRepo()` errors pass through `isRateLimited`/`isGitHubDown` first, other errors → public advice. Commit.

### Task 5: settings, agent stage, docs
- [ ] `schema/factory.config.schema.json` + `defaults/factory.config.json` (`"secrets": true`), `panel/screen-rules.mjs` `CHECKS` entry « Recherche de secrets »; `agent/stages/fix-checks.md`: remove a real secret; false alarm → marker comment on that line + reason in the PR summary.
- [ ] `npm test`, `npm run test:a11y`, `npm run test:e2e` (panel touched) with `set -o pipefail`; `node scripts/engine-size.mjs --write`; PR body has the engine-size section and `<!-- factory-engine-grows -->`. Commit.
