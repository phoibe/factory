# Public-project notice in the Agent tab — Implementation Plan (issue #870)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** on a public project, one discreet line above the Agent composer says conversations and sent images are visible to everyone; none on a private project.
**Architecture:** a pure `publicNotice(repo)` in panel/chat.mjs gives the text (or `null` when `repo.private === true`); `resetChat()` fills and shows/hides `#chat-public` for the project on screen. Unknown visibility counts as public.
**Tech Stack:** vanilla ES modules, CSS, `node:test`, Playwright e2e (`e2e/fixture.mjs` `withPanel`, `publicRepos` option).

## Global Constraints
- Exact copy: « Projet public : ces conversations et les images envoyées sont visibles par tout le monde. »
- Fits 320–390 px wide: no horizontal page scroll, line not cut (CLAUDE.md phone rule).
- Engine-line ceiling (`engine-ceiling.json`) not exceeded: no `--write`; pay for new CSS lines by removing six redundant `…[hidden] { display: none; }` rules (`.chat-tools`, `.pending-images`, `.badge`, `.gauges`, `.gauge-reset`/`.gauge-age`), already covered by the global `[hidden] { display: none !important; }`.
- New rule in CLAUDE.md « Pièges connus », held by a test that fails before the fix.

## Review Focus
- Switching from a public to a private project hides the line (e2e test 3, Task 2).
- `repo.private` missing (visibility unknown) shows the line (unit assertion, Task 1).
- Line plus pending images: a single top border, no double line (`.chat-public:not([hidden]) + .pending-images`, `~ .composer`).

### Task 1: `publicNotice` and the CLAUDE.md rule
**Files:** Modify `panel/chat.mjs` (next to `CONTINUE_SAID`), `CLAUDE.md`; Test `test/panel-chat.test.mjs`
**Produces:** `export const publicNotice = (repo) => string | null`
- [ ] Write test `issue #870: the Agent tab of a public project says its conversations and images are public, never a private one`: `publicNotice({ private: false })` and `publicNotice({})` match `/public/i`; `publicNotice({ private: true }) === null`.
- [ ] Run `node --test test/panel-chat.test.mjs` → FAIL (`publicNotice` is not a function).
- [ ] Implement `publicNotice` with the exact copy; add the « Pièges connus » rule (held by this test and e2e/agent-public.e2e.mjs, Cas : #870).
- [ ] Re-run → PASS.

### Task 2: show the line in the Agent tab
**Files:** Modify `panel/index.html` (`<p id="chat-public" class="chat-public" hidden>` before `#chat-pending`), `panel/screen-chat.mjs` (`resetChat`, import `publicNotice`), `panel/style.css`; Test `e2e/agent-public.e2e.mjs`
**Consumes:** `publicNotice(app.current.repo)`
- [ ] Write e2e: public `o/r` → `#chat-public` visible, matches `/public/i`, bottom ≤ `#chat-form` top; private → not visible; public → private switch → hidden; at 320 and 390 px → line not cut, `scrollWidth <= innerWidth`.
- [ ] Run `node --test e2e/agent-public.e2e.mjs` → FAIL (no `#chat-public`).
- [ ] In `resetChat()`: set text to `publicNotice(...) || ''`, `hidden` when empty. CSS `.chat-public` (muted, .8125rem, top border, `overflow-wrap: anywhere`), add it to both `padding-inline` rules; remove the six redundant `[hidden]` rules.
- [ ] Re-run e2e + `npm test` (incl. test/phone-widths.test.mjs) → PASS; `node scripts/engine-size.mjs --base origin/main` → under ceiling.
