# Secret chat server address (issue #737) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The chat server's Modal address carries a random 128-bit part known only to the owner's devices, so that no one else can wake the server; devices whose token cannot read it show the « Refaites votre jeton » card and send by the slow path meanwhile.

**Architecture:** The panel draws the key (`crypto.getRandomValues`), stores it twice in the factory repo's `github-pages` environment: an **environment variable** `FACTORY_CHAT_KEY` (what every device reads back with the full token) and an **environment secret** `FACTORY_CHAT_KEY` (what `pages.yml` reads, masked; written with GitHub's sealed box). `pages.yml` deploys the Modal function `web` with `label = chat-<key>` only when the secret holds a valid key (no key → no web endpoint, the rest of the app still deploys), and publishes in `chat-server.json` only a **template** (`https://<ws>--chat-{key}.<region>.modal.run`), never the address. The panel builds the address from template + key; without it, a configured chat sends by the slow path with the usual fallback line.

**Tech Stack:** Browser ES modules without build, Node 22 `node:test`, Playwright e2e (`e2e/fixture.mjs`), GitHub Actions YAML read as text, Python 3.12 + Modal 1.6.3, vendored TweetNaCl 1.0.3 (public domain).

**Spec:** issue #737, spec v1 (thread comment `<!-- factory-spec -->`), `docs/adr/0058-l-adresse-du-serveur-de-discussion-est-secrete-et-rangee-par-le-tableau-de-bord.md`, `GLOSSARY.md` (« Adresse secrète », « Carte « Refaites votre jeton » », « Chemin lent »).

## Risks / open points (read first)

1. **The spec's storage as « Actions variable read by the deploy » cannot be kept secret: changed (recommended design above).** A `vars.*` value placed in a step's `env:` (or anywhere in a step) is printed in clear in the step header of the public log *before* any command runs, so `::add-mask::` comes too late; GitHub documents variables as unmasked. Also a repository variable is visible to any workflow of the repo (an outsider's fork PR that edits a workflow included). Recommendation (implemented below): device copy = **environment variable** of `github-pages` (no workflow ever references it; the environment's branch policy keeps outsider PRs out), workflow copy = **environment secret** of `github-pages` (auto-masked, given only to the `deploy` job on `main`). The panel writes the secret with GitHub's sealed box (`crypto_box_seal`): vendored `tweetnacl` + a small BLAKE2b module, checked against a libsodium-made known answer. Owner impact: none beyond the spec (one token remade per device).
2. **Exact fine-grained rights, unverifiable from the build sandbox (docs.github.com unreachable).** Environment variables are governed by **Environments** (the panel's own write probe already maps `environments/github-pages/variables` → `Environments`); environment secrets by **Secrets** (to confirm). Workflow dispatch needs **Actions: write**, which the panel token already has (`actions=write`). Prefill keys assumed `environments=write&secrets=write`. Mitigation: on any 403 from these routes the panel `console.warn`s GitHub's `x-accepted-github-permissions` header; the builder states in the PR summary that criterion 2 must be checked by eye (both boxes ticked on GitHub's page). If GitHub names them differently, only `TOKEN_RIGHTS` in `panel/chat-key.mjs` and the login link change.
3. **`github-pages` must keep its deployment branch policy (main only)**, or an outsider PR job declaring `environment: github-pages` could read the variable. Builder checks once: `gh api repos/phoibe/factory/environments/github-pages --jq .deployment_branch_policy` is non-null; if null, say so in the PR summary (the owner sets « Selected branches: main »). The panel checks it too (security review): it draws or rewrites the key only when the policy is limited to chosen or protected branches, otherwise it writes nothing and the chat takes the slow path.
4. **Modal label length:** `<workspace>--chat-<32 hex>` must fit in 63 characters (workspace ≤ 24 chars; `phoibe` fits). If Modal ever truncates, the URL no longer contains the key: the workflow then publishes `{"template": null}` and fails the run without printing anything (fail closed: slow path, never a leak).
5. **Keyless deploy with no other function** (#754's wake-up cron is not merged yet): `modal deploy` of an app with no function may fail; the step then runs `modal app stop factory-chat` so the old address dies anyway (spec: « l'ancienne adresse cesse de fonctionner dès la mise en ligne »). #754's function must be defined outside the `if LABEL …` block of `app.py`.
6. **#736 (phone token button) is not merged.** Task 7's test scans every `personal-access-tokens/new?` link of `panel/`: whichever of #736/#737 merges second gets the extra rights forced by the test.
7. **Token swap without sign-out:** reads in flight compare `app.token` to their session and drop their result after the swap; the next refresh redoes them. Accepted; no `resetSession` runs.
8. Spec criteria 7 (old address dead) and 8 (no wake-up on Modal's page) are checked by the owner only; the PR summary gives the old address `https://phoibe--factory-chat-web.us-east.modal.run`.

## Global Constraints

- Run tests with `npm test` (or `node --test test/<file>.test.mjs`, `node --test e2e/<file>.e2e.mjs`), never a bare `node --test`.
- Exact copy (French, from the spec):
  - card title: `Refaites votre jeton pour retrouver la discussion rapide`
  - card sentence: `Votre jeton actuel ne permet pas de lire l'adresse du serveur de discussion, devenue secrète ; en attendant, vos messages partent par le chemin lent (une minute ou plus).`
  - card button: `Créer le nouveau jeton sur GitHub` (+ ` ↗` aria-hidden, like the read-token link); field label `Nouveau jeton`; submit `Enregistrer` (`Vérification…` while checking)
  - other account: `Ce jeton est celui d'un autre compte GitHub : pour changer de compte, utilisez « Se déconnecter ».`
  - missing right: `Ce jeton n'a pas le droit de lire l'adresse du serveur : recréez-le avec le bouton ci-dessus.`
  - refused by GitHub (401): `GitHub refuse ce jeton : copiez-le de nouveau depuis GitHub.` ; GitHub down: `GitHub ne répond pas, réessayez dans un instant.` (existing wording)
  - saved line: `Nouveau jeton enregistré. Vous pouvez supprimer l'ancien sur GitHub.` with « sur GitHub » a link to `https://github.com/settings/personal-access-tokens` (new tab)
  - slow path line: the existing `FALLBACK_SAID` + `SLOW_STEP.sent`, unchanged.
- Names: environment `github-pages`; variable and secret `FACTORY_CHAT_KEY`; key = 32 lowercase hex (`/^[0-9a-f]{32}$/`); Modal label `chat-<key>`; template placeholder `{key}`.
- The full token goes only through `apiUrl` / `API` (rule « jeton seulement vers api.github.com »). The chat server still only ever receives the read token.
- Panel memory: every new module-level state is cleared in its file's `onReset`, or listed in `SURVIVES` with its reason (`test/panel-session.test.mjs`). The key and the address are **never** in `localStorage` and never survive a sign-out.
- Async panel actions keep `const session = app.token` before the first `await` and stop when `app.token !== session` after it.
- Workflows: actions pinned to 40-char sha (no new action needed); `deploy` keeps `runs-on: ubuntu-latest`; `secrets.FACTORY_CHAT_KEY` appears only in the `env:` of pages.yml's « Chat server » step; no workflow references `vars.FACTORY_CHAT_KEY`.
- The card fits phones 320–390 px: no sideways scroll, no cut text (`e2e/phone-widths.e2e.mjs`). DESIGN.md: card = surface, 1 px rule, 14 px corners; secondary button for the GitHub link; at most one primary button on screen.
- Do not edit `.factory/` or `.claude/skills/`.

## Review Focus

1. **Sign-out then another account**: the previous key/address must be gone (no call to the old address, no card state carried). Pinned in Task 6 (e2e « se déconnecter oublie l'adresse secrète »).
2. **Half-done creation** (variable created, secret write or dispatch failed, tab closed): the next session must repair it (secret missing or older than the variable → rewritten + dispatch). Pinned in Task 4.
3. **Rate limit or GitHub 5xx while reading the key** must never show the card (a 403 rate limit is not « no right »). Pinned in Task 4.
4. **Address not deployed yet** (fresh key, deploy running): Modal refuses the unknown host → the message falls back with the usual line, never « Non envoyé ». Pinned in Task 6.
5. **Owner switches project or tab while the key is being created**: creation is account-level and finishes; only a token change stops it. Pinned in Task 4 (session guard) and Task 6.

---

### Task 1: Modal endpoint only under the secret label — parallélisable

**Files:**
- Create: `server/chat/label.py`, `server/chat/test_label.py`
- Modify: `server/chat/app.py`

**Interfaces:**
- Produces: `chat_label(key: str) -> str | None` (`"chat-" + key` when `re.fullmatch(r"[0-9a-f]{32}", key)`, else `None`); `app.py` reads `os.environ.get("FACTORY_CHAT_KEY", "")` at import.

- [ ] **Step 1: Write the failing tests** in `server/chat/test_label.py` (`unittest`): `chat_label("0123456789abcdef0123456789abcdef") == "chat-0123456789abcdef0123456789abcdef"`; `None` for `""`, `None`-like whitespace `" "`, 31 or 33 hex chars, uppercase `"0123456789ABCDEF0123456789ABCDEF"`, and `"../x"`.
- [ ] **Step 2: Run** `npm test -- --test-name-pattern "chat server unit tests"` (runs `python3 -m unittest discover -s server/chat`). Expected: FAIL (no module `label`).
- [ ] **Step 3: Implement** `label.py` (stdlib only). In `app.py`: `LABEL = chat_label(os.environ.get("FACTORY_CHAT_KEY", ""))`; wrap the `web` definition in `if LABEL or not modal.is_local():` and pass `@modal.asgi_app(label=LABEL)`; add `"label"` to `add_local_python_source`. Docstring: the endpoint exists only under the secret label; any future function (#754) goes outside this block.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `git add server/chat .factory/journal && git commit -m "feat(chat-server): web endpoint only under the secret label (#737)"`.

### Task 2: lib — address from template and key — parallélisable

**Files:**
- Modify: `panel/lib.mjs:234-237`
- Test: `test/panel-lib.test.mjs`

**Interfaces:**
- Produces: `chatServerAddress(template: string|null, key: string|null) -> string|null` — null unless `template` contains `{key}` exactly once, `key` matches `/^[0-9a-f]{32}$/`, and the result passes `chatServerUrl`. `chatServerUrl` additionally accepts `http://localhost:<port>/<32 hex>` (dev and e2e template `http://localhost:7777/{key}`).

- [ ] **Step 1: Write the failing test** `chatServerAddress builds the secret address from the published template` : `('https://phoibe--chat-{key}.us-east.modal.run', K)` → `https://phoibe--chat-${K}.us-east.modal.run`; `('http://localhost:7777/{key}', K)` → `http://localhost:7777/${K}`; null for: template null, key null, key `'abc'`, key with uppercase, template without `{key}`, template with `{key}` twice, `'https://evil.example/{key}'`, `'https://x.modal.run.evil.example/{key}'`. Extend the existing `chatServerUrl` test: `http://localhost:8000/` + 32 hex accepted, `http://localhost:8000/x` refused.
- [ ] **Step 2: Run** `node --test test/panel-lib.test.mjs`. Expected: FAIL (`chatServerAddress` not exported).
- [ ] **Step 3: Implement** in `panel/lib.mjs`; update the comment above `chatServerUrl` (the address is no longer published: built from the template).
- [ ] **Step 4: Run** `node --test test/panel-lib.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `git add panel/lib.mjs test/panel-lib.test.mjs .factory/journal && git commit -m "feat(panel): chat server address from template and secret key (#737)"`.

### Task 3: Sealed box for GitHub secrets — parallélisable

**Files:**
- Create: `panel/vendor/nacl-fast.js` (TweetNaCl-js 1.0.3 `nacl-fast.js`, unmodified, public domain; from `https://cdn.jsdelivr.net/npm/tweetnacl@1.0.3/nacl-fast.js` or the npm tarball; check its sha256 against the npm package's), `panel/blake2b.mjs`, `panel/seal.mjs`
- Modify: `STACK.md` (one line: TweetNaCl 1.0.3, vendored, encrypts the chat key for GitHub's secrets)
- Test: `test/panel-seal.test.mjs`

**Interfaces:**
- Produces: `blake2b(input: Uint8Array, outlen: number) -> Uint8Array` (unkeyed, 1–64 bytes); `sealSecret(nacl, publicKeyB64: string, text: string, ephemeralSecret?: Uint8Array) -> string` (base64 of `epk ‖ box(text, nonce = blake2b(epk ‖ pk, 24), pk, esk)`; random ephemeral via `nacl.box.keyPair()` when not given). `nacl` is passed in: the browser gets it with `loadScript(versioned('vendor/nacl-fast.js', BUILD))` → `window.nacl`, Node tests with `createRequire(import.meta.url)('../panel/vendor/nacl-fast.js')`.

- [ ] **Step 1: Write the failing tests:**
  - `blake2b matches Python's hashlib`: `blake2b(utf8('abc'), 24)` = `56a17e38cc371a46b12c32f18e0c61de2a84e9c2555b114e`; `blake2b(empty, 24)` = `ab3b5331a7135ed50d0f182d026e60abdb3646fd51bcf8a3`; bytes 0..63 → `aa054507b4916837a6d2b35b1ce7c525facdb7868ed55a8a`; bytes 0..199 (two blocks) → `e9183c766451ac26ddd03b280b4b6000802b4b7230c78bb3`; `blake2b(utf8('abc'), 64)` = RFC 7693 `ba80a53f981c4d0d6a2797b69f12f6e94c212f14685ac4b74b12bb6fdbffa2d17d87c5392aab792dc252d5de4533cc9518d38aa8dbf1925ab92386edd4009923`.
  - `sealSecret gives what libsodium opens` (vector made with PyNaCl's `SealedBox.decrypt`): recipient public key `B6N8vBQgk8i3VdwbEOhstCY3StFqqFPtC9/AsrhtHHw=` (secret key = bytes 1..32), ephemeral secret = bytes 101..132, text `0123456789abcdef0123456789abcdef` → exactly `VxR2nRFr92Q2rnS8eT0sMK0ZA8WaxSc4BcfiaYtBDDbDjmyspOM21Y8kLSZkfksFEa8RUTcwqjEixVrRqhPblcZcyaCyprWbt6Vxs+TJvZk=`.
  - `sealSecret draws a new ephemeral key each time`: two calls without `ephemeralSecret` differ, both decode to 80 bytes.
- [ ] **Step 2: Run** `node --test test/panel-seal.test.mjs`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** `blake2b.mjs` (RFC 7693, 64-bit words as pairs of 32-bit ints or `BigUint64Array`; no key) and `seal.mjs`.
- [ ] **Step 4: Run** `node --test test/panel-seal.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `git add panel/vendor/nacl-fast.js panel/blake2b.mjs panel/seal.mjs test/panel-seal.test.mjs STACK.md .factory/journal && git commit -m "feat(panel): seal a value for a GitHub secret (#737)"`.

### Task 4: Pure key logic — parallélisable

**Files:**
- Create: `panel/chat-key.mjs`
- Test: `test/panel-chat-key.test.mjs`

**Interfaces:**
- Produces (all pure or I/O-injected, Node-testable):
  - `CHAT_KEY_NAME = 'FACTORY_CHAT_KEY'`, `CHAT_KEY_ENV = 'github-pages'`, `isChatKey(v) -> boolean`, `drawChatKey(random = (a) => crypto.getRandomValues(a)) -> string` (16 bytes → 32 hex).
  - `keyPaths(repo)` → `{ variable, variables: '…/variables?per_page=1', secret, publicKey, create: '…/variables', dispatch: '/repos/<repo>/actions/workflows/pages.yml/dispatches' }` under `/repos/<repo>/environments/github-pages/`.
  - `keyAnswer(status: number, headers, message = '') -> 'ok'|'missing'|'expired'|'no-right'|'down'`: 2xx ok; 401 expired; `status === 0` (network) or `githubBusy(status, headers, message)` (from `chat.mjs`) down; 404 missing; 403 no-right; anything else down.
  - `TOKEN_RIGHTS = 'environments=write&secrets=write'`; `panelTokenUrl(name: string) -> string` = login link params (`contents=write&issues=write&pull_requests=write&actions=write&workflows=write`, `expires_in=365`) + `TOKEN_RIGHTS`, name URL-encoded; `newTokenName(now = new Date()) -> 'factory panneau YYYY-MM-DD'` (local date; differs from the old `factory panneau`).
  - Copy constants from Global Constraints: `KEY_OTHER_ACCOUNT`, `KEY_NO_RIGHT`, `KEY_TOKEN_REFUSED`, `KEY_GITHUB_DOWN`.
  - `async ensureChatKey(io, repo) -> { state: 'ready'|'no-right'|'down'|'expired'|'stopped', key?: string }` (`repo` = `FACTORY_REPO`, passed in so the module stays Node-loadable) where `io = { call(method, path, body?) -> Promise<{ status, headers, data }>` (status 0 on network error), `seal(publicKeyB64, text) -> Promise<string>`, `draw() -> string`, `alive() -> boolean` (session guard: false → return `{ state: 'stopped' }` at once after any await) }`.
  - `async checkNewToken(io, ownerLogin) -> null | message` where `io.call` uses the pasted token.
- Algorithm of `ensureChatKey` (the part tests cannot infer):
  1. GET variable. ok + valid → step 4 with it. ok + invalid → PATCH variable with a fresh `draw()` → step 3. missing → GET `variables` (list): ok → create (step 2); missing/no-right → `no-right`; down → `down`. no-right/down/expired → that state.
  2. Create: GET `publicKey` (no-right/missing → `no-right`), POST `create` `{ name, value: draw() }`: 201 → step 3 with it; 409 → GET variable once more → ready with that value, **no** secret write, **no** dispatch; other → by `keyAnswer`.
  3. Write secret: PUT `secret` `{ encrypted_value: await seal(publicKey.key, key), key_id }`, then POST `dispatch` `{ ref: 'main' }` → `{ state: 'ready', key }`. A failure here still returns ready (the next session repairs, step 4). The panel dispatches only after writing the secret, never otherwise.
  4. Freshness: GET `secret` metadata: missing, or `Date.parse(secret.updated_at) < Date.parse(variable.updated_at)` → step 3 (needs `publicKey`); no-right/down → ignore → ready. Otherwise `{ state: 'ready', key }`.
  On any 403 the function `console.warn`s `headers.get('x-accepted-github-permissions')`.

- [ ] **Step 1: Write the failing tests** with a fake `io` recording calls (`[method, path, body]`):
  - `ensureChatKey reads the existing key` → ready, calls = GET variable, GET secret; no write.
  - `the first device draws the key, stores it twice and redeploys` → POST create with `value` = drawn key, PUT secret with `encrypted_value` from `seal` and `key_id`, POST dispatch `{ref:'main'}`, in that order.
  - `two devices at once: a 409 reads the other device's key` → ready with the other key, no PUT, no dispatch.
  - `a key erased by hand is drawn again` (GET variable 404, list 200) → create + PUT + dispatch.
  - `a token without the right gets no-right` for: variable 403; variable 404 + list 404; variable 404 + list 200 + publicKey 403.
  - `GitHub down or limiting is never no-right`: 500, 502, 429, 0, 403 with `x-ratelimit-remaining: 0`, 403 with message `You have exceeded a secondary rate limit` → `down`.
  - `a stale or missing secret is written again` (secret 404; secret `updated_at` older than variable's) → PUT + dispatch with the same key, no POST create.
  - `a secret that cannot be read is not a problem` (secret 403) → ready, no write.
  - `an invalid stored value is replaced` → PATCH then PUT + dispatch.
  - `ensureChatKey stops after a token change` (`alive()` false after the first call) → `{ state: 'stopped' }`, one call only.
  - `checkNewToken`: `/user` 401 → `KEY_TOKEN_REFUSED`; down → throws; login ≠ owner → `KEY_OTHER_ACCOUNT`; list 403 or publicKey 403 → `KEY_NO_RIGHT`; all 200 → null.
  - `panelTokenUrl carries the new rights and a new name`: `new URL(panelTokenUrl(newTokenName(new Date(2026, 11, 10))))` has `name = 'factory panneau 2026-12-10'`, `environments = 'write'`, `secrets = 'write'`, `actions = 'write'`, `workflows = 'write'`, origin+path `https://github.com/settings/personal-access-tokens/new`.
  - `drawChatKey` with a fixed `random` filling 0xab → `'ab'.repeat(16)`; default output matches `isChatKey`.
- [ ] **Step 2: Run** `node --test test/panel-chat-key.test.mjs`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `panel/chat-key.mjs` (imports only `githubBusy` from `chat.mjs`).
- [ ] **Step 4: Run** `node --test test/panel-chat-key.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `git add panel/chat-key.mjs test/panel-chat-key.test.mjs .factory/journal && git commit -m "feat(panel): read, draw and store the chat server key (#737)"`.

### Task 5: Deploy publishes only the template — séquentielle (après la tâche 2)

**Files:**
- Modify: `.github/workflows/pages.yml` (steps « Chat server » and « Chat server address »)
- Modify: `test/chat-server.test.mjs` (the #642 check test now looks for `chatServerAddress(`)
- Create: `test/chat-key-public.test.mjs`
- Modify: `CLAUDE.md` (« Pièges connus », one rule)

**Interfaces:**
- Consumes: `chatServerAddress` (Task 2) in the check step.
- Produces: `_site/chat-server.json` = `{ "template": "<url with {key}>" }` or `{ "template": null }` (file absent = no Modal secrets, unchanged).

- [ ] **Step 1: Write the failing test** `test/chat-key-public.test.mjs`:
  - `the chat server step never prints nor publishes the address`: extract the « Chat server » step's `run:` block from pages.yml (text slicing, like `test/chat-server.test.mjs`), run it with `bash -e` in a temp dir holding a copy of `server/chat/`, `PATH` = a stub dir first (`pip` no-op; `modal` records its args in `calls.txt` and, on `deploy`, prints `Created web function web => https://ws--chat-$FACTORY_CHAT_KEY.us-east.modal.run`; `python` prints the same URL), env `MODAL_TOKEN_ID`, `MODAL_TOKEN_SECRET`, `CLAUDE_CODE_OAUTH_TOKEN`, `OWNER`, `GITHUB_WORKSPACE`, `FACTORY_CHAT_KEY = 'ab'.repeat(16)`. Assert: exit 0; stdout+stderr contain neither the key nor `modal.run`; `chat-server.json` parses to `{ template: 'https://ws--chat-{key}.us-east.modal.run' }`.
  - `without a key the step deploys no address`: same with `FACTORY_CHAT_KEY=''` and with `'not-a-key'` → `{ template: null }`, `calls.txt` has a `deploy` (or `app stop factory-chat` when the stub's deploy fails — second case with a failing `deploy` stub), output without `modal.run`.
  - `the address check never prints the template`: run the « Chat server address » step's script with a `chat-server.json` whose template is `https://evil.example/{key}` → exit ≠ 0, output without `evil.example`.
  - `the key reaches only the chat server step, as a secret`: in every `.github/workflows/*.yml`, no `vars.FACTORY_CHAT_KEY`; `secrets.FACTORY_CHAT_KEY` appears exactly once, in pages.yml, on an `env:` line of the « Chat server » step (never inside `run:`); `environment:` naming `github-pages` only in pages.yml's `deploy` job.
  - `no Modal address in the published files`: no match of `/[a-z0-9-]+--[a-z0-9-]+(\.[a-z0-9-]+)?\.modal\.run/` in `panel/**`, `defaults/**`, `packs/catalog.json` and the `scripts/lib/*.mjs` that pages.yml publishes.
  - `the rule is in CLAUDE.md`: « Pièges connus » has a line citing `test/chat-key-public.test.mjs` and `#737`.
- [ ] **Step 2: Run** `node --test test/chat-key-public.test.mjs`. Expected: FAIL — today's step echoes `Chat server: $url` and writes `{ "url": … }`; today's check prints the URL.
- [ ] **Step 3: Implement** in the « Chat server » step: `env: FACTORY_CHAT_KEY: ${{ secrets.FACTORY_CHAT_KEY }}`; if the value does not match `^[0-9a-f]{32}$`, `::warning::` (« La clé rangée du serveur de discussion est absente ou illisible : le serveur reste sans adresse. ») and `unset FACTORY_CHAT_KEY`; `modal deploy app.py > /dev/null` (keyless: `|| modal app stop factory-chat`); keyed: `url=$(python -c …get_web_url())`, `template="${url//$FACTORY_CHAT_KEY/\{key\}}"`, require `{key}` present and the key absent, else `::error::` with no value and `template` null (step fails, after writing the file); `printf` the JSON with `"template": "…"` or `null`. No `echo` of `$url`/`$template`. « Chat server address » step: `[ -f … ] || exit 0`; if `template` non-null, `chatServerAddress(template, '0'.repeat(32))` must be non-null, error message without the value. Update the #642 test in `test/chat-server.test.mjs` to look for `chatServerAddress(`. Add to CLAUDE.md « Pièges connus »:
  `- **L'adresse du serveur de discussion (Modal, \`*.modal.run\`) n'est jamais publiée : ni dans le panneau ni dans chat-server.json (seulement le modèle avec \`{key}\`), ni dans un journal d'Actions ; sa partie secrète vit dans le secret \`FACTORY_CHAT_KEY\` de l'environnement \`github-pages\` (lu par le seul déploiement, via \`env:\`) et dans la variable d'environnement du même nom (lue par le seul panneau) ; jamais \`vars.FACTORY_CHAT_KEY\` dans un workflow, car une variable s'affiche en clair dans le journal.** Tenue par : le test test/chat-key-public.test.mjs. Cas : #737.`
- [ ] **Step 4: Run** `npm test`. Expected: PASS (whole suite: workflow pin, job-family and workflow-scope tests included).
- [ ] **Step 5: Commit** `git add .github/workflows/pages.yml test/chat-key-public.test.mjs test/chat-server.test.mjs CLAUDE.md .factory/journal && git commit -m "fix(security): never publish the chat server address (#737)"`.

### Task 6: Panel uses the secret address, slow path meanwhile — séquentielle (après les tâches 2, 3 et 4)

**Files:**
- Create: `panel/screen-chat-key.mjs` (session state + DOM of the card, the card itself comes in Task 7)
- Modify: `panel/app.mjs:133-134` (template instead of url), `panel/screen-chat.mjs`, `panel/index.html` (empty `#chat-key-card` section shell before `#chat`, hidden), `e2e/fixture.mjs`, `test/panel-session.test.mjs` (`SURVIVES` for the template only), `e2e/phone-widths.e2e.mjs` (SCREENS entry, Task 7 fills its state)
- Create: `e2e/chat-key.e2e.mjs`

**Interfaces:**
- Consumes: `chatServerAddress` (Task 2), `sealSecret` (Task 3), `ensureChatKey`, `drawChatKey` (Task 4).
- Produces: `setChatTemplate(json: object|null)` exported by `screen-chat-key.mjs` (replaces `setChatServer` in app.mjs); `provide('chatKey', () => ({ configured: boolean, address: string|null, reading: Promise<void>|null, state }))`; `call('readChatKey')` (starts/returns the in-flight read); screen-chat provides `'chatKeyChanged'` (redraws, re-opens the chat when shown). `configured` = chat-server.json was found; `address` = `state === 'ready' ? chatServerAddress(template, key) : null`.
- Survives a sign-out: `template`, `configured` (public file of the deployment, same for every account) — in `SURVIVES` with that reason. Cleared in `onReset`: key, state, reading promise, retry and template-poll timers, saved line flag.

- [ ] **Step 1: Extend the fixture** (`e2e/fixture.mjs`, documented in its header like the others): option `chatKey = { value: 'ab'.repeat(16), deployed: <value>, right: true, down: false, conflict: null }` used when `chatServer` is set; the secret's metadata is dated after the variable (fresh) unless `secretStale: true`. chat-server.json becomes `{ template: '<CHAT>/{key}' }` (or `{ template: null }` when `deployed` is null). GitHub fake for `phoibe/factory/environments/github-pages/…`: variable GET (404 when `value` null), list, secrets public-key (a fixed X25519 public key), secret metadata, POST variable (201, or 409 then `value = conflict`), PATCH, PUT secret, workflow dispatch — writes recorded in `writes`; 403 on all of them for any token other than `test` and `github_pat_neuf` (Task 7), and for `test` too when `right: false`; `down` → 502. The chat server answers only under `/<deployed>/…`; any other path aborts like an unknown Modal host. `chatCalls[i].url` recorded. Existing journeys pass unchanged with the defaults.
- [ ] **Step 2: Write the failing e2e** `e2e/chat-key.e2e.mjs`:
  - `l'onglet Agent parle au serveur de discussion par son adresse secrète` → `chatCalls[0].url` contains `/abab…ab/chat`; no read of `chat-server.json` gives a `url` field.
  - `premier appareil : l'adresse est tirée au hasard, rangée chez GitHub et la mise en ligne relancée` (`value: null`, `deployed: null`) → writes: POST variable with a 32-hex value, PUT secret with `encrypted_value` decoding to 80 bytes, POST `pages.yml/dispatches`; a message sent meanwhile shows `FALLBACK_SAID` and creates a `factory:question` issue; once the fixture's template appears and `deployed` = the drawn value, the next message goes to the chat server (the panel re-reads chat-server.json every 60 s: pass the time with Playwright's `page.clock`, no test-only hook in the panel).
  - `deux appareils en même temps : une seule adresse est gardée` (`value: null`, `conflict: 'cd'.repeat(16)`) → no PUT secret, no dispatch, chat calls go to `/cdcd…/`.
  - `l'adresse effacée à la main : un nouveau tirage et une nouvelle mise en ligne` (variable 404, list 200) → POST + PUT + dispatch.
  - `GitHub indisponible : pas de carte, le message part par le chemin lent` (`down: true`) → `#chat-key-card` hidden, `FALLBACK_SAID` shown, slow issue created.
  - `adresse pas encore en ligne : le message part par le chemin lent avec la ligne habituelle` (`deployed` ≠ `value`) → no « Non envoyé », `FALLBACK_SAID`.
  - `se déconnecter oublie l'adresse secrète` → sign out, sign in with `github_pat_autre`'s account whose key read is 403 → no chat call to the old address, card state not carried.
- [ ] **Step 3: Run** `node --test e2e/chat-key.e2e.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement:**
  - `screen-chat-key.mjs`: state as above; `readChatKey()` dedupes; `io.call` = `fetch(apiUrl(path), …)` with `app.token` captured before the first await, returns `{ status, headers, data }`, status 0 on network error; `io.seal` lazy-loads `vendor/nacl-fast.js` (reuse/extract `loadScript` from screen-header.mjs into a shared helper only if trivial; else a local copy); `alive = () => app.token === session`. On `down`: retry after 60 s (timer cleared in `onReset`). On `expired`: `sessionExpired()`. On ready with `template === null`: re-fetch `chat-server.json` (`cache: 'no-store'`) every 60 s until a template comes, then `call('chatKeyChanged')`.
  - `screen-chat.mjs`: remove `chat.server` and `setChatServer`; `liveChat()` (= `configured`) replaces every « the live chat exists » use (`readOnly`, `needsReadToken`, `defaultConversation(...)`, index read in `refreshChat`, poll delay, `drawChat` branch, `thinking`, line ~1428, `provide('chatServer')` for the project list); `liveAddress()` replaces network uses (`/health` warm-up, `/chat`). `openChat` and `sendChat` start/await `call('readChatKey')`. `sendChat`: `liveAddress()` → `sendToServer`; else `liveChat()` → new `sendFallback(text, files, again)` that runs the existing fallback branch of `sendToServer` (extract it into one function used by both: `sayInChat(\`${FALLBACK_SAID}. ${SLOW_STEP.sent}\`)` then `sendSlow(…, { fallback })`); else `sendSlow`. `needsReadToken` = `liveAddress() && !app.readToken` (one card at a time: the read-token card only once an address exists).
  - `app.mjs`: `setChatTemplate(server)` with the parsed file or null.
- [ ] **Step 5: Run** `node --test e2e/chat-key.e2e.mjs`, then `npm run test:e2e` (all chat journeys with the new fixture), then `npm test`. Expected: PASS.
- [ ] **Step 6: Commit** `git add panel e2e test .factory/journal && git commit -m "feat(panel): chat by the secret address, slow path meanwhile (#737)"`.

### Task 7: Card « Refaites votre jeton », login link — séquentielle (après la tâche 6)

**Files:**
- Modify: `panel/index.html` (card content; login link gets `&amp;environments=write&amp;secrets=write`), `panel/screen-chat-key.mjs`, `panel/style.css`, `e2e/fixture.mjs` (tokens `github_pat_neuf` = owner `o` with the right, `github_pat_sansdroit` = owner `o` without it; `github_pat_autre` exists), `e2e/phone-widths.e2e.mjs`, `DESIGN.md` (« Issue 460 additions »: one bullet « Carte « Refaites votre jeton » (#737) »)
- Create: `test/panel-token-links.test.mjs`
- Modify: `e2e/chat-key.e2e.mjs`

**Interfaces:**
- Consumes: `checkNewToken`, `panelTokenUrl`, `newTokenName`, copy constants (Task 4); `readChatKey` (Task 6).
- Card markup: `<section id="chat-key-card" class="card chat-key-card" aria-labelledby="chat-key-title" hidden>`: `h2#chat-key-title`, `p` sentence, `a#chat-key-link.button.secondary` (target `_blank`, `rel="noopener"`), `form#chat-key-form` (label `Nouveau jeton`, `input#chat-key-token type=password autocomplete=off autocapitalize=off spellcheck=false placeholder="github_pat_…" aria-describedby="chat-key-error"`, `p#chat-key-error.error role=alert`, `button#chat-key-save type=submit` « Enregistrer »). Saved line: `p#chat-key-saved role=status` above `#chat`, hidden. Shown above the chat frame in the Agent tab; the composer stays usable.

- [ ] **Step 1: Write the failing tests:**
  - `test/panel-token-links.test.mjs` `every full-token link asks for the right to read the chat server address`: every `https://github.com/settings/personal-access-tokens/new?…` in `panel/*.mjs` and `panel/index.html` (HTML-decoded), except `READ_TOKEN_URL`, has `environments=write` and `secrets=write` (and keeps `actions=write`, `workflows=write`).
  - e2e in `e2e/chat-key.e2e.mjs`:
    - `sans le nouveau droit, l'onglet Agent affiche la carte « Refaites votre jeton » et un message reçoit sa réponse par le chemin lent, avec la ligne qui le dit` (`right: false`) — card title visible, composer enabled, `FALLBACK_SAID` shown, slow issue created, no read-token card.
    - `le bouton de la carte ouvre GitHub avec un nom de jeton nouveau et le droit de plus déjà coché` — `#chat-key-link` href: `name` ≠ `factory panneau`, `environments=write`, `secrets=write`.
    - `une fois le nouveau jeton collé, la carte disparaît, la ligne propose de supprimer l'ancien jeton et les réponses reviennent en quelques secondes` — paste `github_pat_neuf`; card hidden; saved line with link `https://github.com/settings/personal-access-tokens`; `localStorage['factory.token'] === 'github_pat_neuf'`; read token, conversation list and an unsent draft unchanged; next message goes to the chat server.
    - `un jeton d'un autre compte collé dans la carte est refusé avec le message prévu` — `github_pat_autre` → `KEY_OTHER_ACCOUNT` in `#chat-key-error`, stored token unchanged.
    - `un jeton collé sans le nouveau droit est refusé avec le message prévu` — `github_pat_sansdroit` → `KEY_NO_RIGHT`.
    - `une seule carte à la fois : la carte du jeton de lecture n'apparaît qu'une fois le nouveau jeton enregistré` (`right: false`, `readToken: false`) — only `#chat-key-card` visible; after `github_pat_neuf`, `#chat-setup` visible.
    - `l'écran de connexion propose le bouton de création du jeton avec le nouveau droit` — `#login a.button` href has both rights.
  - `e2e/phone-widths.e2e.mjs`: SCREENS entry `{ name: 'Carte « Refaites votre jeton »', files: ['screen-chat-key.mjs'], … }` opening Agent with `chatServer` + `chatKey: { right: false }` and waiting for `#chat-key-card` (criterion 4: 320–390 px).
- [ ] **Step 2: Run** `node --test test/panel-token-links.test.mjs` and `node --test e2e/chat-key.e2e.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement:** draw the card when `configured && state === 'no-right'` (hide it otherwise; leave full screen like `drawReadTokenCard`); link href `panelTokenUrl(newTokenName())`; submit: `const session = app.token` before awaiting, `checkNewToken` with the pasted value (owner login = `/user` of the current token, read once per session, cleared in `onReset`), same busy/`aria-invalid`/focus pattern and `nowrap` error splitting as the read-token form (reuse `showReadTokenError`'s logic: move it to a shared helper only if both files need it); on success, if `app.token === session`: `app.token = value; store.set(TOKEN_KEY, value)`, clear field, hide card, show saved line, `readChatKey()` again, `call('chatKeyChanged')`. CSS: `.chat-key-card` margin below 16 px, padding 16 px under 700 px wide, button text may wrap (`white-space: normal`), no fixed widths. DESIGN.md bullet: position (top of Agent tab, above the conversation frame), content, saved line, refusals, one card at a time.
- [ ] **Step 4: Run** `node --test test/panel-token-links.test.mjs`, `node --test e2e/chat-key.e2e.mjs`, `node --test e2e/phone-widths.e2e.mjs`, then `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `git add panel e2e test DESIGN.md .factory/journal && git commit -m "feat(panel): « Refaites votre jeton » card and token links with the new right (#737)"`.

---

## Spec coverage

| Spec point | Task |
| --- | --- |
| Address secret, never on a public page/log/code | 1, 2, 5 |
| Stored where only the owner and the deploy read it, not an outsider's PR | 4 (env variable), 5 (env secret, `env:` only) — Risks 1, 3 |
| Old or invented address wakes nothing; no key → no address, rest continues | 1, 5 — Risk 5 |
| Card, slow path meanwhile, usual line | 6, 7 |
| Paste in card, no sign-out, drafts/read token kept, saved line + link | 7 |
| New token name, extra right prefilled; login + phone (#736) links | 4, 7 — Risk 6 |
| First device draws, stores, redeploys; race; erased key | 4, 6 |
| GitHub down → no card, retry | 4, 6 |
| Other account / no right refusals (exact copy) | 4, 7 |
| One card at a time | 6, 7 |
| 320–390 px | 7 |
| Rule in « Pièges connus » with a test refusing today's code | 5 |
| Criteria 7, 8 | owner, PR summary (Risk 8) |
