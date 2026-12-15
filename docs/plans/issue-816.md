# Issue #816: a private project trusts the same people as a public one

**Goal:** on an organisation's private (or enterprise « interne ») project, a member or collaborator who can only read, and any
outsider, is treated as on a public project: messages left aside by `thread.mjs`, notes stripped by the relay client, by
`eventFromPayload` and by the panel. Trusted = owner, writers checked by `writersOnly` (#738), factory bots. Personal private project:
no change in practice (`askWriter`/`writerCheck` already answer true for `owner.type === 'User'`, no permission question).
**Retire :** l'exception des projets privés (option `isPublic`, `visibility`/`publicRepo`, `isPrivate` of the thread and the panel).
**Decisions:** GLOSSARY « Inconnu » already on main (#836). No `CHANGELOG.md`, `docs/CHANGELOG.md` nor `changelog.d/` in the repo:
no changelog entry. Engine shrinks (lines removed, no setting added): no `<!-- factory-engine-grows -->`, no ceiling change.
**Order:** tasks 1 → 4, one commit each, tests first (`npm test -- test/<file>`; never a bare `node --test`).

## Task 1: failing tests (red before any code change)
- `test/private-readers.test.mjs` (new, proof test of the rule), project `acme/app`, `owner.type: 'Organization'`, `private: true`
  (and the same with `visibility: 'internal'`), a comment and an issue by `reader` (`MEMBER`, permission `read`) carrying
  `<!-- factory-agent -->`:
  1. `main(['5', '--repo', 'acme/app'], { gh })` of `agent/scripts/thread.mjs`: reader's message is « laissé de côté », its text absent;
     the description by reader is marked outsider, hidden text gone. A `write` member's message is shown.
  2. `github({ … })` client (fetch fake like test/org-writers.test.mjs): `getIssue` of reader's issue → `untrusted: true`, note gone;
     `updateIssue(n, { body: '<!-- factory-relaunch {} -->' })` writes no note.
  3. `eventFromPayload('issues', …)` with `repository.private: true`, issue by `alice` (`NONE`) whose body has `AGENT_MARKER` →
     `fromAgent === false`, `snapshot.body` without the note.
  4. `trustRead('/repos/acme/app/issues', [item by alice NONE with note])` (two arguments) → `untrusted: true`.
  5. Personal private project (`owner.type: 'User'`): a `COLLABORATOR`'s note is kept, no `/collaborators/…/permission` call.
- Run `npm test -- test/private-readers.test.mjs`: 1-4 FAIL, 5 PASS. Commit.

## Task 2: remove the private exception
- `scripts/lib/github.mjs`: drop the `isPublic` option and its comment (l. 21-23), `visibility`/`publicRepo` (l. 123-124); `guard`
  returns `trustBodies(seen, owner)`. `repoInfo` stays (askWriter needs `owner.type`). Rewrite the #557 comment (l. 115-120).
- `scripts/relay/events.mjs` l. 59 and 66: always `trustBodies(issue, owner)` / `trustBodies(p.issue, owner)`; comments l. 55, 65, 388
  say « an outsider's » without « on a public project ».
- `agent/scripts/thread.mjs`: `filterThread(raw, { owner, repo })` (no `open`: an outsider is always left aside, his description
  always `sorted`); `readThread` returns `{ raw, owner, fullName }`; header comment l. 3 and l. 100, 189 updated.
- `scripts/lib/trust.mjs`: `trustRead(path, data)` cleans every `/repos/<owner>/<name>` answer; comments l. 109, 132-133.
- `panel/github.mjs` `guardRead`: drop `isPrivate`, call `trustRead(path, seen)` (and `trustRead(path, data)` when no match); keep
  `known(full)?.owner?.type` for `personal`. `panel/trust.mjs` is stamped from scripts/lib/trust.mjs: nothing to copy by hand.
- `agent/AGENT.md` l. 27: « Sur un projet public, il laisse de côté » → « Il laisse de côté » (same line count, budget 150).
- Grep after: `grep -rnE "isPublic|isPrivate|private === true" scripts agent panel` only machine/runner code is left
  (runners.mjs, lib/runners.mjs, machine-turn.mjs, panel machine/settings/screen-rules/screen-header): legitimate, untouched.
- Run task 1's test: PASS. Commit.

## Task 3: old tests now assert the new rule (rewrite, never delete to get green)
- test/thread.test.mjs 113-120 → « on a private project an outsider is left aside too » (`{ leftAside: true }` for every former
  `isPrivate`); 197 « a private project is printed whole » → printed without mallory; 306 → `en réponse à un message laissé de côté`;
  309-311 → no crash, no outsider text; 439 loop keeps both cases with the new options; l. 17 `opts` loses `isPrivate`.
- test/outsider-notes.test.mjs 129-137 → « trustRead cleans every project's answers » (two args, `/user/repos` untouched);
  187-196 drop `{ isPublic: true }`; 199-204 → « on a private project an outsider's item loses its notes »; 206-221 → « an
  outsider's item asks nothing about the project » (0 reads of `/repos/o/r`, cleaned for `private` true/false/undefined);
  225-238 the private case refuses the note too; 242-250 `fromAgent` false for `private: true`; 270-278 `trustRead` two args.
- test/org-writers.test.mjs 57-59 loop kept (both visibilities must pass). test/scope-783-outside.test.mjs 171-173 drop `isPrivate`.
  test/relay-takeover.test.mjs 280-284 → « the client has no visibility option: an outsider's note is taken out ».
- Then `npm test`; fix any other test that relied on the exception (likely test/relay-contract.test.mjs `world({ isPrivate = true })`,
  test/relay-suite.test.mjs, test/security-finding-idea.test.mjs) by making its actors trusted, not by restoring the exception. Commit.

## Task 4: CLAUDE.md « Pièges connus » and checks
- Add, after the `writersOnly` rule (#738):
  `- **Un projet privé (ou « interne » d'une entreprise) fait confiance aux mêmes personnes qu'un projet public : le propriétaire,`
  `ceux qui peuvent écrire (writersOnly) et les robots de la factory ; aucun filtre de confiance ne regarde si le projet est privé.**`
  `Tenue par : le test test/private-readers.test.mjs (« a read-only member of a private organisation project is left aside »). Cas : #816.`
- `npm test` all green; `node scripts/engine-size.mjs --base origin/main` (lines down) pasted in the PR summary with the effect
  on a traversal (none: no new GitHub call; one `/repos/{repo}` read fewer for an outsider's item). Commit.

## Review focus
- An enterprise `internal` project (`private: true`, `visibility: 'internal'`): same as private (task 1 covers it).
- A personal private project: no permission question, collaborator still trusted (task 1, case 5).
- GitHub down on the permission question: step stopped and replayed (unchanged, test/org-writers.test.mjs).
