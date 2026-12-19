# Sign every tab out when the token leaves the browser — implementation plan

**Goal:** « Se déconnecter » in one tab (or the site's data cleared) signs every open tab of the panel out, and no tab keeps
the session's content in its page.

**Architecture:** a `storage` listener in the login screen reacts to the token's removal; `resetSession` empties every
element marked `data-session` in `panel/index.html`, closes open dialogs and clears the toast.

**Spec:** docs/specs/869-securite-se-deconnecter-dans-un-onglet-deconnecte-aussi-les.md

## Review focus

- A token refused in another tab (resetSession without `forget`) must not wipe the stored project and unsent messages.
- A new sign-in in another tab (token set, not removed) is left to the same-account handler of `screen-chat-key.mjs`.
- An element with fixed content (`#runs` link, `#chat-continue-said`) is never marked: nothing would draw it again.
- A toast may name a card or a project.

### Task 1: the other tabs follow the sign-out

**Files:** `panel/screen-login.mjs`, test `e2e/logout-tabs.e2e.mjs`

- [ ] Failing journeys: two tabs, sign-out in the first → the second shows the login page; `localStorage.clear()` in
  another tab → login with an empty `#login-error` and no further GitHub read.
- [ ] `window.addEventListener('storage', …)`: when signed in and `e.key === null` or (`e.key === TOKEN_KEY` and
  `e.newValue === null`): `resetSession({ forget: !store.get(TOKEN_KEY) && !store.get(PROJECT_KEY) })`, empty
  `#login-error`, `show('login')`.

### Task 2: nothing of the session left in the page

**Files:** `panel/common.mjs` (`resetSession`), `panel/index.html`, `test/panel-common.test.mjs` (fake DOM), same journey file

- [ ] Failing journeys: after sign-out neither page's HTML nor storage holds the project name; a toast naming a card is gone.
- [ ] Mark redrawn containers and project links (`data-session`, `data-session="href"` for a fixed-text link); in
  `resetSession` empty them, drop their `href`, close `dialog[open]`, clear `#toast`.
- [ ] Rule added to « Pièges connus » in `CLAUDE.md`, held by `e2e/logout-tabs.e2e.mjs`.
