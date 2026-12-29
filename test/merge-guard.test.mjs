import { test } from 'node:test';
import assert from 'node:assert/strict';
import { announcesMerge, guardDecision, lostKey, MERGE_GUARD_MAX, mergeFindings, pushes } from '../agent/scripts/merge-guard.mjs';
import { repo, scenario, text } from './fixtures/git-repo.mjs';

const findings = (r) => mergeFindings(r.g, 'origin/main');
const moveBase = (r) => r.git('update-ref', 'refs/remotes/origin/main', 'base');

test('pushes() spots a git push, chained or with git options', () => {
  for (const cmd of ['git push', 'git push -u origin HEAD', 'git add . && git commit -m x && git push origin claude/issue-1-x',
    'git -c http.x=y push']) assert.equal(pushes(cmd), true, cmd);
  for (const cmd of ['git status', 'git stash push', 'echo "git push"', 'gh pr create --title x', 'git push origin --delete old',
    'git push origin :old', 'git commit -m "then git push"']) assert.equal(pushes(cmd), false, cmd);
});

// Review #990: a push in a retry loop, under a timeout or in a condition was never judged (seen in a real journal).
test('pushes() spots a git push behind a loop, a condition or another program', () => {
  for (const cmd of ['timeout 120 git push -u origin b', 'for i in 1 2 3 4; do git push -q -u origin b && break; sleep 2; done', 'until git push; do sleep 2; done',
    'if git push; then echo ok; fi', 'time git push', '! git push', 'command git push', 'GIT_TRACE=1 timeout 60 git -C . push']) assert.equal(pushes(cmd, '/repo'), true, cmd);
  for (const cmd of ['timeout 120 git push --dry-run', 'for i in 1 2; do git fetch && break; done', 'echo git status; npm run push']) assert.equal(pushes(cmd, '/repo'), false, cmd);
});

test('pushes() does not judge a rehearsal, a tags push or a push from another directory', () => {
  for (const cmd of ['git push --dry-run', 'git push -n origin HEAD', 'git push --tags', 'git push origin --tags',
    'git -C ../other push', 'cd ../other && git push', 'cd /elsewhere; git push -u origin HEAD']) assert.equal(pushes(cmd, '/repo'), false, cmd);
});

test('pushes() still judges a push from the run\'s own directory, a subdirectory, or a directory it cannot read', () => {
  for (const cmd of ['cd /repo && git push', 'git -C /repo push', 'cd . && git push', 'cd "/repo" && git push', "cd '/repo' && git push",
    '(cd web && ls) && git push -u origin work', 'cd web && ls && cd .. && git push', 'cd "$CLAUDE_PROJECT_DIR" && git push',
    'git -C "/repo" push', 'cd agent && git push', 'cd ~/repo && git push', 'cd $(git rev-parse --show-toplevel) && git push',
    'cd `pwd` && git push', 'cd /else && cd /repo && git push', '(cd /else) && git push', 'cd - && git push'])
    assert.equal(pushes(cmd, '/repo'), true, cmd);
  assert.equal(pushes('(cd /else && git push)', '/repo'), false);
  assert.equal(pushes('(cd web && git push)', '/repo'), true);
});

test('pushes() judges a push back to the run\'s root from a subdirectory of it (issue #731, round 3)', () => {
  for (const cmd of ['cd .. && git push', 'git -C /repo push', 'cd /repo && git push', 'git -C .. push', 'git push', '(cd .. && git push)'])
    assert.equal(pushes(cmd, '/repo/web', '/repo'), true, cmd);
  for (const cmd of ['cd ../.. && git push', 'cd /other && git push', 'git -C ../../other push'])
    assert.equal(pushes(cmd, '/repo/web', '/repo'), false, cmd);
});

test('pushes() still judges a push from the session directory when the run root is a clone inside it', () => {
  for (const cmd of ['git push', 'cd clone && git push', 'git -C clone push']) assert.equal(pushes(cmd, '/work', '/work/clone'), true, cmd);
  assert.equal(pushes('cd /other && git push', '/work', '/work/clone'), false);
});

test('announcesMerge() recognises a subject that announces an update with the base', () => {
  for (const s of ['fusionne preprod', "Merge remote-tracking branch 'origin/preprod' into claude/issue-1-x", "Merge branch 'main' into x",
    'met à jour avec preprod']) assert.equal(announcesMerge(s), true, s);
  for (const s of ['fix: merge two lists in main menu', 'Merge pull request #12 from o/claude/issue-3-x']) assert.equal(announcesMerge(s), false, s);
});

test('announcesMerge() ignores the base name used as an ordinary word or a file name', () => {
  for (const s of ['feat: sync main menu state with the router', 'fix: merge main and admin layouts', 'style: met à jour main.css',
    'fix: update with main thread result', 'refactor: merged main.js helpers']) assert.equal(announcesMerge(s), false, s);
  for (const s of ['Merge origin/main', 'merge main into claude/issue-1-x', 'fusionne preprod dans la branche', 'sync with main.',
    "Merge branch 'preprod' of github.com:o/r into x"]) assert.equal(announcesMerge(s), true, s);
});

test('no update: nothing to reproach, even when the base moved', () => {
  const r = scenario();
  assert.equal(findings(r), null);
});

test('a correct merge without conflict passes', () => {
  const r = scenario();
  r.git('merge', '-q', '--no-edit', 'origin/main');
  assert.equal(findings(r), null);
});

test('a correct merge with a conflict, the base line re-indented, passes', () => {
  const r = scenario({ conflict: true });
  assert.throws(() => r.git('merge', '-q', '--no-edit', 'origin/main'));
  const resolved = r.workShared.flatMap((l, i) => (i === 1 ? [l, "  const a2 = 'base';"] : [l]));
  r.write('shared.js', text([...resolved, 'const fromBase = 1;']));
  r.commit("Merge branch 'main' into work");
  assert.equal(findings(r), null);
});

test('an imitated update (one parent, announced as a merge) is reported', () => {
  const r = scenario();
  r.write('other.js', 'o1\nfromBaseOther\n');
  r.commit('fusionne main');
  const f = findings(r);
  assert.equal(f.fake.length, 1);
  assert.ok(f.fake[0].subject.includes('fusionne'));
});

test('a subject that announces a merge is not an imitation when the base is already in the branch', () => {
  const r = scenario();
  r.git('merge', '-q', '--no-edit', 'origin/main');
  r.write('feature.js', 'export const feature = 3;\n');
  r.commit('fusionne main');
  assert.equal(findings(r), null);
});

test('an imitated update redone for real passes', () => {
  const r = scenario();
  r.write('other.js', 'o1\nfromBaseOther\n');
  r.commit('fusionne main');
  r.git('merge', '-q', '--no-edit', 'origin/main');
  assert.equal(findings(r), null);
});

test('a file the request did not touch, undone by the merge, is reported', () => {
  const r = scenario();
  r.git('merge', '-q', '--no-commit', 'origin/main');
  r.git('checkout', 'HEAD', '--', 'other.js');
  r.commit('fusionne main');
  const f = findings(r);
  assert.deepEqual(f.files, ['other.js']);
  assert.deepEqual(f.lines, []);
});

test('a base line lost in a file changed on both sides is reported', () => {
  const r = scenario();
  r.git('merge', '-q', '--no-commit', 'origin/main');
  r.write('shared.js', text(r.workShared));
  r.commit('fusionne main');
  const f = findings(r);
  assert.ok(f.lines.some((l) => l.file === 'shared.js' && l.line === 'const fromBase = 1;'));
  assert.deepEqual(f.files, []);
});

test('the specs index rebuilt by the factory is not a loss', () => {
  const r = scenario();
  r.git('merge', '-q', '--no-commit', 'origin/main');
  r.git('checkout', 'HEAD', '--', 'docs/specs/README.md');
  r.commit('fusionne main');
  assert.equal(findings(r), null);
});

test('the base moving after a correct merge does not count', () => {
  const r = scenario();
  r.git('merge', '-q', '--no-edit', 'origin/main');
  r.git('checkout', '-q', 'base');
  r.write('other.js', 'o1\nfromBaseOther\nlater\n');
  r.commit('feat: later');
  moveBase(r);
  r.git('checkout', '-q', 'work');
  assert.equal(findings(r), null);
});

test('a fix commit after the merge on a file the base changed is not an untouched file', () => {
  const r = scenario();
  r.git('merge', '-q', '--no-edit', 'origin/main');
  r.write('other.js', 'o1\nfromBaseOther\nfix\n');
  r.commit('fix: after the tests');
  assert.equal(findings(r), null);
});

test('a fix commit that removes a base line is reported as a lost line, not as a file', () => {
  const r = scenario();
  r.git('merge', '-q', '--no-edit', 'origin/main');
  r.write('other.js', 'o1\nfix\n');
  r.commit('fix: after the tests');
  const f = findings(r);
  assert.deepEqual(f.files, []);
  assert.ok(f.lines.some((l) => l.file === 'other.js' && l.line === 'fromBaseOther'));
});

test('what was already pushed is not judged again', () => {
  const r = scenario();
  r.git('merge', '-q', '--no-commit', 'origin/main');
  r.git('checkout', 'HEAD', '--', 'other.js');
  r.commit('fusionne main');
  r.git('update-ref', 'refs/remotes/origin/work', 'HEAD');
  r.write('feature.js', 'export const feature = 2;\n');
  r.commit('feat: more');
  assert.equal(findings(r), null);
});

// guardDecision: the refusal, its count and its retry rule, on stub findings.
const j = (...entries) => entries.map((e) => JSON.stringify(e)).join('\n');
const runEntry = { t: '1', kind: 'run', stage: 'build' };
const LOST = [{ file: 'shared.js', line: 'const fromBase = 1;' }];
const found = (over = {}) => ({ base: 'abc1234', fake: [], files: [], lines: [], ...over });
const entryOf = (decision) => ({ t: '2', kind: 'merge-guard', ...decision.guard });

test('a refusal names the untouched file, the lost line and the imitated update', () => {
  const files = guardDecision(j(runEntry), () => found({ files: ['other.js'] }));
  assert.ok(files.reason.includes('other.js'));
  assert.deepEqual(files.guard.checks, ['files']);
  const lines = guardDecision(j(runEntry), () => found({ lines: LOST }));
  assert.ok(lines.reason.includes('const fromBase = 1;'));
  assert.ok(lines.reason.includes('shared.js'));
  assert.equal(lines.guard.lost, lostKey(LOST));
  const fake = guardDecision(j(runEntry), () => found({ fake: [{ sha: 'def5678', subject: 'fusionne preprod' }] }));
  assert.ok(fake.reason.includes('fusionne preprod'));
  assert.equal(guardDecision(j(runEntry), () => null), null);
});

test(`after ${MERGE_GUARD_MAX} refusals in the run the push passes without reading git; a previous run's refusals do not count`, () => {
  const refusal = { t: '2', kind: 'merge-guard', checks: ['files'], files: ['other.js'] };
  let called = 0;
  const stub = () => { called++; return found({ files: ['other.js'] }); };
  assert.equal(guardDecision(j(runEntry, refusal, refusal, refusal), stub), null);
  assert.equal(called, 0);
  assert.ok(guardDecision(j(runEntry, refusal, refusal, refusal, runEntry), stub));
  assert.equal(called, 1);
});

test('lost lines alone are refused once per set of lines; files or other lines are refused again', () => {
  const first = guardDecision(j(runEntry), () => found({ lines: LOST }));
  const text = j(runEntry, entryOf(first));
  assert.equal(guardDecision(text, () => found({ lines: LOST })), null);
  assert.ok(guardDecision(text, () => found({ lines: LOST, files: ['other.js'] })));
  assert.ok(guardDecision(text, () => found({ lines: [{ file: 'shared.js', line: 'other line' }] })));
});

// Real data (#731): the hook journals during the merge, so the merge commit carries journal files.
test('journal files committed inside the merge commit are not a loss', () => {
  const r = scenario();
  r.git('merge', '-q', '--no-commit', 'origin/main');
  r.write('.factory/journal/run.jsonl', '{"kind":"test","ok":true}\n');
  r.commit('fusionne main');
  assert.equal(findings(r), null);
});

test('a run on the base branch itself is not judged', () => {
  const r = scenario();
  r.git('checkout', '-q', '-b', 'main');
  r.git('merge', '-q', '--no-commit', 'origin/main');
  r.git('checkout', 'HEAD', '--', 'other.js');
  r.commit('fusionne main');
  assert.equal(findings(r), null);
});

// A file changed on both sides, merged by hand into `merged` (issue #731, review: lines carried by a merged line).
function bothSides({ start, work, base, merged }) {
  const r = repo();
  r.write('f.js', text(start));
  r.commit('init');
  r.git('branch', 'base');
  r.write('f.js', text(work));
  r.commit('feat: the request');
  r.git('checkout', '-q', 'base');
  r.write('f.js', text(base));
  r.commit('feat: another request');
  r.git('update-ref', 'refs/remotes/origin/main', 'base');
  r.git('checkout', '-q', 'work');
  try { r.git('merge', '-q', '--no-commit', 'origin/main'); } catch { /* a conflict, resolved below */ }
  r.write('f.js', text(merged));
  r.commit("Merge branch 'main' into work");
  return findings(r);
}
const FILLER = ['const one = 1;', 'const two = 2;', 'const three = 3;', 'const four = 4;', 'const five = 5;', 'const six = 6;'];

test('a base import list extended with the branch names is not a loss', () => {
  assert.equal(bothSides({
    start: ["import { a } from './x.mjs';", ...FILLER],
    work: ["import { a, c } from './x.mjs';", ...FILLER],
    base: ["import { a, b } from './x.mjs';", ...FILLER],
    merged: ["import { a, b, c } from './x.mjs';", ...FILLER],
  }), null);
});

test('a cache-bust number bumped again by the merge is not a loss', () => {
  const tag = (v) => `<script type="module" src="app.mjs?v=${v}"></script>`;
  assert.equal(bothSides({
    start: [tag(87), ...FILLER],
    work: [tag(88), ...FILLER, 'const work = 1;'],
    base: [tag(88), ...FILLER.slice(0, 5), 'const six = 66;'],
    merged: [tag(89), ...FILLER.slice(0, 5), 'const six = 66;', 'const work = 1;'],
  }), null);
});

test('a base import removed by the merge is still a loss', () => {
  const f = bothSides({
    start: ["import { a } from './a.mjs';", ...FILLER],
    work: ["import { a } from './a.mjs';", ...FILLER, 'const work = 1;'],
    base: ["import { a } from './a.mjs';", "import { lost } from './lost.mjs';", ...FILLER],
    merged: ["import { a } from './a.mjs';", ...FILLER, 'const work = 1;'],
  });
  assert.ok(f?.lines.some((l) => l.line.includes('lost')));
});

test('a glossary term removed by the merge is still a loss', () => {
  const run = "- **Run** : un lancement de l'agent sur une demande.";
  const term = '- **Verrou** : un contrôle automatique qui refuse un envoi.';
  const f = bothSides({
    start: ['# Glossaire', run, ...FILLER],
    work: ['# Glossaire', run, '- **Carte** : une demande sur le tableau.', ...FILLER],
    base: ['# Glossaire', run, term, ...FILLER],
    merged: ['# Glossaire', run, '- **Carte** : une demande sur le tableau.', ...FILLER],
  });
  assert.ok(f?.lines.some((l) => l.line.includes('Verrou')));
});

// Review (#731): a request that renames a file the base changed.
function renamed({ deleteInstead = false } = {}) {
  const r = repo();
  r.write('old.js', text(FILLER));
  r.commit('init');
  r.git('branch', 'base');
  if (deleteInstead) r.git('rm', '-q', 'old.js');
  else r.git('mv', 'old.js', 'new.js');
  r.write('feature.js', 'export const feature = 1;\n');
  r.commit('refactor: the request');
  r.git('checkout', '-q', 'base');
  r.write('old.js', text([...FILLER, 'export const fromBase = 42;']));
  r.commit('feat: another request');
  r.git('update-ref', 'refs/remotes/origin/main', 'base');
  r.git('checkout', '-q', 'work');
  return r;
}

test('a base line carried into the file the request renamed is not a loss', () => {
  const r = renamed();
  r.git('merge', '-q', '--no-edit', 'origin/main');
  assert.ok(r.git('show', 'HEAD:new.js').includes('fromBase'));
  assert.equal(findings(r), null);
});

test('a base line dropped from the file the request renamed is still a loss', () => {
  const r = renamed();
  r.git('merge', '-q', '--no-commit', 'origin/main');
  r.write('new.js', text(FILLER));
  r.commit("Merge branch 'main' into work");
  assert.ok(findings(r)?.lines.some((l) => l.line.includes('fromBase')));
});

test('a file the request deleted is the request\'s scope, not a loss', () => {
  const r = renamed({ deleteInstead: true });
  try { r.git('merge', '-q', '--no-commit', 'origin/main'); } catch { /* modify/delete conflict */ }
  try { r.git('rm', '-q', 'old.js'); } catch { /* already gone */ }
  r.commit("Merge branch 'main' into work");
  assert.equal(findings(r), null);
});

// Review (#731): a one-line built file changed on both sides must not hold the push for minutes.
test('a huge one-line file changed on both sides is settled quickly, as carried', () => {
  // A rebuilt bundle: the same names everywhere, other numbers (about 120 000 characters).
  const line = (seed) => Array.from({ length: 12000 }, (_, i) => `v${i}=${(i * seed * 7919) % 1000003}`).join(';');
  const t = Date.now();
  const f = bothSides({ start: [line(3)], work: [line(5)], base: [line(7)], merged: [line(11)] });
  assert.ok(f === null, 'the bundle line counts as carried');
  assert.ok(Date.now() - t < 5000);
});

// Review round 2 (#731): a file the base created is not a file the request deleted.
test('base lines removed from a file the base created are still a loss', () => {
  const r = scenario();
  r.git('checkout', '-q', 'base');
  r.write('newbase.js', text(['export const keepMe = 1;', 'export const alsoMe = 2;', 'export const third = 3;']));
  r.commit('feat: base adds a file');
  moveBase(r);
  r.git('checkout', '-q', 'work');
  r.git('merge', '-q', '--no-edit', 'origin/main');
  r.write('newbase.js', text(['export const third = 3;']));
  r.commit('fix: tidy');
  const lost = findings(r)?.lines.filter((l) => l.file === 'newbase.js') ?? [];
  assert.equal(lost.length, 2);
});
