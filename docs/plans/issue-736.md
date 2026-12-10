# Le lien du téléphone ne transporte plus aucun jeton (#736) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (medium request: one `code` agent runs the whole plan in one go). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the « Sur mon téléphone » link and QR code open the dashboard with a non-secret « this is a phone » mark and nothing else; the phone gets its own 90-day token; old links carrying a token are wiped and refused.

**Architecture:** three pure functions in `panel/lib.mjs` decide everything (`phoneLink`, `linkKind`, `tokenCreateUrl`). `panel/common.mjs` reads the address once at load: it classifies the fragment, remembers the phone mark in `localStorage` (`factory.phone`), wipes the fragment, and never reads a token from it. `panel/screen-login.mjs` dresses the login screen (phone sentence, creation link, old-link message). No new module-level memory.

**Tech Stack:** plain JavaScript (Node 22 + browser modules), no dependency, `node --test`, Playwright e2e.

**Spec:** issue #736 (the criteria are copied below); decision `docs/adr/0055-le-lien-du-telephone-ne-transporte-aucun-jeton.md`; glossary « Jeton du téléphone », « Lien du téléphone », « Ancien lien » (`GLOSSARY.md`, already written).

## Global Constraints

- Phone mark: the fragment `#telephone`, exactly. The link is `<page address without fragment>#telephone`.
- Remembered under the `localStorage` key `factory.phone` = `'1'`, read and written through `store` of `panel/common.mjs` only (already try/catch). It survives « Se déconnecter » and a refused token: add it to `KEPT_KEYS` in `panel/lib.mjs`. It is not module memory, so nothing goes in `SURVIVES`; do not add any `let`, `Map`, `Set` or mutated object at module level (test/panel-session.test.mjs).
- Fixed texts (exact, match them exactly in tests):
  - old link: `Ce lien n'est plus accepté : connectez-vous avec un jeton.`
  - QR window: `Ce code ne contient aucun jeton. Sur votre téléphone, vous créerez un jeton réservé au téléphone.`
- Text chosen here (not fixed by the spec: tests match `/téléphone/` and `/90 jours/` only): `Ce téléphone a besoin de son propre jeton : créez-le ici, il sera valable 90 jours.`
- Phone token: `expires_in=90`, name containing `téléphone`; computer token unchanged (`name=factory panneau`, `expires_in=365`). Same five permissions for both: `contents`, `issues`, `pull_requests`, `actions`, `workflows`, all `write`.
- A token found in a link is never stored, never put in `app`, never sent anywhere. The question « Changer de compte GitHub ? » disappears (dialog, CSS, code, tests).
- Tests: `npm test` or `node --test test/<file>` (never a bare `node --test`). e2e: `CHROMIUM_PATH=/opt/pw-browsers/chromium timeout 300 node --test e2e/<file>`. No fixed sleeps: `waitFor`, `waitForFunction`. e2e test names in French, with the criterion's words.
- Phone layouts hold from 320 to 390 px (no sideways scroll, no cut text): through `SCREENS` of `e2e/phone-widths.e2e.mjs`.
- Owner-facing text in French; code, comments, commits in English. Commit with `git add <files> .factory/journal` (never `git add -A`). Do not edit `.factory/` nor `.claude/skills/`.

## Review Focus

1. A malformed old link (`#jeton=abc&x=1`, `#jeton=`, `#lecture=abc`, `#jeton=a b`): the old strict pattern let it through untouched, so the token stayed in the address bar. `linkKind` must be loose: wiped and refused all the same. → Task 1 test.
2. An old link whose token is the very one this browser already holds: stays connected, same message, nothing rewritten in storage. → Task 2 test.
3. `localStorage` refused (private mode): the mark cannot be remembered; the page must still load and wipe the fragment, and it falls back to the computer login without an error (showing the phone login for that single page load is not required). → Task 2 test (a `localStorage` whose `setItem` throws).
4. The phone token renewed after 90 days: GitHub refuses a second token with a name already taken (the expired one is still listed). The phone names carry the day's date. → Task 1 test. Same for the read token created on the phone, whose name would otherwise collide with the computer's. → Task 3 test.
5. Known and accepted, say it in the PR text for the owner: « Copier le lien » pasted in the computer's own browser marks that computer as a phone (its next login offers 90 days). Nothing unmarks a device; an old link never marks one (it may be opened anywhere).

## Files

| File | Change |
|---|---|
| `panel/lib.mjs` | `phoneLink(pageUrl)`, `linkKind(hash)`, `tokenCreateUrl(phone, today)`, `OLD_LINK`; remove `tokenFromHash`, `readTokenFromHash`, `HASH`; `KEPT_KEYS` gains `factory.phone` |
| `panel/common.mjs` | address handling at load; `PHONE_KEY`, `isPhone()`, `oldLink`; remove `keepLink`, `otherLink`, `takeOtherLink` |
| `panel/screen-login.mjs` | `dressLogin()`, `tellOldLink()`; remove `askAboutLink` |
| `panel/app.mjs` | `tellOldLink(); start()…` instead of `askAboutLink().then(start)` |
| `panel/screen-header.mjs` | `phoneLink(location.href)` |
| `panel/chat.mjs`, `panel/screen-chat.mjs` | `readTokenUrl(phone, today)` |
| `panel/index.html`, `panel/style.css` | login: `id="token-create"`, `<p id="login-phone" hidden>`; QR sentence; remove `dialog#link-token` and its CSS |
| `test/phone-link.test.mjs` (new) | holds the new « Pièges connus » rule |
| `test/panel-lib.test.mjs`, `test/panel-read-token.test.mjs`, `test/panel-common.test.mjs`, `test/panel-login.test.mjs` | rewritten cases |
| `e2e/link-token.e2e.mjs` (rewritten), `e2e/read-token.e2e.mjs`, `e2e/phone-widths.e2e.mjs` | journeys |
| `CLAUDE.md`, `PRODUCT.md` | rule replaced, sentence fixed |

---

### Task 1: the three pure functions and the rule's test

**Files:** Modify `panel/lib.mjs:170-181,333`; Create `test/phone-link.test.mjs`; Modify `test/panel-lib.test.mjs:38-44`, `test/panel-read-token.test.mjs:4-20`.

**Interfaces (produces):**
- `export const OLD_LINK = 'Ce lien n\'est plus accepté : connectez-vous avec un jeton.'`
- `export const phoneLink = (pageUrl) => string` — `pageUrl` without its fragment + `#telephone`. One parameter only.
- `export function linkKind(hash) => 'phone' | 'old' | null` — `'phone'` for exactly `#telephone`; `'old'` for any fragment where `jeton=` or `lecture=` follows `#` or `&` (pattern `/[#&](jeton|lecture)=/`), whatever comes after; `null` otherwise (`''`, `undefined`, `#`, `#autre`, `#telephone2`). It returns nothing else: no token ever comes out of it.
- `export function tokenCreateUrl(phone, today = new Date()) => string` — `https://github.com/settings/personal-access-tokens/new` built with `URLSearchParams`: computer → `name=factory panneau`, `expires_in=365`; phone → `name=factory panneau téléphone <YYYY-MM-DD of today>`, `expires_in=90`; both with the five `write` permissions.

- [ ] **Step 1: write `test/phone-link.test.mjs`** (header comment: issue #736, ADR 0055, the rule it holds). Uses `files` and `all` of `test/panel-source.mjs` and `readFileSync` for `panel/index.html`. Tests:
  - `'the phone link carries the dashboard address and the phone mark, never a token'`: `phoneLink('https://x.io/factory/?largeur#old') === 'https://x.io/factory/?largeur#telephone'`; `phoneLink.length === 1`; `phoneLink('https://x.io/', 'github_pat_FULL', 'github_pat_READ')` contains neither `github_pat` nor `jeton` nor `lecture`.
  - `'no code of the panel builds a link with a token, and none reads a token from the address'` (static): `all` and `index.html` do not match `/[#?&](jeton|lecture|token)=\$\{/`; `all` does not contain `tokenFromHash` nor `readTokenFromHash`; every `location.hash` in `files` is in `common.mjs` and each occurrence is `linkKind(location.hash)`; in `screen-header.mjs` the call matches `/phoneLink\(location\.href\)/` and no `phoneLink\([^)]*token/`; `index.html` has no `link-token`. Each `assert` carries a message saying what to do (as test/panel-session.test.mjs does).
  - `'an old link is recognised whatever its shape, and gives no token back'`: `linkKind` is `'old'` for `#jeton=abc`, `#jeton=abc&lecture=def`, `#jeton=abc&x=1`, `#jeton=`, `#lecture=abc`, `#jeton=a b`; `'phone'` for `#telephone`; `null` for `''`, `undefined`, `#`, `#autre`, `#telephone2`.
  - `'a token in the address is never stored nor used'`: load `panel/common.mjs` as `test/panel-common.test.mjs` does (copy its small `page()`/`load()` helpers, ~25 lines) with `hash: '#jeton=SECRETFULL&lecture=SECRETREAD'`, without and with stored tokens; `JSON.stringify([storage, m.app])` contains neither `SECRETFULL` nor `SECRETREAD`; `replaced` is `[[null, '', '/panel/']]`. (Passes after Task 2; write it now.)
- [ ] **Step 2: rewrite the cases of the two lib tests.** `test/panel-lib.test.mjs:38-44` → `'the token creation link: one year on a computer, 90 days and its own dated name on a phone'`: parse both URLs; origin+pathname as above; computer `name` is `factory panneau`, `expires_in` `'365'`; phone `expires_in` `'90'`, `name` matches `/téléphone/` and ends with `2026-12-09` for `today = new Date('2026-12-09T10:00:00Z')`; the permission entries (all params except `name`, `expires_in`) are deep-equal between the two and equal the five `write`. Add `'logging out keeps the phone mark'`: `sessionKeys(['factory.token', 'factory.phone', 'factory.advanced', 'factory.project'])` deep-equals `['factory.token', 'factory.project']`. In `test/panel-read-token.test.mjs` delete the two tests on `phoneLink`/`tokenFromHash` (lines 7-20) and the import of line 4.
- [ ] **Step 3: run, see them fail.** `node --test test/phone-link.test.mjs test/panel-lib.test.mjs test/panel-read-token.test.mjs` → FAIL (`linkKind` / `tokenCreateUrl` not exported, `#jeton=` in the link).
- [ ] **Step 4: implement in `panel/lib.mjs`** per Interfaces; delete `HASH`, `tokenFromHash`, `readTokenFromHash`; add `'factory.phone'` to `KEPT_KEYS` and name it in the comment above.
- [ ] **Step 5: run.** Same command → the lib tests PASS; in `phone-link.test.mjs` only the static test and the `common.mjs` test still fail (Task 2).
- [ ] **Step 6: commit** `feat(panel): phone link without token, phone token link (#736)`.

### Task 2: the address at load, the login screen, the QR window

**Files:** Modify `panel/common.mjs:4,19-41`, `panel/screen-login.mjs`, `panel/app.mjs:17,176`, `panel/screen-header.mjs:395`, `panel/index.html:31-33,144,150-159`, `panel/style.css:217-219`; Test `test/panel-common.test.mjs:34-64`, `test/panel-login.test.mjs`.

**Interfaces:**
- Consumes: `linkKind`, `phoneLink`, `tokenCreateUrl`, `OLD_LINK` (Task 1).
- Produces, in `panel/common.mjs`: `export const PHONE_KEY = 'factory.phone'`; `export const isPhone = () => store.get(PHONE_KEY) === '1'`; `export const oldLink` (boolean `const`: the address held an old link at load). At load, in this order: `const arrived = linkKind(location.hash)`; `'phone'` → `store.set(PHONE_KEY, '1')`; any non-null `arrived` → `history.replaceState(null, '', location.pathname + location.search)`. `app` starts from the stored tokens only.
- Produces, in `panel/screen-login.mjs`: `export function dressLogin()` — `$('token-create').href = tokenCreateUrl(isPhone())` and `$('login-phone').hidden = !isPhone()`; called once at module load. `export function tellOldLink()` — nothing unless `oldLink`; connected (`app.token`) → `toast(OLD_LINK)`; else `$('login-error').textContent = OLD_LINK`.

- [ ] **Step 1: rewrite `test/panel-common.test.mjs:34-64`** (the two link tests) as:
  - `'an old link is wiped from the address bar and connects nobody'`: `hash: '#jeton=abc&lecture=def'`, nothing stored → `m.app.token === null`, `m.app.readToken === null`, `storage` has no `factory.token` nor `factory.chatToken`, `replaced` deep-equals `[[null, '', '/panel/']]`, `m.oldLink === true`, `storage['factory.phone'] === undefined`.
  - `'an old link leaves a signed-in browser with its own tokens'`: stored `mine`/`myread`/`factory.project`, `hash: '#jeton=other&lecture=otherread'` → tokens and project unchanged in `m.app` and `storage`, `m.oldLink === true`; again with `hash: '#jeton=mine'` → same (Review Focus 2); `m.otherLink` and `m.takeOtherLink` are `undefined`.
  - `'the phone mark is remembered, wiped from the address bar, and outlives a sign-out and a refused token'`: `hash: '#telephone'` → `storage['factory.phone'] === '1'`, `m.isPhone() === true`, `replaced` as above, `m.oldLink === false`; then with `stored: { ...signedIn, 'factory.phone': '1' }` and no hash: `m.isPhone()` true, `replaced` empty; after `m.sessionExpired()` and after `m.resetSession({ forget: true })` the key is still `'1'`. Update the expected key lists of the two existing reset tests only if they now hold `factory.phone`.
  - `'a browser that refuses to store still opens the phone link'` (Review Focus 3): a `localStorage` whose `setItem` throws, `hash: '#telephone'` → the import does not throw, `replaced` has one entry, `m.isPhone() === false`.
- [ ] **Step 2: add to `test/panel-login.test.mjs`** (its fake `node` gains `href: ''` and `hidden: false`; `dressLogin`/`tellOldLink` are imported from the module it already loads): `'the login screen of a computer offers a one-year token and says nothing about a phone'` (`$('token-create').href` has `expires_in=365`, `$('login-phone').hidden === true`); `'on a phone it offers a 90-day token of its own'` (set `stored['factory.phone'] = '1'`, call `dressLogin()` → `expires_in=90`, `name` matches `/téléphone/`, `hidden === false`; clean the key after). `tellOldLink` needs `oldLink` true at load, so it is covered by the e2e of Task 4, not here.
- [ ] **Step 3: run, see them fail.** `node --test test/panel-common.test.mjs test/panel-login.test.mjs test/phone-link.test.mjs`.
- [ ] **Step 4: implement.**
  - `panel/common.mjs`: replace lines 19-41 per Interfaces (rewrite the comment: issue #736, ADR 0055; a token in a link is never read). Import `linkKind` instead of the two removed functions; `READ_TOKEN_KEY` import stays (used by `app` and `resetSession`).
  - `panel/screen-login.mjs`: per Interfaces; remove `askAboutLink` and the `otherLink`/`takeOtherLink` imports.
  - `panel/app.mjs:176`: `tellOldLink(); start().catch((err) => toast(errorText(err)));` and the import.
  - `panel/screen-header.mjs:395`: `const link = phoneLink(location.href);` (the same `link` feeds the QR code and « Copier le lien »: keep it one variable).
  - `panel/index.html`: the creation link gets `id="token-create"` and keeps its static computer `href` (it works before the script runs); right after its `<p>`, `<p id="login-phone" class="muted" hidden>` with the chosen sentence; line 144 becomes the fixed QR sentence; delete the whole `<dialog id="link-token">`.
  - `panel/style.css:217-219`: drop `dialog#link-token` from the two selectors and delete the `#link-token .dialog-actions` line.
- [ ] **Step 5: run.** `npm test` → all PASS (test/panel-session.test.mjs included: no new module memory).
- [ ] **Step 6: commit** `feat(panel): old links refused, phone login with its own token (#736)`.

### Task 3: the read token created on the phone

**Files:** Modify `panel/chat.mjs:412`, `panel/screen-chat.mjs:176`; Test `test/panel-read-token.test.mjs`.

**Interfaces:** `export function readTokenUrl(phone, today = new Date()) => string` in `panel/chat.mjs` — computer: exactly `READ_TOKEN_URL` (unchanged, still exported); phone: the same URL with `name=factory discussion lecture téléphone <YYYY-MM-DD>` (same description, `expires_in=365`, `contents=read`). `screen-chat.mjs:176` → `readTokenUrl(isPhone())` (`isPhone` from `./common.mjs`).

- [ ] **Step 1: failing test** `'on a phone the read token gets its own dated name, with the same read-only right'`: `readTokenUrl(false) === READ_TOKEN_URL`; for the phone, `name` matches `/téléphone/` and ends with the date given, and every other parameter equals `READ_TOKEN_URL`'s.
- [ ] **Step 2:** `node --test test/panel-read-token.test.mjs` → FAIL, implement, → PASS.
- [ ] **Step 3: commit** `feat(panel): the phone's read token has its own name (#736)`.

### Task 4: journeys in the browser

**Files:** Rewrite `e2e/link-token.e2e.mjs`; Modify `e2e/read-token.e2e.mjs:175-194`, `e2e/phone-widths.e2e.mjs:53`.

The fixture (`e2e/fixture.mjs`): `token: false` opens signed out; otherwise an init script stores `factory.token = 'test'` at **every** page load, and `readToken` stores `github_pat_lecture` once. Going from `url` to `url#telephone` is a fragment change only, the page does not reload: go through `about:blank` first (as read-token.e2e.mjs does) or `page.reload()`.

- [ ] **Step 1: rewrite `e2e/link-token.e2e.mjs`** (header: issue #736, ADR 0055). Helpers: `stored(page)` as today; `createLink = (page) => new URL(await page.getByRole('link', { name: /Créer le jeton sur GitHub/ }).getAttribute('href'))`; `apiCalls(page)` collecting, from `page.on('request')`, the `authorization` header of every request (to assert none contains the link's token). Tests:
  1. `'« Copier le lien » donne l\'adresse du tableau de bord avec la marque du téléphone, sans aucun jeton'` — `withPanel({ readToken: true })`, grant clipboard, open « Sur mon téléphone », the dialog shows the fixed QR sentence (`getByText(…, { exact: true })`), copy; the link's `hash === '#telephone'`, its origin+pathname+search equal `url`'s, and it contains neither `test` after the `#`, nor `jeton`, nor `lecture`, nor `github_pat`.
  2. `'en ouvrant ce lien, mon téléphone me demande son propre jeton, valable 90 jours'` — `token: false`; `about:blank` then `${url}#telephone`; `#login` visible, `#login-phone` visible and matching `/téléphone/`, address fragment empty (`waitForFunction(() => location.hash === '')`), `expires_in === '90'`, `name` matches `/téléphone/`, the permission params equal the five `write`; `page.reload()` → still `'90'` (remembered).
  3. `'sans ce lien, l\'ordinateur garde sa connexion d\'un an'` — `token: false`, `goto(url)` → `expires_in === '365'`, `name === 'factory panneau'`, `#login-phone` hidden.
  4. `'un ancien lien ne connecte plus : le jeton disparaît de la barre d\'adresse et je dois me connecter'` — `token: false`, `${url}#jeton=autre&lecture=autrelecture` → `#login-error` has exactly `OLD_LINK`'s text, fragment empty, `stored(page)` is `[null, null]`, no request carried `autre`.
  5. `'déjà connecté, un ancien lien me laisse connecté avec mon jeton et me le dit'` — `readToken: true`, same old link → `#project-view` shown, `#toast` shows the exact message (`getByText(…, { exact: true }).waitFor()`), `stored(page)` is `['test', 'github_pat_lecture']`, no dialog named « Changer de compte GitHub ? » exists (`count() === 0`), no request carried `autre`.
  6. `'après « Se déconnecter », mon téléphone propose toujours un jeton de 90 jours'` — signed in, `about:blank` then `${url}#telephone`, « Plus » if needed then « Se déconnecter » (a 390 px viewport folds it in the menu: use a desktop viewport to keep it one click) → login shows `expires_in === '90'`.
- [ ] **Step 2: `e2e/read-token.e2e.mjs:175`** — rename to `'sur le téléphone, je crée aussi un jeton de lecture, puis la discussion marche'`: copy the link, `localStorage.clear()`, `about:blank`, open the link (the init script signs `test` in again; the read token is gone) → Agent tab shows the card, its creation link's `name` matches `/téléphone/` and `contents === 'read'`; `paste(page, 'github_pat_lecture')`; send « Salut »; the answer shows; `chatCalls` tokens are `['Bearer github_pat_lecture']`.
- [ ] **Step 3: `e2e/phone-widths.e2e.mjs`** — in `SCREENS`: the « Connexion » entry first removes `factory.phone` and reloads; add `{ name: 'Connexion sur un téléphone', files: ['screen-login.mjs'], login: true, open: … }` (`${url}#telephone`, `page.reload()`, wait for `#login-phone` visible) and `{ name: 'Fenêtre « Sur mon téléphone »', files: ['screen-header.mjs'], open: … }` (`home`, then `page.evaluate(() => document.getElementById('phone-open').click())` since the button is hidden under 600 px, wait for `#phone[open] #phone-qr svg`). If a text is cut at 320 px, fix the CSS (wrap), never `data-may-cut`.
- [ ] **Step 4: run.** `CHROMIUM_PATH=/opt/pw-browsers/chromium timeout 300 node --test e2e/link-token.e2e.mjs`, then the same for `e2e/read-token.e2e.mjs`, `e2e/phone-widths.e2e.mjs`, `e2e/build-stamp.e2e.mjs` (unchanged, must still pass), and `CHROMIUM_PATH=/opt/pw-browsers/chromium timeout 300 node --test a11y/panel.a11y.mjs` (the login screen changed). All PASS.
- [ ] **Step 5: commit** `test(e2e): phone link without token, old links refused (#736)`.

### Task 5: the written rule and the product text

**Files:** Modify `CLAUDE.md:28`, `PRODUCT.md:36`.

- [ ] **Step 1: `CLAUDE.md`** — replace the whole `#jeton=…` bullet by:
  `- **Un lien fabriqué par le panneau (code à scanner, « Copier le lien ») ne contient jamais de jeton, et un jeton reçu dans un lien n'est jamais utilisé ni enregistré : le panneau l'efface de la barre d'adresse et demande de se connecter.** Tenue par : les tests test/phone-link.test.mjs et e2e/link-token.e2e.mjs. Cas : #732, #736.`
- [ ] **Step 2: `PRODUCT.md:36`** — replace `créé une fois depuis l'onglet « Agent » (et emporté par le lien du téléphone)` by `créé une fois sur chaque appareil depuis l'onglet « Agent »`, and after the first sentence (`Le jeton GitHub du panneau reste dans le navigateur.`) add: `Le lien du téléphone n'emporte aucun jeton : le téléphone a son propre jeton, valable 90 jours.`
- [ ] **Step 3: check nothing else still describes the old link.** `grep -rn "jeton=\|link-token\|Changer de compte\|emporté par le lien" --include=*.mjs --include=*.html --include=*.css --include=*.md . | grep -v "node_modules\|docs/plans\|docs/adr\|\.impeccable\|GLOSSARY"` → only the old-link fixtures of the tests (`#jeton=…` given as input) remain.
- [ ] **Step 4: full run.** `npm test` → PASS; `npm run lint` and `npm run typecheck` → clean.
- [ ] **Step 5: commit** `docs: a link never carries a token (#736)`.
