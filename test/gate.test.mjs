import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, handsOver, MAX_DENIALS, opensPr, readsThread, THREAD_REFUSAL } from '../agent/scripts/gate.mjs';
import { scenario } from './fixtures/git-repo.mjs';

const j = (...entries) => entries.map((e) => JSON.stringify(e)).join('\n');
const stages = { plan: true, tdd: true, review: true, designPass: true };
const run = (stage) => ({ t: '1', kind: 'run', stage });
const skill = (name) => ({ t: '2', kind: 'skill', name });
const bash = (command) => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } });
// The journal files read the session's text; any other file of the project does not exist (no CHANGELOG).
const env = (sessionText, files = ['app/page.tsx', '.factory/journal/s.jsonl'], project = {}) => ({
  files, read: (f) => (f.startsWith('.factory/journal/') ? sessionText : project[f] ?? null), stages, sessionText });

test('handsOver spots opening a PR and handing it to the next step', () => {
  for (const c of ['gh api repos/o/r/pulls -f title=x -f head=b -f base=main -F body=@pr.md', 'gh pr create --fill',
    'gh api repos/o/r/issues/14/labels -f "labels[]=factory:checks"', "curl -X POST -d '{}' https://api.github.com/repos/o/r/pulls",
    'gh pr edit 3 --add-label factory:visual-review']) assert.ok(handsOver('Bash', { command: c }), c);
  for (const c of ['gh api repos/o/r/pulls/14', 'gh api repos/o/r/pulls/14/files', 'npm test', 'gh api repos/o/r/issues/14/labels -f "labels[]=factory:fixing"',
    "cat > pr.md <<'EOF'\ngh pr create\nEOF"]) assert.ok(!handsOver('Bash', { command: c }), c);
  assert.ok(handsOver('mcp__github__create_pull_request', { title: 'x' }));
  assert.ok(handsOver('mcp__github__issue_write', { labels: ['factory:checks'] }));
  assert.ok(!handsOver('mcp__github__issue_write', { labels: ['factory:building'] }));
});

// Moved from test/real-check.test.mjs (issue #788): opening a PR is told from reading the pull requests, so the lock
// asks for the captures only when the PR is handed to its checks.
test('opensPr tells reading the pull requests from opening one', () => {
  for (const c of ['gh api -X GET repos/o/r/pulls -f state=closed', 'gh api repos/o/r/pulls --method GET -f head=o:b', 'gh api --method=GET repos/o/r/pulls -f state=closed',
    "n=$(gh api 'repos/o/r/pulls?head=o:b' --jq '.[0].number'); gh api repos/o/r/issues/$n/labels -f 'labels[]=factory:checks'",
    "gh api repos/o/r/issues/$(gh api 'repos/o/r/pulls?head=o:b' --jq '.[0].number')/labels -f 'labels[]=factory:checks'"]) assert.equal(opensPr('Bash', { command: c }), false, c);
  for (const c of [`curl -s -X POST -H "Authorization: token $T" -d '{"title":"Corrige A ; B"}' https://api.github.com/repos/o/r/pulls`,
    "gh api -f title='A ; B' -f head=b -F body=@pr.md repos/o/r/pulls", "gh api -X POST -f title='A ; B' repos/o/r/pulls -f head=b",
    "gh api repos/o/r/pulls -H 'X: a;b' -f title=x", 'curl -X POST -d @pr.json https://api.github.com/repos/o/r/pulls', 'gh pr create --title x --body-file pr.md',
    `n=$(gh api repos/o/r/pulls -X GET -f head=o:b --jq '.[0].number'); [ -z "$n" ] && gh api repos/o/r/pulls -f title=x -F body=@pr.md`,
    'gh api repos/o/r/pulls -X GET -f head=o:b; gh api repos/o/r/pulls -f title=x -F body=@pr.md']) assert.equal(opensPr('Bash', { command: c }), true, c);
});

test('a build run cannot open its PR while a step is missing', () => {
  const text = j(run('build'), skill('writing-plans'), skill('test-driven-development'), { t: '3', kind: 'test', ok: false }, { t: '4', kind: 'test', ok: true });
  const res = decide(bash('gh pr create --fill'), env(text));
  assert.equal(res.out.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(res.out.hookSpecificOutput.permissionDecisionReason, /revue de code[\s\S]*passe design/);
});

test('a build run with every step goes through', () => {
  const text = j(run('build'), ...['writing-plans', 'test-driven-development', 'requesting-code-review', 'impeccable'].map(skill),
    { t: '3', kind: 'test', ok: false }, { t: '4', kind: 'test', ok: true });
  assert.equal(decide(bash('gh pr create --fill'), env(text)), null);
});

test('TDD without a red test then a green one is refused', () => {
  const text = j(run('build'), ...['writing-plans', 'test-driven-development', 'requesting-code-review', 'impeccable'].map(skill), { t: '3', kind: 'test', ok: true });
  assert.match(decide(bash('gh pr create'), env(text)).out.hookSpecificOutput.permissionDecisionReason, /preuve TDD/);
});

test('other runs are not locked', () => {
  assert.equal(decide(bash('gh pr create'), env(j(run('fix-checks')))), null);
  assert.equal(decide(bash('gh pr create'), env('')), null); // not a factory run
});

test('the lock gives way after a few refusals so a run is never stuck', () => {
  const gates = Array.from({ length: MAX_DENIALS }, () => ({ t: '9', kind: 'gate' }));
  assert.equal(decide(bash('gh pr create'), env(j(run('build'), ...gates))), null);
});

test('stopping early is sent back once, and only when something was built', () => {
  const text = j(run('build'), skill('writing-plans'));
  assert.equal(decide({ hook_event_name: 'Stop' }, env(text)).out.decision, 'block');
  assert.equal(decide({ hook_event_name: 'Stop', stop_hook_active: true }, env(text)), null);
  assert.equal(decide({ hook_event_name: 'Stop' }, env(text, ['.factory/journal/s.jsonl'])), null);
});

test('a general review cannot open its PR without both passes', () => {
  const res = decide(bash('gh pr create'), env(j(run('audit'), skill('impeccable')), ['lib/x.ts', '.factory/journal/s.jsonl']));
  assert.match(res.out.hookSpecificOutput.permissionDecisionReason, /revue de code/);
  assert.equal(decide(bash('gh pr create --fill'), env(j(run('audit'), skill('impeccable'), skill('requesting-code-review')))), null);
});

test('a command continued on the next line with a backslash still hands over', async () => {
  const { handsOver } = await import('../agent/scripts/gate.mjs');
  assert.equal(handsOver('Bash', { command: 'gh api repos/o/r/pulls \\\n  -f title=x -f head=b -f base=main' }), true);
  assert.equal(handsOver('Bash', { command: 'gh api repos/o/r/issues/5/labels \\\n  -f "labels[]=factory:checks"' }), true);
});

// Issue #375: a screenshots comment with a broken table is refused before it is posted.
const BAD_SHOTS = '<!-- factory-agent -->\n<!-- shots: claude/factory-assets -->\n| Écran | Avant (gauche) · Après (droite) |\n| --- | --- |\n'
  + '| a · desktop · sombre | [avant · après](` https://github.com/o/r/blob/claude/factory-assets/pr-1/t/compare/a--desktop--sombre.png?raw=true `) |\n';
const GOOD_SHOTS = '<!-- factory-agent -->\n<!-- shots: claude/factory-assets -->\n| Écran | Avant (gauche) · Après (droite) |\n| --- | --- |\n'
  + '| a · desktop · sombre | ![avant · après](https://github.com/o/r/blob/claude/factory-assets/pr-1/t/compare/a--desktop--sombre.png?raw=true) |\n';

test('a screenshots comment whose table is broken is refused, in a file or inline', () => {
  const text = j(run('visual-fix'));
  const files = { '/w/c.md': BAD_SHOTS, '/w/ok.md': GOOD_SHOTS };
  const e = { ...env(text), readFile: (p) => files[p] ?? null, cwd: '/w' };
  const res = decide({ ...bash('gh api repos/o/r/issues/3/comments -F body=@c.md'), cwd: '/w' }, e);
  assert.equal(res.out.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(res.out.hookSpecificOutput.permissionDecisionReason, /captures[\s\S]*sombre/);
  assert.equal(decide({ ...bash('gh api repos/o/r/issues/3/comments -F body=@ok.md'), cwd: '/w' }, e), null);
  assert.ok(decide({ hook_event_name: 'PreToolUse', tool_name: 'mcp__github__add_issue_comment', tool_input: { body: BAD_SHOTS } }, e));
  assert.ok(decide(bash(`cat > c.md <<'EOF'\n${BAD_SHOTS}EOF\ngh api repos/o/r/issues/3/comments -F body=@c.md`), e));
  assert.equal(decide({ hook_event_name: 'PreToolUse', tool_name: 'mcp__github__add_issue_comment', tool_input: { body: GOOD_SHOTS } }, e), null);
});

test('only a command that posts is checked for a broken screenshots table', () => {
  const e = { ...env(j(run('visual-fix'))), readFile: () => BAD_SHOTS, cwd: '/w' };
  assert.equal(decide(bash(`cat > fixture.md <<'EOF'\n${BAD_SHOTS}EOF`), e), null);
  assert.equal(decide(bash('node --test'), e), null);
});

// Issue #788: the lock is the only step guard: the changelog entry and the published captures.
const SKILLS = ['writing-plans', 'test-driven-development', 'requesting-code-review', 'impeccable'];
const fullBuild = (...more) => j({ t: '1', kind: 'run', stage: 'build', issue: 42 }, ...SKILLS.map(skill),
  { t: '3', kind: 'test', ok: false }, { t: '4', kind: 'test', ok: true }, ...more);
const toChecks = bash('gh api repos/o/r/issues/9/labels -f "labels[]=factory:checks"');
const reason = (res) => res?.out?.hookSpecificOutput?.permissionDecisionReason || '';

test('a build in a project without CHANGELOG opens its PR without a changelog entry', () => {
  assert.equal(decide(bash('gh pr create --fill'), env(fullBuild())), null);
});

test('a build in a project with docs/CHANGELOG.md is refused until docs/changelog.d/<n>.md exists', () => {
  const project = { 'docs/CHANGELOG.md': '# Journal\n\n## [Non publié]\n' };
  const res = decide(bash('gh pr create --fill'), env(fullBuild(), ['app/page.tsx', '.factory/journal/s.jsonl'], project));
  assert.equal(res.out.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(reason(res), /journal des changements/);
  assert.match(reason(res), /docs\/changelog\.d\/42\.md/);
  assert.equal(decide(bash('gh pr create --fill'), env(fullBuild(), ['app/page.tsx', 'docs/changelog.d/42.md', '.factory/journal/s.jsonl'], project)), null);
  const bug = j({ t: '1', kind: 'run', stage: 'bugfix', issue: 7 }, ...['systematic-debugging', 'requesting-code-review', 'impeccable'].map(skill),
    { t: '3', kind: 'test', ok: false }, { t: '4', kind: 'test', ok: true });
  assert.match(reason(decide(bash('gh pr create --fill'), env(bug, ['app/page.tsx', '.factory/journal/s.jsonl'], { 'CHANGELOG.md': '# x' }))), /journal des changements[\s\S]*`CHANGELOG\.md`/);
  const audit = j(run('audit'), skill('impeccable'), skill('requesting-code-review'));
  assert.equal(decide(bash('gh pr create --fill'), env(audit, ['app/page.tsx', '.factory/journal/s.jsonl'], project)), null, 'only a build or a bugfix writes an entry');
});

test('handing a PR with a changed screen to factory:checks is refused until shots.mjs publish ran', () => {
  const res = decide(toChecks, env(fullBuild()));
  assert.equal(res.out.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(reason(res), /captures/);
  assert.equal(decide(toChecks, env(fullBuild({ t: '5', kind: 'shots', step: 'capture' }))).out.hookSpecificOutput.permissionDecision, 'deny', 'taking them is not publishing them');
  assert.equal(decide(toChecks, env(fullBuild({ t: '5', kind: 'shots', step: 'publish' }))), null);
  assert.equal(decide(toChecks, env(fullBuild(), ['lib/x.ts', '.factory/journal/s.jsonl'])), null, 'no screen changed');
  assert.equal(decide(toChecks, { ...env(fullBuild()), stages: { ...stages, screenshots: false } }), null, 'captures turned off');
  assert.equal(decide(toChecks, env(j(run('fix-checks')))), null, 'not a building run');
});

test('opening the PR does not ask for the captures', () => {
  assert.equal(decide(bash('gh pr create --fill'), env(fullBuild())), null);
});

test('a PR body without « Essayé en vrai » is no longer refused', () => {
  assert.equal(decide(bash('gh pr create --title x --body "Ajoute le bouton."'), env(fullBuild())), null);
  assert.equal(decide(bash('gh pr create --fill'), env(j(run('audit'), skill('impeccable'), skill('requesting-code-review')))), null);
});

// Issue #565: the messages of a thread are read only through thread.mjs, which leaves outsiders' messages aside.
test("reading a thread's messages the old way is spotted", () => {
  for (const c of ['gh api repos/o/r/issues/5/comments --paginate', "gh api repos/o/r/issues/5/comments --paginate --jq '.[] | .body'",
    'gh api "repos/o/r/issues/$N/comments?per_page=100"', 'gh api -X GET repos/o/r/issues/5/comments -f per_page=100',
    'gh api repos/o/r/pulls/5/comments', 'gh api repos/o/r/pulls/5/reviews', 'gh api repos/o/r/pulls/5/reviews/77/comments',
    'gh api repos/o/r/issues/5/timeline', 'gh api repos/o/r/issues/comments', 'gh api "repos/o/r/pulls/comments?since=2026-01-01"',
    'curl -s https://api.github.com/repos/o/r/issues/5/comments',
    "N=$(gh api repos/o/r/pulls?head=o:b --jq '.[0].number') && gh api repos/o/r/issues/$N/comments",
    'gh issue view 5 --comments', 'gh pr view 5 --json title,comments',
    'gh api graphql -f query=\'{ repository(owner:"o",name:"r"){ issue(number:5){ comments(first:50){ nodes{ body } } } } }\'']) {
    assert.ok(readsThread('Bash', { command: c }), c);
  }
  assert.ok(readsThread('mcp__github__issue_read', { method: 'get_comments' }));
  for (const method of ['get_comments', 'get_review_comments', 'get_reviews']) assert.ok(readsThread('mcp__github__pull_request_read', { method }), method);
});

test('writing a message, and the other reads, still go through', () => {
  for (const c of ['gh api repos/o/r/issues/5/comments -F body=@c.md', "gh api repos/o/r/issues/5/comments -f body='ok'",
    'gh api -X POST repos/o/r/issues/5/comments --input c.json', 'gh api -X PATCH repos/o/r/issues/comments/123 -F body=@c.md',
    "gh api repos/o/r/issues/comments/123 -H 'Accept: application/vnd.github.full+json' --jq .body_html",
    'gh api repos/o/r/pulls/5/reviews -f event=APPROVE -f body=ok', 'gh api repos/o/r/pulls/5/comments/9/replies -f body=ok',
    'gh api repos/o/r/issues/5', 'gh api repos/o/r/pulls/5', 'gh api repos/o/r/pulls/5/files',
    "gh api repos/o/r/issues/5/labels -f 'labels[]=factory:checks'", 'gh api "repos/o/r/issues?state=open&per_page=100"',
    'node .factory/scripts/thread.mjs 5', "cat > c.md <<'EOF'\ngh api repos/o/r/issues/5/comments\nEOF",
    // one comment by its id, however the id is given
    'gh api repos/o/r/issues/comments/$ID', 'gh api "repos/o/r/issues/comments/${ID}"', 'gh api repos/o/r/issues/comments/$(cat id)',
    'gh api repos/o/r/issues/comments/"$ID"', 'gh api R/issues/comments/<id>', 'gh api repos/o/r/pulls/comments/$ID',
    'gh api repos/o/r/pulls/5/reviews/$RID',
    'ID=$(gh api repos/o/r/issues/5/comments -F body=@c.md --jq .id); gh api repos/o/r/issues/comments/$ID --jq .body']) {
    assert.ok(!readsThread('Bash', { command: c }), c);
  }
  assert.ok(!readsThread('mcp__github__issue_read', { method: 'get' }));
  assert.ok(!readsThread('mcp__github__pull_request_read', { method: 'get_files' }));
  assert.ok(!readsThread('mcp__github__add_issue_comment', { body: 'x' }));
});

test('a factory run is refused and sent to thread.mjs, whatever its stage', () => {
  for (const stage of ['question', 'build']) {
    const res = decide(bash('gh api repos/o/r/issues/5/comments --paginate'), env(j(run(stage))));
    assert.equal(res.out.hookSpecificOutput.permissionDecision, 'deny');
    assert.equal(res.out.hookSpecificOutput.permissionDecisionReason, THREAD_REFUSAL);
    assert.equal(res.thread, true);
  }
});

test("the thread refusal never gives way and uses up none of the lock's refusals", () => {
  const gates = Array.from({ length: MAX_DENIALS }, () => ({ t: '5', kind: 'gate' }));
  const res = decide(bash('gh api repos/o/r/issues/5/comments --paginate'), env(j(run('build'), ...gates)));
  assert.equal(res.out.hookSpecificOutput.permissionDecision, 'deny');
});

test('outside a factory run nothing is refused', () => {
  assert.equal(decide(bash('gh api repos/o/r/issues/5/comments --paginate'), env('')), null);
});

// Review of #565: forms that read a thread and were let through.
test('a read is spotted however the shell wraps it, and a later write sign does not hide it', () => {
  for (const c of ['X=$(gh api repos/o/r/issues/5/comments)', "gh api repos/o/r/issues/5/comments|jq -r '.[].body'",
    'gh api repos/o/r/issues/5/comments>f.json', 'for i in 1; do gh api repos/o/r/issues/$i/comments; done',
    '(gh api repos/o/r/issues/5/comments)', 'gh api repos/o/r/issues/5/comments/', 'echo `gh api repos/o/r/issues/5/comments`',
    "gh api repos/o/r/issues/5/comments --paginate --jq '.[].body' | grep -F 'factory-spec'",
    "gh api repos/o/r/issues/5/comments --jq '.[-1].body' | tr -d '\\r'", "gh api repos/o/r/issues/5/comments | cut -d ' ' -f 1",
    'gh api repos/o/r/issues/5/comments && echo -f x', 'curl -s -f https://api.github.com/repos/o/r/issues/5/comments',
    'gh api repos/o/r/issues/5/comments -f per_page=100 --method get', 'gh api repos/o/r/issues/5/comments -X get -f per_page=100',
    'gh issue list --json number,comments', 'gh pr list --json reviews', 'gh api repos/o/r/issues/$(cat n)/comments',
    'gh api "repos/o/r/issues/$(cat n)/comments"', 'gh api "repos/o/r/issues/5/comments/"', "gh api 'repos/o/r/issues/5/comments/'",
    'gh api repos/o/r/issues/5/comments/|jq .', 'gh api repos/o/r/issues/5/comments/>f', 'gh api repos/o/r/issues/$(cat n)/comments/',
    'gh api repos/o/r/pulls/5/reviews/ --jq .[].body']) {
    assert.ok(readsThread('Bash', { command: c }), c);
  }
  for (const c of ['gh api repos/o/r/issues/5/comments -F body=@c.md | jq .id', "jq -n '{body:\"x\"}' | gh api repos/o/r/issues/5/comments --input -",
    'gh api repos/o/r/issues/5/comments -F body=@c.md && gh api -X DELETE repos/o/r/issues/5/labels/factory:running',
    'gh api -X delete repos/o/r/issues/comments/123', "gh api repos/o/r/issues/5/comments -F body=@c.md --jq '.id | tostring'",
    'gh api repos/o/r/issues/5/comments.patch', 'gh issue list --json number,title', 'curl -s -f https://api.github.com/repos/o/r/issues/5']) {
    assert.ok(!readsThread('Bash', { command: c }), c);
  }
});

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MERGE_GUARD_MAX } from '../agent/scripts/merge-guard.mjs';

// A spawned gate leaves its witness in tmpdir()/factory-runs (#733): each spawn gets a temp dir of its own.
const ownTmp = () => mkdtempSync(join(tmpdir(), 'gate-tmp-'));

test('the hook refuses a thread read even when git fails, and journals nothing for it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gate-nogit-')); // not a git repository: reading the branch throws
  const session = `t${Date.now()}`;
  const journal = join(dir, '.factory/journal', `${session}.jsonl`);
  mkdirSync(join(dir, '.factory/journal'), { recursive: true });
  writeFileSync(journal, `${JSON.stringify(run('build'))}\n`);
  const input = { ...bash('gh api repos/o/r/issues/5/comments'), session_id: session, tool_use_id: 'tu1', cwd: dir };
  const res = spawnSync(process.execPath, [new URL('../agent/scripts/gate.mjs', import.meta.url).pathname], {
    input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, TMPDIR: ownTmp(), CLAUDE_PROJECT_DIR: dir, GIT_CEILING_DIRECTORIES: tmpdir() } });
  assert.equal(res.status, 0);
  assert.equal(JSON.parse(res.stdout || '{}').hookSpecificOutput?.permissionDecision, 'deny', res.stdout + res.stderr);
  assert.equal(readFileSync(journal, 'utf8'), `${JSON.stringify(run('build'))}\n`);
});

// Second review of #565.
test('many $(…) in an address are judged at once', () => {
  const start = Date.now();
  readsThread('Bash', { command: `gh api repos/o/r/issues/${'$(x)'.repeat(40)}/commentz` });
  assert.ok(Date.now() - start < 1000, `${Date.now() - start} ms`);
});

test('quotes inside the address do not hide a thread read', () => {
  for (const c of ['gh api repos/"$REPO"/issues/"$N"/comments', "gh api repos/o/r/issues/'5'/comments", 'gh api repos/o/r/"pulls"/5/reviews']) {
    assert.ok(readsThread('Bash', { command: c }), c);
  }
});

test('each call is judged on its own arguments', () => {
  assert.ok(readsThread('Bash', { command: "gh api graphql -f query='mutation{x}'; gh api graphql -f query='{repository{issue{comments{nodes{body}}}}}'" }));
  for (const c of ['gh pr view 5; ls -c', 'gh issue view 5 && grep --comments x', 'gh api repos/o/r/issues/5/comments -Fbody=@c.md',
    "gh api repos/o/r/issues/5/comments -fbody='ok'"]) {
    assert.ok(!readsThread('Bash', { command: c }), c);
  }
  assert.ok(readsThread('Bash', { command: 'gh pr view 5 -c' }));
});

test('curl is refused only toward GitHub', () => {
  for (const c of ['curl -s https://example.com/repos/o/r/issues/5/comments', 'curl -fsSL http://localhost:3000/api/issues/5/comments']) {
    assert.ok(!readsThread('Bash', { command: c }), c);
  }
  for (const c of ['curl -s https://api.github.com/repos/o/r/issues/5/comments', 'curl -fsSL https://github.com/o/r/issues/5/comments',
    'curl -s "$GITHUB_API_URL/repos/o/r/issues/5/comments"', 'curl -s -H "Authorization: token $T" api.github.com/repos/o/r/issues/5/comments']) {
    assert.ok(readsThread('Bash', { command: c }), c);
  }
});

test('a corrupt configuration does not let a thread read through', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gate-badcfg-'));
  const session = `t${Date.now()}`;
  mkdirSync(join(dir, '.factory/journal'), { recursive: true });
  writeFileSync(join(dir, '.factory/journal', `${session}.jsonl`), `${JSON.stringify(run('build'))}\n`);
  writeFileSync(join(dir, '.factory/config.resolved.json'), '{ not json');
  const input = { ...bash('gh api repos/o/r/issues/5/comments'), session_id: session, tool_use_id: 'tu1', cwd: dir };
  const res = spawnSync(process.execPath, [new URL('../agent/scripts/gate.mjs', import.meta.url).pathname], {
    input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, TMPDIR: ownTmp(), CLAUDE_PROJECT_DIR: dir, GIT_CEILING_DIRECTORIES: tmpdir() } });
  assert.equal(JSON.parse(res.stdout || '{}').hookSpecificOutput?.permissionDecision, 'deny', res.stdout + res.stderr);
});

test('a run stopped by the plan limit may end with steps missing', () => {
  const text = j(run('build'), skill('writing-plans'), { t: '3', kind: 'plan-limit' });
  assert.equal(decide({ hook_event_name: 'Stop' }, env(text)), null);
});

// Issue #733: the hook leaves its witness, even in a session that is not a factory run (no journal).
import { gateWitnessed } from '../agent/scripts/run-root.mjs';

test('the hook leaves the witness of its session whenever it runs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gate-witness-'));
  const tmp = mkdtempSync(join(tmpdir(), 'gate-witness-tmp-'));
  const session = `t${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  const res = spawnSync(process.execPath, [new URL('../agent/scripts/gate.mjs', import.meta.url).pathname], {
    input: JSON.stringify({ ...bash('ls'), session_id: session, tool_use_id: 'tu1', cwd: dir }), encoding: 'utf8',
    env: { ...process.env, TMPDIR: tmp, CLAUDE_PROJECT_DIR: dir, GIT_CEILING_DIRECTORIES: tmpdir() } });
  assert.equal(res.status, 0);
  assert.equal(res.stdout, '');
  const prev = process.env.TMPDIR;
  process.env.TMPDIR = tmp;
  try { assert.equal(gateWitnessed(session), true); } finally { if (prev === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = prev; }
});

test('a hook input without session_id leaves no witness at all (fail closed)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gate-witness-'));
  const tmp = mkdtempSync(join(tmpdir(), 'gate-witness-tmp-'));
  const res = spawnSync(process.execPath, [new URL('../agent/scripts/gate.mjs', import.meta.url).pathname], {
    input: JSON.stringify({ ...bash('ls'), tool_use_id: 'tu1', cwd: dir }), encoding: 'utf8',
    env: { ...process.env, TMPDIR: tmp, CLAUDE_PROJECT_DIR: dir, GIT_CEILING_DIRECTORIES: tmpdir() } });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, '');
  const runs = join(tmp, 'factory-runs');
  assert.deepEqual(existsSync(runs) ? readdirSync(runs).filter((f) => f.endsWith('.gate')) : [], []);
});

// Issue #731: the merge guard.
const GUARD_FINDINGS = { base: 'abc1234', fake: [], files: ['other.js'], lines: [] };
const guardEnv = (sessionText, mergeGuard) => ({ ...env(sessionText), mergeGuard });
const denied = (res) => res?.out?.hookSpecificOutput?.permissionDecision === 'deny';

test('a push whose update lost base changes is refused in any factory run', () => {
  const res = decide(bash('git add . && git commit -m x && git push -u origin HEAD'), guardEnv(j(run('fix-checks')), () => GUARD_FINDINGS));
  assert.ok(denied(res));
  assert.ok(res.guard.checks.includes('files'));
  assert.ok(res.out.hookSpecificOutput.permissionDecisionReason.includes('other.js'));
});

test('the merge guard reads git only for a push of a factory run, and a broken guard lets it through', () => {
  let called = 0;
  const spy = () => { called++; return GUARD_FINDINGS; };
  assert.equal(decide(bash('git push'), guardEnv('', spy)), null);
  assert.equal(decide(bash('git status'), guardEnv(j(run('build')), spy)), null);
  assert.equal(decide(bash("cat > f <<'EOF'\ngit push\nEOF"), guardEnv(j(run('build')), spy)), null);
  assert.equal(called, 0);
  assert.equal(decide(bash('git push'), guardEnv(j(run('build')), () => { throw new Error('git broke'); })), null);
});

test('the merge guard judges a push from the run\'s directory, not one from another directory', () => {
  const inDir = (command) => ({ ...bash(command), cwd: '/work/repo' });
  assert.ok(denied(decide(inDir('cd /work/repo && git push'), guardEnv(j(run('build')), () => GUARD_FINDINGS))));
  const res = decide(inDir('cd /work/other && git push'), guardEnv(j(run('build')), () => GUARD_FINDINGS));
  assert.equal(res?.guard, undefined);
});

test('the merge guard judges a push back to the run\'s root from a subdirectory session (issue #731, round 3)', () => {
  const inWeb = (command) => ({ ...bash(command), cwd: '/work/repo/web' });
  const rooted = { ...guardEnv(j(run('build')), () => GUARD_FINDINGS), root: '/work/repo' };
  for (const cmd of ['cd .. && git push', 'git -C /work/repo push', 'cd /work/repo && git push']) assert.ok(denied(decide(inWeb(cmd), rooted)), cmd);
  assert.equal(decide(inWeb('cd /work/other && git push'), rooted)?.guard, undefined);
});

test('the merge guard and the journal lock count their refusals apart', () => {
  const gates = Array.from({ length: MAX_DENIALS }, () => ({ t: '3', kind: 'gate' }));
  assert.ok(denied(decide(bash('git push'), guardEnv(j(run('build'), ...gates), () => GUARD_FINDINGS))));
  const guards = Array.from({ length: 3 }, () => ({ t: '3', kind: 'merge-guard', checks: ['files'], files: ['other.js'] }));
  const res = decide(bash('gh pr create --fill'), guardEnv(j(run('build'), ...guards), () => GUARD_FINDINGS));
  assert.ok(denied(res));
  assert.equal(res.guard, undefined);
});

test('a clean push chained with opening the PR still meets the journal lock', () => {
  const res = decide(bash('git push && gh pr create --fill'), guardEnv(j(run('build')), () => null));
  assert.ok(denied(res));
  assert.equal(res.gate, true);
});

// End to end, through the hook's command line, on a real git repository.
const hookRun = (cwd, session, command, id, extraEnv = {}) => spawnSync(process.execPath, [new URL('../agent/scripts/gate.mjs', import.meta.url).pathname], {
  input: JSON.stringify({ ...bash(command), session_id: session, tool_use_id: id, cwd }), encoding: 'utf8',
  env: { ...process.env, CLAUDE_PROJECT_DIR: cwd, ...extraEnv } });
const startJournal = (cwd) => {
  const session = `mg${process.pid}${Math.random().toString(36).slice(2, 10)}`;
  mkdirSync(join(cwd, '.factory/journal'), { recursive: true });
  const path = join(cwd, '.factory/journal', `${session}.jsonl`);
  writeFileSync(path, `${JSON.stringify(run('build'))}\n`);
  return { session, path, guards: () => readFileSync(path, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.kind === 'merge-guard') };
};
const undoneFile = () => {
  const r = scenario();
  r.git('merge', '-q', '--no-commit', 'origin/main');
  r.git('checkout', 'HEAD', '--', 'other.js');
  r.commit('fusionne main');
  return r;
};

test('the hook refuses a push that undid an untouched file, journals it once per tool call', () => {
  const r = undoneFile();
  const jr = startJournal(r.cwd);
  const res = hookRun(r.cwd, jr.session, 'git push -u origin HEAD', 'tu1');
  assert.equal(res.status, 0);
  const out = JSON.parse(res.stdout || '{}').hookSpecificOutput;
  assert.equal(out?.permissionDecision, 'deny', res.stdout + res.stderr);
  assert.ok(out.permissionDecisionReason.includes('other.js'));
  assert.equal(jr.guards().length, 1);
  assert.ok(jr.guards()[0].files.includes('other.js'));
  hookRun(r.cwd, jr.session, 'git push -u origin HEAD', 'tu1');
  assert.equal(jr.guards().length, 1);
});

test(`the hook lets the push through after ${MERGE_GUARD_MAX} refusals of the merge guard`, () => {
  const r = undoneFile();
  const jr = startJournal(r.cwd);
  for (let i = 0; i < MERGE_GUARD_MAX; i++) assert.equal(JSON.parse(hookRun(r.cwd, jr.session, 'git push', `id${i}`).stdout || '{}').hookSpecificOutput?.permissionDecision, 'deny');
  const next = hookRun(r.cwd, jr.session, 'git push', 'last');
  assert.equal(next.status, 0);
  assert.equal(next.stdout, '');
  assert.equal(jr.guards().length, MERGE_GUARD_MAX);
});

test('the hook lets a correct update through and journals nothing', () => {
  const r = scenario();
  r.git('merge', '-q', '--no-edit', 'origin/main');
  const jr = startJournal(r.cwd);
  const before = readFileSync(jr.path, 'utf8');
  const res = hookRun(r.cwd, jr.session, 'git push', 'tu1');
  assert.equal(res.status, 0);
  assert.equal(res.stdout, '');
  assert.equal(readFileSync(jr.path, 'utf8'), before);
});

test('the hook lets a push through when the guard cannot read git', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gate-guard-nogit-'));
  const jr = startJournal(dir);
  const res = hookRun(dir, jr.session, 'git push', 'tu1', { GIT_CEILING_DIRECTORIES: tmpdir() });
  assert.equal(res.status, 0);
  assert.equal(res.stdout, '');
  assert.equal(jr.guards().length, 0);
});

// Review #990: a build blocked before its first commit is done whole by the « resume » run that follows the merge it waited for.
test('a resumed build cannot open its PR while a step is missing; a resumed card without code, or already proven, goes through', () => {
  const reason = (text, files) => decide(bash('gh pr create --fill'), env(text, files))?.out.hookSpecificOutput.permissionDecisionReason || '';
  assert.match(reason(j(run('resume'))), /TDD[\s\S]*revue de code[\s\S]*passe design/);
  assert.equal(reason(j(run('resume')), ['GLOSSARY.md', 'docs/adr/0001-x.md', '.factory/journal/s.jsonl']), '', 'the documents PR of the questions');
  assert.match(reason(j(run('resume'), skill('systematic-debugging'))), /preuve TDD/, 'a resumed bug fix');
  assert.doesNotMatch(reason(j(run('resume'), skill('systematic-debugging'))), /writing-plans|test-driven-development/);
  const done = ['test-driven-development', 'requesting-code-review', 'impeccable'].map(skill);
  assert.equal(reason(j(run('build'), ...done, { t: '3', kind: 'test', ok: false }, { t: '4', kind: 'test', ok: true }, { ...run('resume'), t: '5' })), '', 'proven by the run before it');
});
test('a resumed run that only hands its PR back to the checks is not judged as a build', () => {
  assert.equal(decide(bash("gh api repos/o/r/issues/14/labels -f 'labels[]=factory:checks'"), env(j(run('resume')))), null);
});
test('a general review is never told to declare a « petite retouche », which would not be taken', () => {
  const said = decide(bash('gh pr create'), env(j(run('audit')))).out.hookSpecificOutput.permissionDecisionReason;
  assert.match(said, /passe design/);
  assert.doesNotMatch(said, /design-scope/);
});
