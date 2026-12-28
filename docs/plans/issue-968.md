# Issue #968 — resume a prepared, never-online version: implementation plan

**Goal:** a version prepared (CHANGELOG cut, tag set) but never online can be released again under its number; an impossible
number is refused at the click and before the full suite, with the same words in the panel and the relay.
**Spec:** `node .factory/scripts/thread.mjs 968` (spec version 1). **Stack:** Node ESM, `node:test`, Playwright e2e.
**Architecture:** one pure rule in `panel/changelog.mjs` (already shared with the relay); each side only gathers facts.

## Global constraints (CLAUDE.md « Pièges connus »)
- A failed read is never an answer: relay rethrows (`stopOnOutage`), panel treats it as « facts unknown » and lets it send.
- `decide` and `suite-report` are replayed: every new read sits before the first write of `releaseToProduction`.
- Panel: project kept in a variable before each `await`, compared after; new module memory cleared in `onReset`.
- Lists on all pages, or `// one page: <reason>`. No project name anywhere (tests use `o/r`). Phone 320–390 px, `\u00a0` glue.
- Engine ceiling has 0 margin: see task 7.

## Design — where it departs from the intended one
1. **One check per entry, not two.** `releaseToProduction` is re-entered from the top by `suiteReport`, so a check placed
   first already runs « before the suite » and « just before the cut ». What is missing is one head: today `getBranch` is read
   three times (`at`, `parent`, `head`). Read it once, pass it to the cut as parent (the unforced `updateRef` refuses a main
   that moved), take the cut's commit as the new head. Removes 2 `getBranch` + 2 `getTagRef` calls: lines back for the ceiling.
2. **`onlyChangelogCut` reuse of the green is not limited to a resume**: `suite.sha === at || onlyChangelogCut(suite.sha, at)`
   for every release (same trust as #875). This is what kills the 6 lost minutes, including the replay after a cut.
3. **Failure messages cannot know what will change later**: fixed text « le même numéro si le projet n'a pas changé depuis,
   sinon le suivant ; la fenêtre vous le dit ». The refusal at the click is the one that names the exact number.
4. **History read once per pass and only for two numbers** (the asked one and the changelog's last); head and tag are the
   only facts worth re-reading. State is trusted only through `trustedCard` requests and `releaseOutcome` comments.
5. **Takeover line written whenever `takesOver`**, empty « Non publié » or not: the line is then the section's content, so
   « rien à publier » needs no special case. The GitHub release notes of the new version hold that line only (accepted).
6. **No versioned CHANGELOG**: the rule must work with `text === null` (format + tag facts only; next = `nextVersion(version)`).

## Files
| File | Change |
| --- | --- |
| `panel/changelog.mjs` | `versionState(requests)`, `releaseCheck(text, version, files, facts)`; `cutVersion(..., takesOver)`; `versionProblem` = `releaseCheck(...).problem` |
| `panel/screen-header.mjs` | `releaseFacts(repo, ref, version, last, get)`; hint + placeholder; fresh facts on « Confirmer » |
| `scripts/relay/delivery.mjs` | `releaseFacts(version, last, issueNumber)`; single head; resume path; outage rethrown; messages |
| `scripts/lib/github.mjs` | `tagCommit(tag)`: ref, then `git/tags/{sha}` when `object.type === 'tag'`; null only on 404 |
| `e2e/fixture.mjs` | `tags: { 'v1.2.0': sha }`, head of main, closed production requests with comments |
| `PRODUCT.md`, `docs/specs/` | one sentence line 32; spec file via `specs.mjs` |

**Interfaces**
- `facts = { head, tag, state, last: { tag, state } }` — `tag`: commit sha or null; `state`: `'online' | 'prepared' | null`.
- `versionState(requests)`: `requests = [{ comments }]` already trusted and matching the version → `'online'` if any
  outcome is live/undone/broken/deploying (legacy included), `'prepared'` if at least one request and none online, else null.
- `releaseCheck` → `{ problem: string }` or `{ problem: null, resume: boolean, takesOver: string | null }`; `facts` null = today's rule.
- Order: format → `state === 'online'` refuse → tag ≠ head refuse (names the next number) → tag === head resume → not above
  last → `version === last` and no tag: resume (cut done) → `takesOver` when last is `'prepared'` and `last.tag` ≠ head →
  empty refusal, naming last's number when last is resumable (`last.tag === head` and state not online).

## Tasks (TDD: failing test, run, code, run, commit)
- [ ] **1. Pure rule** — `test/changelog.test.mjs`, one test per acceptance criterion:
  - failed release, nothing changed, same number → `{ resume: true }`, `cutVersion` returns the text unchanged;
  - a merge since → old number refused naming the next; next accepted with empty « Non publié », `takesOver` = old number,
    and the cut section holds exactly one line naming it;
  - online number (each of live/undone/broken/deploying/legacy) refused; failed/nothing/unpublished/no note → prepared;
  - no request + tag on head → resume, but the empty refusal never says « préparée »; `facts` null → every existing test green;
  - `text === null` with a tag elsewhere → refused; new version, no tag → `{ resume: false, takesOver: null }`.
- [ ] **2. `tagCommit`** — `test/github.test.mjs`: lightweight ref → its sha; annotated → the tag object's `object.sha`;
  404 → null; 500 and rate limit throw.
- [ ] **3. Relay refusal before the suite** — `test/relay.test.mjs` (near 15–130 and 2495–2690; fakes get `tagCommit`):
  online number and tag-elsewhere end the request with the rule's sentence, `startSuite` never called, no `updateRef`.
  `releaseFacts` uses `gh.listIssues({ state: 'all', labels: L.production })`, `trustedCard`, `versionOf(body)`, excludes
  `issueNumber`, `listComments` only for the matching requests. Test: an outsider's request with a live note changes nothing.
- [ ] **4. Relay resume** — same file: tag on head → no `createTree`, no `createTagObject`/`createTagRef`/`createRelease`,
  deploy output `sha` = the tag's commit, `tested` set when the green is on the cut's parent, card message says « reprise » ;
  no tag and `version === last` → tag set once; replay after the tag was set (throw on `removeLabel`) → resumes, no second
  suite. `test/deploy-waiting.test.mjs`: cancelled and failed deploy messages carry the new wording (text and note `todo`).
- [ ] **5. Outages** — `test/relay-chaos.test.mjs`: new journey « release, deploy fails, same number again » where each
  GitHub call fails once / is rate limited: one tag, one section, one deploy per click. Unit: `tagCommit`, `listIssues`
  and `getContent` in `findChangelog` throwing an outage stop the step (no comment, request left open); `getContent`
  404 still reads as « no changelog ». `test/relay-replayable.test.mjs` unchanged (no new command).
- [ ] **6. Panel** — `e2e/release.e2e.mjs`: hint « Dernière version : X, préparée mais jamais mise en ligne : vous pouvez la
  reprendre » with placeholder `ex. X`; else next number as today; online number and tag-elsewhere refused in the dialog with
  no POST; next number accepted with empty « Non publié »; a failing tag read → the request is sent; project switched while
  « Confirmer » reads → nothing sent to the new project. Facts for last are read in `refreshRelease` (`cachedGet`, pages
  looped until an empty one); on « Confirmer » head and tag are re-read with `api` (no cache), requests filtered with
  `fromOwnerOrFactory`. Run `test/panel-after-await.test.mjs`, `test/panel-session.test.mjs`, `test/github-lists.test.mjs`,
  `e2e/phone-widths.e2e.mjs` (longer hint and error at 320 px), `npm run test:a11y`.
- [ ] **7. Size, documents, full runs** — `node scripts/engine-size.mjs --base origin/main`. Lines to win back first:
  the three `getBranch` reads and the double `getTagRef` of `cutChangelog`, `todo`/`retry` strings shared by one helper.
  Still above: `--write`, PR carries `<!-- factory-engine-grows -->` (resume is a new mechanism) and waits for the « ok ».
  PRODUCT.md line 32: add « une version préparée mais jamais mise en ligne se relance avec son numéro ». Spec through
  `specs.mjs`. Then `npm test`, `npm run test:a11y`, `npm run test:e2e` in full (large request), exit codes unfiltered.

## Review focus (each has its test in the task named)
1. Tag set by hand as a lightweight tag, or annotated: both compared by commit (task 2).
2. Deploy still running or its report lost: the request has no note → « prepared »; a resume redeploys the same commit (task 4).
3. Version online whose tag could not be set (`tagRelease` only warns): refused by state before the « no tag » branch (task 1).
4. Main moves between the check and the cut: `updateRef` fails, the step replays and refuses the old number (task 5).
5. Hundreds of past releases: the panel's list read stays paged and never blocks the dialog on a failure (task 6).

## Risks
- `releaseToProduction` re-entered by `suiteReport` is « not retried in place »: a throw from the new reads must happen
  before any write, or the replay finds the request closed and says nothing.
- Existing tests count `getBranch`/`getTagRef` calls and fake `getTagRef`; the single-head refactor will touch many fakes.
- A second open request for the same number (two tabs) is not excluded beyond the current one: left as is (one at a time
  is a panel guard), stated in the PR.
- The ceiling will most likely rise: the PR then cannot merge alone.
