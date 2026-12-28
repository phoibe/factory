# Deploy key behind a guard, Docker account accepted, dated copies, fingerprint read on the server (issue #976)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development or superpowers:executing-plans. Steps use `- [ ]`.

**Goal:** on the production server the project's key can only push and read its own repository and read its version file, through a guard; a `docker` account is accepted on that condition; every changed file gets a dated copy first; the host fingerprint is read on the server itself.
**Architecture:** `factory.sh` (owner's computer, owner's access, after « oui ») runs ONE remote script that checks the account, installs or completes the guard and replaces the key line. `dev-server.sh` no longer asks the server anything with the project's key: it probes behaviour. The project names its repository and version file in `deployServer`; contract revision 6 tells the projects.
**Spec:** `node .factory/scripts/thread.mjs 976` (Spec version 1, binding). **Tech:** bash (3.2 on macOS for factory.sh), POSIX sh on production, Node 20 ESM, OpenSSH, real `git` in tests.

## Global Constraints
- Nothing is written on production without « oui »; a failed copy changes nothing; a rerun with nothing to change writes and copies nothing. Root, `sudo`, `wheel|admin|adm|lxd|root|disk|shadow|kmem` and a working `sudo -n true` stay refused (41); only `docker` leaves the list.
- Values that reach a shell on production are pattern-checked first and passed as positional arguments, never pasted into the script text.
- #962 rules stand: first marker of the run only, project code under `env -i`, deploy-account files made by that account, old keys only after a passed dry run and a « oui ».
- No followed project's name (tests: `phoibe/prive`, `phoibe/mon-appli`, `prod.example`, `/srv/mon-appli.git`, `/srv/mon-appli/VERSION`). Vouvoiement. `npm test -- <file>`.
- **Engine size:** ceiling exactly reached (32528 lines, 45 settings). Expected: factory.sh about +95, dev-server.sh +35, config-core +8, contract +6 ⇒ **about +145 lines; settings 45 → 47**. Last step `node scripts/engine-size.mjs --write`; PR has `<!-- factory-engine-grows -->` and waits for « ok ». The spec says « un réglage » : the PR says it counts for 2.
- Glossary entry « Garde-fou de mise en ligne » and ADR 0082 already exist on `origin/claude/docs-976` (one commit over main): **not written here** (they would conflict); this PR only uses that term. No CHANGELOG in this repo.

## Where the leaning design is wrong (decided here)
1. **Path pattern.** One ERE usable as is in the schema, JS and bash: `^(/[A-Za-z0-9_-][A-Za-z0-9._-]*)+$`, 200 characters at most, `repository` ≠ `versionFile`. It gives « no `.`, `..`, `//`, final slash » without a second check, and also refuses any hidden segment (`.ssh`, `.factory`). Both are project-controlled and decide what a key may read: the « oui » screen shows them and the three exact commands allowed.
2. **`sans-serveur` for a missing path is right, but factory.sh must refuse on its own too**: it re-reads address, repository and versionFile from GitHub (one `gh` call, three lines) and adds nothing when one is missing or malformed, whatever the marker said.
3. **Guard arguments, not text.** The remote script is one constant (`PRODUCTION_SCRIPT`, quoted heredoc, no `'` in it); the command is the same string for ssh and for the paste: `sh -c '<script>' factory <id> <key body> <repository> <versionFile> <SHA256 token>`. No value is interpolated, so « no single quote » is testable on a constant.
4. **The remote script says the reason itself, in French** (no apostrophe `'`): in the paste path nobody reads its exit code. factory.sh only maps 255 (could not log in ⇒ paste offer); any other non-zero ⇒ « rien n'a été ajouté », no paste offer (today every failure offers it).
5. **43 proves little against an interception** (an intercepting host answers what it likes); what protects an unknown server is the paste, which the design has. Kept as the spec asks, compared as the `SHA256:…` token of `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` (a stand-in can answer it in tests; no test-only variable in a security check). It runs first, before 41.
6. **44 will be the result on a server whose guard was written by hand**: only our own shape (line 2 `# factory-garde-fou 1`) is recognised, a foreign list format is never guessed. The script then prints the three commands to allow and the key line to add, changes nothing, and the PR tells the owner the first real try will probably end there. Foreign = `~/.factory/garde-fou` without our line, or a `command="…"` of authorized_keys that is not ours and whose text, or whose first word read as a file, holds `git-receive-pack` or `git-upload-pack`. Other forced commands (backups) are ignored.
7. **Probe with a flush packet.** `git-upload-pack` with an empty stdin ends 128 whether the repository exists or not. The probe sends `0000`: 0 = known and present, 128 = known but missing (item for `prepare`), anything else (42 included) = `sans-acces`. A free session (`id -u` ends 0) is `sans-acces` whatever the groups: this is « Docker refused without the guard ».
8. **Old keys: the pinned host file is unreadable by the code account** (deploy account's `.ssh`, 700). Its line (public) is copied by `deploy_as cat` into a `mktemp` file of the code account. Each old key is tried **before** the command is printed: if none is still accepted, nothing is asked. A key stays unless the answer holds « Permission denied » and no « Server accepts key » (a timeout proves nothing).
9. **Revision 6 would go to every project with « Déployer »**; the spec says « ceux qui se mettent en ligne sur un serveur ». A project with a revision-5 card and no `deployServer` keeps that card.
10. Uncovered by the design: writes go guard → list → authorized_keys last (a key never names a missing guard), all copies before the first write; the guard runs `git receive-pack "$repo"` from its list, never a word of `SSH_ORIGINAL_COMMAND`; `factory-prepared` also hashes the two paths; `~` in the key line is kept (expanded by the account's shell).

## Review Focus
- Production account whose shell is `nologin`/`false`: no forced command runs; the « sans accès » item says so instead of looping.
- sshd with another `HostKey` file: 43, nothing added, the message names the command to run by hand.
- Same id relisted with other paths: line replaced, old one in the dated copy, both shown before « oui ».
- Two reruns in the same second: the copy is made with noclobber, never over an earlier one (45).
- The project's own code on production (its hook) runs as the same account and can rewrite its guard: said in the PR as not covered.

---
### Task 1: settings `deployServer.repository` and `deployServer.versionFile`
**Files:** `scripts/lib/config-core.mjs`, `schema/factory.config.schema.json`, `test/config.test.mjs`.
**Produces:** `export const PROD_PATH = '^(/[A-Za-z0-9_-][A-Za-z0-9._-]*)+$'`; `parseDeployServer` keeps both when valid, drops each invalid one with a warning (the address stays).
- [ ] Tests: round trip through `resolveConfig`; `/a/../b`, `/a//b`, `/a/`, `a/b`, `/a/.ssh/x`, 201 characters, equal paths ⇒ dropped; schema has both (same pattern, `maxLength` 200), still optional; the literal pattern is the same in the schema, config-core, dev-server.sh and factory.sh.
- [ ] `npm test -- test/config.test.mjs test/panel-lib.test.mjs`, commit.

### Task 2: the guard and the remote script (factory.sh)
**Files:** `scripts/factory.sh`, `test/factory-sh.test.mjs`, new `test/production-guard.mjs`, `test/fixtures/fake-production/ssh-keygen` (prints `256 SHA256:$FAKE_PROD_FINGERPRINT`).
**Produces:** `PRODUCTION_SCRIPT`; on production `~/.factory/garde-fou` (sh, 700, line 2 `# factory-garde-fou 1`, usage `garde-fou <id>`, exit 42) and `~/.factory/garde-fou.liste` (`<id> <repository> <versionFile>`); key line `restrict,command="~/.factory/garde-fou <id>" ssh-ed25519 <body> factory-ml-<id>`; dated copies `<file>.avant-AAAAMMJJ-HHMMSS`. Exit codes: 43 fingerprint, 41 administrator, 44 foreign guard, 46 repository listed under another id, 45 copy or write failed. Helper `installGuard(dir, { id, key, repository, versionFile, env })` and `through(dir, key, command)` (runs the line's forced command with `SSH_ORIGINAL_COMMAND`), both from the real script read out of factory.sh (`FACTORY_SH_TEST=1`).
- [ ] Guard tests (real script, real git): exact `git-receive-pack '<repository>'`, `git-upload-pack '<repository>'`, `cat <versionFile>` accepted; empty command, `id`, `cat <versionFile> x`, two spaces, another project's repository, `cat` of the other line's file ⇒ 42 and nothing run; a real `git push` (then `git ls-remote`) through `GIT_SSH` passes, to another repository fails.
- [ ] Script tests: first install writes three files; rerun: byte-identical, no copy; old `restrict,pty` line of the key replaced, one line left, other lines and a missing final newline kept; each copy holds the old content; unwritable folder ⇒ 45, authorized_keys untouched; root, `sudo`, `lxd`, working sudo ⇒ 41; `docker` ⇒ 0 and a sentence with « Docker » printed before the first write; other fingerprint ⇒ 43; foreign guard (both forms) ⇒ 44, nothing changed, the three commands printed; other id with the same repository ⇒ 46; `PRODUCTION_SCRIPT` holds no `'`.
- [ ] Implement, `npm test -- test/factory-sh.test.mjs`, commit.

### Task 3: `production_access`, the owner's « oui »
**Files:** `scripts/factory.sh`, `test/factory-sh.test.mjs`, `test/fixtures/fake-gh.sh` (`FAKE_REPOSITORY`, `FAKE_VERSION_FILE`).
- [ ] Unknown host (`ssh-keygen -F` empty): give `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` to run on the server itself, read the pasted answer, take its `SHA256:[A-Za-z0-9+/]{43}`; no match with the token seen from afar ⇒ stop, and that token is never printed before. Known host: as today.
- [ ] Screen before « oui » : server, account, repository, version file, the three commands, the key line, « un compte qui a accès à Docker est accepté, car la clé passe par le garde-fou ». Then one ssh (pinned file, `StrictHostKeyChecking=yes`) with the Task 2 command; 255 ⇒ the two paste lines (`useradd`, `sudo -u <account> -H <same command>`) and Entrée.
- [ ] Tests: the existing ones moved to the new line (l.404, 432, 438, 448: the pasted line run for real gives the same three files); unknown host with a wrong, empty or right paste; a missing `repository` ⇒ no question, nothing added; exit 44 ⇒ no paste offer, no « C'est prêt ».
- [ ] `npm test -- test/factory-sh.test.mjs test/vouvoiement.test.mjs test/key-runners-docs.test.mjs`, commit.

### Task 4: dev-server.sh probes and old keys
**Files:** `scripts/dev-server.sh` (`check_project`, `check_production`, `try_deploy`, `prepare_deploy`, `offer_old_keys`; `ACCOUNT_CHECK` removed), `test/dev-server.test.mjs`, `test/fixtures/fake-dev-server/ssh`.
**Fake ssh:** runs the `command="…"` of the identity's line with `SSH_ORIGINAL_COMMAND`, else the command; `-i` without `-F`; with `-v` prints `debug1: Server accepts key` or `Permission denied (publickey).` (255). `authorize` uses `installGuard`.
**Produces:** `DEPLOY_REPOSITORY`, `DEPLOY_VERSION_FILE` (read after `prepare`, before the old keys); `old_key_accepted <key file>`.
- [ ] Tests: a path missing ⇒ `sans-serveur`, exit 3, « pas encore prêt », no ssh; behind the guard ⇒ `acces` and ready, **with `FAKE_PROD_GROUPS='deploy docker'` too**; old `restrict,pty` line ⇒ `sans-acces`, nothing of the project runs (replaces « a Docker account is refused » ; the root and sudo cases live in Task 2); guard that lists another repository ⇒ `sans-acces`; repository missing ⇒ `acces`, then the item of the failed dry run.
- [ ] Old keys: « oui » ⇒ GitHub DELETE, one command printed (dated copy, lines dropped by exact field, never a substring), Entrée, then per key: denied ⇒ file removed by `factory-runner`; still accepted or no answer ⇒ file and message kept; none accepted from the start ⇒ no command printed; the project's key never sends anything but the two probes.
- [ ] `npm test -- test/dev-server.test.mjs test/vouvoiement.test.mjs`, commit.

### Task 5: contract revision 6
**Files:** `scripts/lib/contract.mjs`, `scripts/relay/contract.mjs`, `test/contract.test.mjs`, `test/relay-contract.test.mjs`, `test/sim/world.mjs:72`, `test/outsider-notes.test.mjs:27`, `e2e/fixture.mjs:392-393`.
- [ ] Owner part: the key only delivers this project; the emergency stop acts on the deploy account. Agent part: `repository` and `versionFile` (absolute, the exact strings the deploy script uses: `git` to `account@host:<repository>`, `ssh account@host cat <versionFile>`); nothing else passes, `deployCheck` included; `prepare` prints the command to paste for the rest, with a dated copy before any production file changes; « no docker group » leaves the address rule; the emergency stop acts on `factory-ml-<number>`.
- [ ] Tests: marker and state 6, `EARLIER_MARKERS[0]` is revision 5; a project at revision 5 with « Déployer » and `deployServer` gets a card, without `deployServer` none (state set to its earlier card).
- [ ] `npm test -- test/contract.test.mjs test/relay-contract.test.mjs test/relay-chaos.test.mjs test/rehearsal.test.mjs test/outsider-notes.test.mjs`, commit.

### Task 6: guide, spec file, ceiling, whole suites
**Files:** `docs/serveur-de-dev.md` (« Préparer la mise en ligne » steps 2, 3, 5 and l.517-523), `docs/specs/` through `node .factory/scripts/specs.mjs save 976` then `index`, `engine-ceiling.json`.
- [ ] `node scripts/engine-size.mjs --write`; `set -o pipefail`, then `npm test`, `npm run test:a11y`, `npm run test:e2e` in full.
- [ ] PR body: the `engine-size.mjs --base origin/main` section (« Durée : inchangée »), `<!-- factory-engine-grows -->`, the spec's points ticked one by one, and what is not done: nothing tried on a real server; a guard written by hand is never completed (44); the account's own code can rewrite its guard; an old key authorised under another production account is only named; the administrator check is made when the key is added, not at each run.
