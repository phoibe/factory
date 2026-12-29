import { payloadModels } from '../scripts/lib/models.mjs';
import { withLabelEvents } from './label-events.mjs';
import { test } from 'node:test';
import { fromJobOutput } from '../scripts/lib/job-output.mjs';
import { repoCards } from './cards.mjs';
import { NOTIFIED_MARKER } from '../scripts/lib/notify.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRelay, writeOutputs, eventFromPayload, linkedIssue, DELIVERY_MARKER, ignoredEvent } from '../scripts/relay.mjs';
import { L, AGENT_MARKER, CHECKS_FAILED_MARKER, NOTHING_TO_TEST_MARKER, REVERT_MARKER, PROD_BUG_MARKER, VISUAL_OK_MARKER, UPDATE_BRANCH_MARKER, ENGINE_GROWS_MARKER } from '../scripts/lib/labels.mjs';
import { RateLimited } from '../scripts/lib/ratelimit.mjs';
import { readWatch } from '../scripts/lib/watch.mjs';

import { LostTurnError } from '../scripts/lib/lock.mjs';
import { answerForPr, forwardedAnswer } from '../scripts/lib/answer.mjs';

const config = { runner: 'claude-cloud', maxParallel: 2, stages: { grilling: true, acceptance: true }, review: { maxLoops: 3 }, checks: { preview: true, liveCheck: true } };

// ---- « Mise en production » with a version number (alignment of the followed projects) ----
const CHANGELOG = ['# Changelog', '', '## [Non publié]', '', '- Ajout du mode sombre', '', '## [0.17.0] - 2026-11-01', '', '- Avant', ''].join('\n');
function versionGh({ body = 'Version : 0.18.0', changelog = CHANGELOG, tags = [], entries = {}, past = [] } = {}) {
  const awaiting = [{ number: 11, title: 'Ajout du mode sombre', state: 'closed', labels: [L.awaitingProd], merged_at: '2026-11-08T10:00:00Z' }];
  const made = prodGh({ awaiting, branches: { main: 'p1' }, issues: [{ number: 50, labels: [L.production], body }] });
  const { gh } = made;
  const files = { main: changelog };
  // Issue #790: everything is on main. Reads by branch name or by its sha; `entries` (name → text, null for a
  // sub-folder) is docs/changelog.d on main.
  const dir = 'docs/changelog.d';
  gh.getContent = async (path, ref) => {
    gh.calls.push(['getContent', path, ref]);
    const on = files[ref] !== undefined ? ref : Object.keys(gh.branches).find((b) => gh.branches[b] === ref);
    if (on !== 'main') return null;
    if (path === 'docs/CHANGELOG.md') return files[on] ? { content: Buffer.from(files[on]).toString('base64') } : null;
    if (path === dir) return Object.keys(entries).length ? Object.entries(entries).map(([name, t]) => ({ name, path: `${dir}/${name}`, type: t === null ? 'dir' : 'file' })) : null;
    const name = path.startsWith(`${dir}/`) ? path.slice(dir.length + 1) : null;
    return typeof entries[name] === 'string' ? { content: Buffer.from(entries[name]).toString('base64'), encoding: 'base64' } : null;
  };
  gh.getCommit = async (sha) => ({ sha, tree: { sha: `tree-${sha}` } });
  gh.createTree = async (base, tree) => { gh.calls.push(['createTree', base, tree]); return { sha: 't2' }; };
  gh.createGitCommit = async (msg, tree, parents) => { gh.calls.push(['createGitCommit', msg, tree, parents]); files.cut = gh.calls.at(-2)[2][0].content; return { sha: 'p2' }; };
  gh.updateRef = async (name, sha) => { gh.calls.push(['updateRef', name, sha]); gh.branches[name] = sha; if (name === 'main' && files.cut) files.main = files.cut; };
  // Issue #968: `tags`, names on another commit, or name → commit; `past`, the former release requests: [{ version, state, by }].
  gh.tagCommit = async (tag) => (Array.isArray(tags) ? (tags.includes(tag) ? 'x' : null) : tags[tag] || null);
  const list = gh.listIssues;
  gh.listIssues = async (q) => [...await list(q), ...(q.labels === L.production && q.state === 'all' ? past.map((p, i) => ({ number: 900 + i, state: 'closed', labels: [{ name: L.production }], body: `Version : ${p.version}`, user: { login: 'o' }, author_association: p.by || 'OWNER' })) : [])];
  const comments = gh.listComments;
  gh.listComments = async (n) => (past[n - 900] ? (past[n - 900].state ? [{ user: { login: 'github-actions[bot]' }, body: `x\n\n${releaseNote({ state: past[n - 900].state })}` }] : []) : comments(n));
  gh.createTagObject = async (tag, msg, sha) => { gh.calls.push(['tag', tag, sha]); return { sha: 'tagobj' }; };
  gh.createTagRef = async (tag, sha) => gh.calls.push(['tagRef', tag, sha]);
  gh.createRelease = async (tag, name, notes) => gh.calls.push(['release', tag, notes]);
  return { ...made, files };
}
const askRelease = (relay) => relay().handle({ kind: 'issue', event: 'issues', action: 'opened', number: 50, labels: [L.production], fromOwner: true });

test('« Mise en production » with a version cuts the CHANGELOG on main, then tags that commit (issue #790)', async () => {
  const { gh, relay, files } = versionGh();
  await askRelease(relay);
  const tree = gh.calls.find((c) => c[0] === 'createTree');
  assert.equal(tree[1], 'tree-p1');
  assert.equal(tree[2][0].path, 'docs/CHANGELOG.md');
  assert.match(files.cut, /## \[Non publié\]\n\n## \[0\.18\.0\] - \d{4}-\d\d-\d\d\n\n- Ajout du mode sombre/);
  assert.deepEqual(gh.calls.find((c) => c[0] === 'createGitCommit').slice(1), ['chore(release): v0.18.0', 't2', ['p1']]);
  assert.deepEqual(gh.calls.find((c) => c[0] === 'updateRef'), ['updateRef', 'main', 'p2']);
  assert.ok(!gh.calls.some((c) => c[0] === 'mergeBranches'));
  assert.deepEqual(gh.calls.find((c) => c[0] === 'tag'), ['tag', 'v0.18.0', 'p2']);
  assert.deepEqual(gh.calls.find((c) => c[0] === 'tagRef'), ['tagRef', 'v0.18.0', 'tagobj']);
  assert.deepEqual(gh.calls.find((c) => c[0] === 'release'), ['release', 'v0.18.0', '- Ajout du mode sombre']);
  assert.match(gh.calls.find((c) => c[0] === 'comment' && c[1] === 50)[2], /^Version 0\.18\.0 envoyée : /m);
});

test('a version number that does not fit (or whose tag exists) is refused: nothing cut, merged or tagged', async () => {
  for (const [opts, said] of [[{ body: 'Version : 0.16.0' }, /pas supérieur à la dernière version \(0\.17\.0\)/], [{ tags: ['v0.18.0'] }, /0\.18\.0 a été préparée sur un code plus ancien[^]*0\.19\.0/], [{ body: 'Demandé depuis le tableau de bord.' }, /numéro de version manque/]]) {
    const { gh, relay } = versionGh(opts);
    await askRelease(relay);
    assert.ok(!gh.calls.some((c) => ['createTree', 'mergeBranches', 'tag', 'remove'].includes(c[0])), JSON.stringify(opts));
    assert.match(gh.calls.find((c) => c[0] === 'comment' && c[1] === 50)[2], said);
    assert.ok(gh.calls.some((c) => c[0] === 'close' && c[1] === 50));
  }
});

test('the same version again after a cut that did not go live: no second cut, the release goes on', async () => {
  const { gh, relay } = versionGh({ changelog: CHANGELOG.replace('## [Non publié]\n', '## [Non publié]\n\n## [0.18.0] - 2026-11-10\n') });
  await askRelease(relay);
  assert.ok(!gh.calls.some((c) => c[0] === 'createTree'));
  assert.deepEqual(gh.calls.find((c) => c[0] === 'release'), ['release', 'v0.18.0', '- Ajout du mode sombre']);
});

// ---- Issue #968: a version prepared but never online goes live again under its number ----
const PREPARED_LOG = CHANGELOG.replace('## [Non publié]\n', '## [Non publié]\n\n## [0.18.0] - 2026-11-10\n');
const failed18 = [{ version: '0.18.0', state: 'failed' }];
const said18 = (gh) => gh.calls.filter((c) => c[0] === 'comment' && c[1] === 50).map((c) => c[2]).join('\n');
const madeNothing = (gh) => !gh.calls.some((c) => ['createTree', 'createGitCommit', 'tag', 'tagRef', 'release'].includes(c[0]));

test('the same number after a failed release, nothing changed: it goes live on its own tag, nothing cut nor tagged again', async () => {
  const { gh, relay } = versionGh({ changelog: PREPARED_LOG, tags: { 'v0.18.0': 'p1' }, past: failed18 });
  await askRelease(relay);
  assert.ok(madeNothing(gh));
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 11 && c[2] === L.awaitingProd), 'the changes left');
  assert.match(said18(gh), /[Rr]epr[^\n]*0\.18\.0|0\.18\.0[^\n]*repris/);
});

test('a version taken up starts at once when the suite was green just before its cut', async () => {
  const { gh, relay } = versionGh({ changelog: PREPARED_LOG, tags: { 'v0.18.0': 'p1' }, past: failed18 });
  gh.suite = { state: 'pass', sha: 'p0' };
  gh.compare = async (base, head) => (base === 'p0' && head === 'p1' ? { status: 'ahead', files: [{ filename: 'docs/CHANGELOG.md', status: 'modified' }] } : null);
  await askRelease(relay);
  assert.ok(!gh.calls.some((c) => c[0] === 'setState'), 'no second suite');
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 11));
});

test('a number that cannot leave is refused before the full suite: online already, or prepared on older code', async () => {
  for (const [state, tag] of [['live', 'p1'], ['live', null], ['undone', 'p1'], ['failed', 'old']]) {
    const { gh, relay } = versionGh({ changelog: PREPARED_LOG, tags: { 'v0.18.0': tag }, past: [{ version: '0.18.0', state }] });
    gh.suite = null;
    await askRelease(relay);
    assert.equal(gh.suite, null, 'no suite asked');
    assert.ok(madeNothing(gh));
    assert.match(said18(gh), /0\.19\.0/, `${state} ${tag}`);
    assert.ok(gh.calls.some((c) => c[0] === 'close' && c[1] === 50));
  }
});

test('the next number leaves with nothing new under « Non publié », and its section says what it takes over', async () => {
  const { gh, relay, files } = versionGh({ body: 'Version : 0.19.0', changelog: PREPARED_LOG, tags: { 'v0.18.0': 'old' }, past: failed18 });
  await askRelease(relay);
  assert.match(files.cut, /## \[0\.19\.0\] - [\d-]+\n\n[^\n]*0\.18\.0[^\n]*\n\n## \[0\.18\.0\]/);
  assert.deepEqual(gh.calls.find((c) => c[0] === 'tag'), ['tag', 'v0.19.0', 'p2']);
});

test('an outsider\'s request says nothing of a version', async () => {
  const { gh, relay } = versionGh({ changelog: PREPARED_LOG, tags: { 'v0.18.0': 'p1' }, past: [{ version: '0.18.0', state: 'live', by: 'NONE' }] });
  gh.listIssues = ((list) => async (q) => (await list(q)).map((i) => (i.author_association === 'NONE' ? { ...i, user: { login: 'stranger' } } : i)))(gh.listIssues);
  await askRelease(relay);
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 11));
});

test('GitHub down while the number is checked: nothing is said nor written, the step is replayed', async () => {
  for (const name of ['tagCommit', 'getContent', 'listIssues', 'listComments']) {
    const { gh, relay } = versionGh({ changelog: PREPARED_LOG, tags: { 'v0.18.0': 'p1' }, past: failed18 });
    const real = gh[name];
    let failedOnce = false;
    gh[name] = async (...a) => {
      const mine = name === 'getContent' ? a[0] === 'docs/CHANGELOG.md' : name === 'listIssues' ? a[0].state === 'all' : name === 'listComments' ? a[0] === 900 : true;
      if (mine && !failedOnce) { failedOnce = true; throw Object.assign(new Error('GitHub 502'), { githubDown: true }); }
      return real(...a);
    };
    await assert.rejects(askRelease(relay), undefined, name);
    assert.ok(madeNothing(gh) && !gh.calls.some((c) => ['comment', 'close', 'setState'].includes(c[0])), name);
    await askRelease(relay);
    assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 11), name);
  }
});

// Review #990: once production has moved, a replay finds nothing waiting (« Rien n'attendait »), or puts back the very commit it
// released: every write that follows is tried again in place, and the request ends on the release itself.
test('a release that GitHub interrupts once after production moved still ends in one pass, on the version it published', async () => {
  const awaiting = () => [11, 12].map((number) => ({ number, title: `Ajout ${number}`, state: 'closed', labels: [L.awaitingProd], merged_at: `2026-11-08T1${number - 10}:00:00Z` }));
  const ask = { kind: 'issue', event: 'issues', action: 'opened', number: 50, labels: [L.production], fromOwner: true };
  for (const [method, at] of [['removeLabel', (n, l) => n === 12 && l === L.awaitingProd], ['comment', (n) => n === 50]]) {
    for (const liveCheck of [true, false]) {
      const { gh } = prodGh({ awaiting: awaiting(), branches: { main: 'm2', production: 'm1' }, issues: [{ number: 50, labels: [L.production] }] });
      const real = gh[method];
      let down = true;
      gh[method] = async (...a) => { if (down && at(...a)) { down = false; throw Object.assign(new Error('GitHub 502'), { githubDown: true }); } return real(...a); };
      await createRelay({ gh, repo: 'r', config: { ...config, production: 'approval', checks: { ...config.checks, liveCheck } }, env, fetchImpl: fetchOk([]), log: quiet, sleep: async () => {} }).handle(ask);
      const what = `${method}, live check ${liveCheck}`;
      assert.equal(down, false, what);
      assert.deepEqual(gh.calls.filter((c) => c[0] === 'remove' && c[2] === L.awaitingProd).map((c) => c[1]), [11, 12], what);
      const said = gh.calls.filter((c) => c[0] === 'comment' && c[1] === 50).map((c) => c[2]);
      assert.equal(said.length, 1, what);
      assert.match(said[0], /"state":"(deploying|live)"/, what);
      if (liveCheck) assert.deepEqual(prodChecksOf(gh).map((c) => [c.release.from, c.release.prs]), [['m1', [11, 12]]], what);
    }
  }
});

// Hunt #990: production that cannot be read was taken for « no production branch »: the message was false, and nothing could be put back.
test('a production branch that GitHub fails to give is never taken for a missing one', async () => {
  const awaiting = [{ number: 11, title: 'A', state: 'closed', labels: [L.awaitingProd], merged_at: '2026-11-08T10:00:00Z' }];
  const out = () => { throw Object.assign(new Error('GitHub 502'), { githubDown: true }); };
  const one = prodGh({ awaiting, branches: { main: 'm2', production: 'm1' }, issues: [{ number: 50, labels: [L.production] }] });
  const read = one.gh.getBranch;
  one.gh.getBranch = async (name) => (name === 'production' ? out() : read(name));
  await assert.rejects(one.relay().handle({ kind: 'issue', event: 'issues', action: 'opened', number: 50, labels: [L.production], fromOwner: true }));
  assert.ok(!one.gh.calls.some((c) => c[0] === 'createRef' || c[0] === 'updateRef' || c[0] === 'tag'));
  const two = prodGh({ branches: { main: 'm2', production: 'm2' }, issues: [{ number: 50, labels: [L.production] }] });
  two.gh.getBranch = async () => out();
  await assert.rejects(two.relay().prodReport({ pr: 10, sha: 'm2', result: 'failed', detail: 'x', release: { from: 'm1', prs: [10], issue: 50, version: '1.0.0' }, git: () => '' }));
  assert.ok(!two.gh.calls.some((c) => c[0] === 'comment' && /pas de branche/.test(c[2])));
});

// Review #990: a release with nothing to go back to (first version, or a project that deploys itself) undid the last commit of main alone.
test('a broken site after a release with no version before it: no change is undone, one urgent request, the release ends', async () => {
  const { gh, relay } = prodGh({ branches: { main: 'm2', production: 'm2' }, issues: [{ number: 50, labels: [L.production] }] });
  gh.createIssue = async (title, body, labels) => { gh.calls.push(['createIssue', title, body, labels]); return { number: 60 }; };
  await relay().prodReport({ pr: 10, sha: 'm2', result: 'failed', detail: 'page blanche', release: { from: null, prs: [10], issue: 50, version: '1.0.0' }, git: () => assert.fail('no undo branch') });
  assert.ok(!gh.calls.some((c) => c[0] === 'createPr' || c[0] === 'resetRef'));
  assert.ok(gh.calls.find((c) => c[0] === 'createIssue')[3].includes(L.urgent));
  assert.match(gh.calls.find((c) => c[0] === 'comment' && c[1] === 50)[2], /"state":"broken"/);
  assert.ok(gh.calls.some((c) => c[0] === 'close' && c[1] === 50));
});

// Review #990: the list of waiting changes that could not be read counted as « none waits », and the undo went live with them.
test('an undo whose neighbours cannot be read never publishes them: replayed on an outage, held otherwise', async () => {
  const undo = () => prodGh({ body: `${REVERT_MARKER}\nCloses #1`, branches: { main: 'm1', production: 'm0' } });
  const down = undo();
  down.gh.listAwaiting = async () => { throw Object.assign(new Error('GitHub 502'), { githubDown: true }); };
  await assert.rejects(deliver10(down.relay));
  assert.ok(!down.gh.calls.some((c) => c[0] === 'merge' || c[0] === 'updateRef'));
  const refused = undo();
  refused.gh.listAwaiting = async () => { throw new Error('GitHub 422'); };
  await deliver10(refused.relay);
  assert.ok(!refused.gh.calls.some((c) => c[0] === 'updateRef'));
  assert.ok(refused.gh.calls.some((c) => c[0] === 'add' && c[1] === 10 && c[2] === L.awaitingProd));
});

test('a project without a versioned CHANGELOG is still tagged: the number lives in the tag alone (issue #790)', async () => {
  const { gh, relay } = versionGh({ changelog: '# rien' });
  await askRelease(relay);
  assert.ok(!gh.calls.some((c) => c[0] === 'createTree'));
  assert.deepEqual(gh.calls.find((c) => c[0] === 'tag'), ['tag', 'v0.18.0', 'p1']);
});

// ---- Issue #701: changelog entry files gathered at « Mise en production » ----
const EMPTY_LOG = CHANGELOG.replace('- Ajout du mode sombre\n\n', '');
const removed = (gh) => gh.calls.find((c) => c[0] === 'createTree')[2].slice(1);
const gone = (name) => ({ path: `docs/changelog.d/${name}`, mode: '100644', type: 'blob', sha: null });
const readsEntries = (gh) => gh.calls.filter((c) => c[0] === 'getContent' && c[1].startsWith('docs/changelog.d'));

test('« Mise en production » with a version gathers the entry files under the version and removes them in the same commit', async () => {
  const { gh, relay, files } = versionGh({ entries: { '20.md': '### Ajouté\n\n- Vingt\n', '15.md': '### Corrigé\n\n- Quinze\n', '12.md': '### Ajouté\n\n- Douze\n' } });
  await askRelease(relay);
  assert.match(files.cut, /## \[Non publié\]\n\n## \[0\.18\.0\] - \d{4}-\d\d-\d\d\n\n- Ajout du mode sombre\n\n### Ajouté\n\n- Douze\n- Vingt\n\n### Corrigé\n\n- Quinze\n\n## \[0\.17\.0\]/);
  assert.deepEqual(removed(gh), [gone('12.md'), gone('15.md'), gone('20.md')]);
  assert.equal(gh.calls.filter((c) => c[0] === 'createTree').length, 1);
  assert.equal(gh.calls.filter((c) => c[0] === 'createGitCommit').length, 1);
  assert.equal(gh.calls.find((c) => c[0] === 'createTree')[1], 'tree-p1');
  assert.deepEqual(gh.calls.find((c) => c[0] === 'release'), ['release', 'v0.18.0', '- Ajout du mode sombre\n\n### Ajouté\n\n- Douze\n- Vingt\n\n### Corrigé\n\n- Quinze']);
});

test('an empty « Non publié » with one entry file is released', async () => {
  const { gh, relay, files } = versionGh({ changelog: EMPTY_LOG, entries: { '12.md': '- Douze\n' } });
  await askRelease(relay);
  assert.ok(gh.calls.some((c) => c[0] === 'tag'));
  assert.match(files.cut, /## \[0\.18\.0\] - [\d-]+\n\n- Douze\n\n## \[0\.17\.0\]/);
  assert.deepEqual(removed(gh), [gone('12.md')]);
});

test('an empty « Non publié » and no entry file: refused, nothing to publish', async () => {
  for (const opts of [{ changelog: EMPTY_LOG }, { changelog: EMPTY_LOG, entries: { '4.md': '\n<!-- vide -->\n' } }]) {
    const { gh, relay } = versionGh(opts);
    await askRelease(relay);
    assert.match(gh.calls.find((c) => c[0] === 'comment' && c[1] === 50)[2], /rien à publier/, JSON.stringify(opts));
    assert.ok(!gh.calls.some((c) => ['createTree', 'mergeBranches', 'tag', 'remove'].includes(c[0])), JSON.stringify(opts));
  }
});

test('a refused version number leaves the entry files where they are', async () => {
  for (const opts of [{ body: 'Version : 0.16.0' }, { tags: ['v0.18.0'] }]) {
    const { gh, relay } = versionGh({ ...opts, entries: { '12.md': '- Douze\n' } });
    await askRelease(relay);
    assert.ok(!gh.calls.some((c) => ['createTree', 'updateRef'].includes(c[0])), JSON.stringify(opts));
  }
});

test('without a version line, the entry files are not even read', async () => {
  const { gh, relay } = versionGh({ body: 'Demandé depuis le tableau de bord.', entries: { '12.md': '- Douze\n' } });
  await askRelease(relay);
  assert.ok(!gh.calls.some((c) => c[0] === 'createTree'));
  assert.deepEqual(readsEntries(gh), []);
});

test('no entry file: the cut commit holds the CHANGELOG alone', async () => {
  const { gh, relay } = versionGh();
  await askRelease(relay);
  assert.equal(gh.calls.find((c) => c[0] === 'createTree')[2].length, 1);
});

test('the folder’s README, hidden files, other files and sub-folders are neither gathered nor removed; unnumbered entries follow the numbered ones', async () => {
  const { gh, relay, files } = versionGh({ entries: { 'README.md': '# Mode d’emploi', '.gitkeep': '', 'notes.txt': 'x', vieux: null, 'zeta.md': '- Z\n', 'alpha.md': '- A\n', '9.md': '- Neuf\n' } });
  await askRelease(relay);
  assert.deepEqual(removed(gh), [gone('9.md'), gone('alpha.md'), gone('zeta.md')]);
  assert.match(files.cut, /- Ajout du mode sombre\n- Neuf\n- A\n- Z\n/);
  assert.ok(!gh.calls.some((c) => c[0] === 'getContent' && c[1] === 'docs/changelog.d/README.md'));
});

test('a file holding a « ## [ » heading is left out and left in place', async () => {
  const { gh, relay, files } = versionGh({ entries: { '5.md': '## [9.9.9]\n\n- piège\n', '6.md': '- Six\n' } });
  await askRelease(relay);
  assert.deepEqual(removed(gh), [gone('6.md')]);
  assert.doesNotMatch(files.cut, /piège/);
});

test('a file the contents API does not give in base64 (too big: « encoding: none ») is neither gathered nor removed', async () => {
  const { gh, relay, files } = versionGh({ entries: { '7.md': '- Sept\n', '8.md': '- Huit\n' } });
  const read = gh.getContent;
  gh.getContent = async (path, ref) => (path.endsWith('/7.md') ? { ...(await read(path, ref)), encoding: 'none' } : read(path, ref));
  await askRelease(relay);
  assert.deepEqual(removed(gh), [gone('8.md')]);
  assert.doesNotMatch(files.cut, /Sept/);
});

test('the same version asked again after a cut: a file merged since stays for the next version', async () => {
  const { gh, relay } = versionGh({ changelog: CHANGELOG.replace('## [Non publié]\n', '## [Non publié]\n\n## [0.18.0] - 2026-11-10\n'), entries: { '30.md': '- Trente\n' } });
  await askRelease(relay);
  assert.ok(!gh.calls.some((c) => c[0] === 'createTree'));
  assert.ok(gh.calls.some((c) => c[0] === 'tag'));
});

test('the CHANGELOG and the files are read at the commit the cut is built on', async () => {
  const { gh, relay } = versionGh({ entries: { '12.md': '- Douze\n' } });
  await askRelease(relay);
  const before = gh.calls.slice(0, gh.calls.findIndex((c) => c[0] === 'updateRef'));
  const reads = before.filter((c) => c[0] === 'getContent' && (c[1] === 'docs/CHANGELOG.md' || c[1].startsWith('docs/changelog.d')));
  assert.ok(reads.some((c) => c[1] === 'docs/changelog.d/12.md'));
  assert.ok(reads.every((c) => c[2] === 'p1'), JSON.stringify(reads));
});

function fakeGh(state) {
  const calls = [];
  const issue = (n) => state.issues.find((i) => i.number === n) || state.prs.find((p) => p.number === n);
  const gh = {
    calls,
    getIssue: async (n) => { const i = issue(n); return i && { state: i.open === false ? 'closed' : 'open', ...i, labels: (i.labels || []).map((name) => ({ name })) }; },
    getRepo: async () => ({ default_branch: 'main' }),
    dispatch: async (wf, ref, inputs) => calls.push(['dispatch', wf, ref, inputs]),
    react: async (id, c) => calls.push(['react', id, c]),
    getPr: async (n) => state.prs.find((p) => p.number === n),
    listPulls: async () => state.prs.filter((p) => p.state !== 'closed'),
    listClosedPulls: async () => state.prs.filter((p) => p.state === 'closed'),
    listIssues: async ({ labels }) => state.issues.filter((i) => i.open !== false && i.labels.includes(labels)).map((i) => ({ ...i, labels: i.labels.map((name) => ({ name })) })),
    listOpenIssues: async () => [...state.issues, ...state.prs.map((p) => ({ ...p, pull_request: {} }))].filter((i) => i.open !== false && i.state !== 'closed').map((i) => ({ ...i, state: 'open', labels: (i.labels || []).map((name) => ({ name })) })),
    listComments: async (n) => state.comments?.[n] || [],
    listEvents: async (n) => withLabelEvents(issue(n)?.labels, state.events?.[n]),
    comment: async (n, body) => calls.push(['comment', n, body]),
    addLabels: async (n, ls) => { calls.push(['add', n, ...ls]); const i = issue(n); if (i) { i.labels = i.labels || []; i.labels.push(...ls); } },
    removeLabel: async (n, l) => { calls.push(['remove', n, l]); const i = issue(n); if (i) i.labels = (i.labels || []).filter((x) => x !== l); },
    merge: async (n) => calls.push(['merge', n]),
    ...(state.files ? { listPrFiles: async (n) => state.files[n] || [] } : {}),
    closeIssue: async (n) => { calls.push(['close', n]); const i = issue(n); if (i) i.open = false; },
    deployments: async () => [{ id: 1 }],
    recentDeployments: async () => state.deployments || [{ id: 1, environment: 'Preview' }],
    deploymentStatuses: async () => [{ state: 'success', environment_url: 'https://preview.example' }],
  };
  return gh;
}

const fetchOk = (sink) => async (url, init) => { sink.push({ url, init }); return { ok: true, json: async () => ({ claude_code_session_url: 'https://claude.ai/code/s' }) }; };
const env = { FACTORY_ROUTINE_URL: 'https://api.anthropic.com/v1/claude_code/routines/trig_x/fire', FACTORY_ROUTINE_TOKEN: 'tok' };
const quiet = () => {};
// The routine text is a title line, a blank line, then the JSON payload.
const payloadOf = (body) => JSON.parse(JSON.parse(body).text.split('\n\n').slice(1).join('\n\n'));

test('linkedIssue finds closing keywords', () => {
  assert.equal(linkedIssue('Résumé\n\nCloses #12'), 12);
  assert.equal(linkedIssue('fixes #3'), 3);
  assert.equal(linkedIssue('see #4'), null);
});

test('eventFromPayload marks agent comments and the owner', () => {
  const p = { action: 'created', repository: { owner: { login: 'phoibe' } }, issue: { number: 5, labels: [{ name: L.grilling }] }, comment: { body: `${AGENT_MARKER}\nq`, user: { login: 'phoibe' } } };
  const ev = eventFromPayload('issue_comment', p);
  assert.deepEqual([ev.kind, ev.fromAgent, ev.fromOwner, ev.labels], ['issue', true, true, [L.grilling]]);
  const prc = eventFromPayload('issue_comment', { ...p, issue: { ...p.issue, pull_request: {} }, comment: { body: 'ok', user: { login: 'someone' } } });
  assert.deepEqual([prc.kind, prc.fromOwner], ['pr', false]);
});

test('eventFromPayload turns a dispatched {"tick":true} into a queue check', () => {
  const ev = eventFromPayload('workflow_dispatch', { inputs: { payload: '{"tick":true}' }, repository: { owner: { login: 'phoibe' } } });
  assert.equal(ev.kind, 'tick');
});

test('eventFromPayload trusts pushes by the Claude app on PRs', () => {
  const ev = eventFromPayload('pull_request', { action: 'synchronize', repository: { owner: { login: 'phoibe' } }, sender: { login: 'claude[bot]' }, pull_request: { number: 9, labels: [] } });
  assert.equal(ev.fromOwner, true);
});

test('a scheduled event of an old project trigger decides nothing: the heartbeat comes from wake.yml', () => {
  const ev = eventFromPayload('schedule', {});
  assert.notEqual(ev.kind, 'tick');
  assert.equal(ignoredEvent(ev), true);
  assert.equal(ignoredEvent(eventFromPayload('workflow_dispatch', { inputs: { payload: '{"tick":true}' } })), false);
});

test('a grilling answer fires the routine with the payload and locks the issue', async () => {
  const gh = fakeGh({ issues: [{ number: 5, labels: [L.feature, L.grilling] }], prs: [] });
  const sent = [];
  const relay = createRelay({ gh, repo: 'phoibe/app', config, env, fetchImpl: fetchOk(sent), log: quiet });
  const { action } = await relay.handle({ kind: 'issue', event: 'issue_comment', action: 'created', number: 5, labels: [L.feature, L.grilling], text: '1 oui', fromOwner: true, fromAgent: false });
  assert.equal(action.stage, 'grilling');
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 5 && c[2] === L.running));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].init.headers['anthropic-beta'], 'experimental-cc-routine-2026-04-01');
  assert.deepEqual(payloadOf(sent[0].init.body), { repo: 'phoibe/app', issue: 5, pr: null, stage: 'grilling', factory: 'phoibe/factory', models: payloadModels(null) });
});

test('a fresh lock defers the comment with a reaction', async () => {
  const gh = fakeGh({ issues: [{ number: 5, labels: [L.grilling, L.running] }], prs: [], events: { 5: [{ event: 'labeled', label: { name: L.running }, created_at: new Date(Date.now() - 10 * 60_000).toISOString() }] } });
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  const { action } = await relay.handle({ kind: 'issue', event: 'issue_comment', action: 'created', number: 5, commentId: 77, labels: [L.grilling, L.running], text: 'x', fromOwner: true });
  assert.equal(action.type, 'defer');
  assert.equal(sent.length, 0);
  assert.ok(gh.calls.some((c) => c[0] === 'react' && c[1] === 77));
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[2] === L.pending));
});

test('a stale lock (over 150 minutes) does not block', async () => {
  const gh = fakeGh({ issues: [{ number: 5, labels: [L.grilling, L.running] }], prs: [], events: { 5: [{ event: 'labeled', label: { name: L.running }, created_at: new Date(Date.now() - 200 * 60_000).toISOString() }] } });
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  const { action } = await relay.handle({ kind: 'issue', event: 'issue_comment', action: 'created', number: 5, labels: [L.grilling, L.running], text: 'x', fromOwner: true });
  assert.equal(action.type, 'fire');
});

test('spec approval queues when two builds are in flight', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.building] }, { number: 2, labels: [L.building] }, { number: 3, labels: [L.feature, L.specReview] }], prs: [] });
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet });
  const { action } = await relay.handle({ kind: 'issue', event: 'issue_comment', action: 'created', number: 3, labels: [L.feature, L.specReview], text: 'go', fromOwner: true });
  assert.equal(action.type, 'queue');
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 3 && c[2] === L.queued));
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && /file d'attente/.test(c[2])));
});

test('acceptance approval merges, frees the issue and starts the oldest queued one', async () => {
  const gh = fakeGh({
    issues: [{ number: 1, labels: [L.building] }, { number: 2, labels: [L.building] }, { number: 4, labels: [L.feature, L.queued] }],
    prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.acceptance] }],
  });
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.handle({ kind: 'pr', event: 'issue_comment', action: 'created', number: 10, labels: [], text: 'ok', fromOwner: true });
  assert.ok(gh.calls.some((c) => c[0] === 'merge' && c[1] === 10));
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 1 && c[2] === L.building));
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 4 && c[2] === L.building));
  assert.equal(payloadOf(sent[0].init.body).stage, 'build');
});

test('a message on a PR closed by hand starts nothing and merges nothing', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.building] }], prs: [{ number: 10, open: false, state: 'closed', body: 'Closes #1', head: { sha: 'abc' }, labels: [L.acceptance] }] });
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  for (const text of ['ok', 'merci, mais le bouton est trop petit']) {
    await relay.handle({ kind: 'pr', event: 'issue_comment', action: 'created', number: 10, labels: [], text, fromOwner: true });
  }
  assert.ok(!gh.calls.some((c) => c[0] === 'merge'));
  assert.equal(sent.length, 0);
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 10 && /fermée/.test(c[2])), 'the owner is told why nothing happens');
});

test('visual approval asks the workflow to run checks', async () => {
  const gh = fakeGh({ issues: [], prs: [{ number: 7, labels: [L.visualReview] }] });
  const relay = createRelay({ gh, repo: 'r', config: { ...config, stages: { ...config.stages, checks: true } }, env, log: quiet });
  const { outputs } = await relay.handle({ kind: 'pr', event: 'issue_comment', action: 'created', number: 7, labels: [], text: '👍', fromOwner: true });
  assert.deepEqual([outputs.checks, outputs.pr], ['true', '7']);
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[2] === L.checks));
});

test('github-actions runner dispatches the project workflow with the payload', async () => {
  const gh = fakeGh({ issues: [{ number: 5, labels: [L.grilling] }], prs: [] });
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config: { ...config, runner: 'github-actions' }, env: {}, fetchImpl: fetchOk(sent), log: quiet });
  await relay.handle({ kind: 'issue', event: 'issue_comment', action: 'created', number: 5, labels: [], text: 'x', fromOwner: true });
  const d = gh.calls.find((c) => c[0] === 'dispatch');
  assert.deepEqual([d[1], d[2], JSON.parse(d[3].payload).stage], ['factory.yml', 'main', 'grilling']);
  assert.equal(sent.length, 0);
});

test('the dispatched run hands the payload to the agent job', async () => {
  const relay = createRelay({ gh: fakeGh({ issues: [], prs: [] }), repo: 'r', config, env, log: quiet });
  const { outputs } = await relay.handle({ kind: 'dispatch', payload: '{"stage":"build"}' });
  assert.equal(outputs.agent, 'true');
  // Written in hex, like the preview and production values: GitHub drops a job output that spells a secret (a project
  // named like its ntfy topic), and the agent would start on an empty JSON.
  assert.match(outputs.payload, /^hex:[0-9a-f]+$/);
  assert.equal(fromJobOutput(outputs.payload), '{"stage":"build"}');
});

test('a manual run with no payload starts no agent job', async () => {
  for (const payload of ['', undefined]) {
    const relay = createRelay({ gh: fakeGh({ issues: [], prs: [] }), repo: 'r', config, env, log: quiet });
    const { action, outputs } = await relay.handle({ kind: 'dispatch', payload });
    assert.notEqual(outputs.agent, 'true', String(payload));
    assert.equal(action.type, 'ignore');
  }
});

test('a failed fire leaves the state labels untouched so the same answer works again', async () => {
  const gh = fakeGh({ issues: [{ number: 3, labels: [L.feature, L.specReview] }], prs: [] });
  const failing = async () => ({ ok: false, status: 401, text: async () => 'bad token' });
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: failing, log: quiet });
  await assert.rejects(relay.handle({ kind: 'issue', event: 'issue_comment', action: 'created', number: 3, labels: [], text: 'go', fromOwner: true }));
  assert.deepEqual((await gh.getIssue(3)).labels.map((l) => l.name), [L.feature, L.specReview]);
});

test('a failed merge sends the branch to update instead of stranding it', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.acceptance], mergeable_state: 'behind' }] });
  gh.merge = async () => { throw new Error('PUT merge -> 405'); };
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.handle({ kind: 'pr', event: 'issue_comment', action: 'created', number: 10, labels: [], text: 'ok', fromOwner: true });
  assert.equal(payloadOf(sent[0].init.body).stage, 'update-branch');
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 10 && c[2] === L.fixing));
});

test('a rate limit during the merge is re-thrown: the issue is not blocked, the owner is not told to rewrite', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.acceptance], mergeable_state: 'blocked' }] });
  gh.merge = async () => { throw new RateLimited(90_000); };
  await assert.rejects(createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet })
    .handle({ kind: 'pr', event: 'issue_comment', action: 'created', number: 10, labels: [], text: 'ok', fromOwner: true }), (e) => e.rateLimited === true);
  assert.ok(!gh.calls.some((c) => c[0] === 'add' && c[2] === L.blocked));
  assert.ok(!gh.calls.some((c) => c[0] === 'comment'));
});

test('a rate limit when starting the agent is re-thrown: no « réécrivez votre message » comment, the lock is released', async () => {
  const gh = fakeGh({ issues: [{ number: 3, labels: [L.feature, L.specReview] }], prs: [] });
  gh.dispatch = async () => { throw new RateLimited(90_000); };
  const relay = createRelay({ gh, repo: 'r', config: { ...config, runner: 'github-actions' }, env: {}, fetchImpl: fetchOk([]), log: quiet });
  await assert.rejects(relay.handle({ kind: 'issue', event: 'issue_comment', action: 'created', number: 3, labels: [], text: 'go', fromOwner: true }), (e) => e.rateLimited === true);
  assert.ok(!gh.calls.some((c) => c[0] === 'comment'));
  assert.ok(!(await gh.getIssue(3)).labels.some((l) => l.name === L.running));
});

test('releasing the lock replays the owner message written during the run', async () => {
  const start = new Date(Date.now() - 20 * 60_000).toISOString();
  const gh = fakeGh({
    issues: [{ number: 3, labels: [L.feature, L.specReview, L.running, L.pending] }], prs: [],
    events: { 3: [{ event: 'labeled', label: { name: L.running }, created_at: start }] },
    comments: { 3: [
      { user: { login: 'phoibe' }, body: 'ancienne réponse', created_at: new Date(Date.now() - 60 * 60_000).toISOString() },
      { user: { login: 'phoibe' }, body: `${AGENT_MARKER}
Spec v1`, created_at: new Date(Date.now() - 5 * 60_000).toISOString() },
      { user: { login: 'phoibe' }, body: 'go', created_at: new Date(Date.now() - 10 * 60_000).toISOString() },
    ] },
  });
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.release({ issue: 3, pr: null });
  const d = gh.calls.find((c) => c[0] === 'dispatch');
  assert.deepEqual(JSON.parse(d[3].payload), { replay: 3 });
  await relay.handle({ kind: 'replay', event: 'issues', action: 'unlabeled', removedLabel: L.running, number: 3, labels: [] }, { ownerLogin: 'phoibe' });
  assert.equal(payloadOf(sent[0].init.body).stage, 'build');
  assert.ok(!(await gh.getIssue(3)).labels.some((l) => l.name === L.pending));
});

test('release takes off no lock the agent already removed, and still replays the card (its token starts no workflow, #735)', async () => {
  const gh = fakeGh({ issues: [{ number: 3, labels: [L.specReview, L.pending] }], prs: [] });
  await createRelay({ gh, repo: 'r', config, env, log: quiet }).release({ issue: 3, pr: null });
  assert.equal(gh.calls.filter((c) => c[0] === 'remove').length, 0);
  assert.deepEqual(gh.calls.filter((c) => c[0] === 'dispatch').map((c) => JSON.parse(c[3].payload)), [{ replay: 3 }]);
});

test('a permanent merge refusal blocks with an explanation instead of looping', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.acceptance], mergeable_state: 'blocked' }] });
  gh.merge = async () => { throw new Error('PUT merge -> 405 required review'); };
  const sent = [];
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet })
    .handle({ kind: 'pr', event: 'issue_comment', action: 'created', number: 10, labels: [], text: 'ok', fromOwner: true });
  assert.equal(sent.length, 0);
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 1 && c[2] === L.blocked));
});

test('a failed fix-checks fire parks the issue as blocked', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.feature, L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.checks] }], comments: { 10: [] } });
  const failing = async () => ({ ok: false, status: 401, text: async () => 'bad token' });
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: failing, log: quiet }).report({ result: 'failure', pr: 10 });
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 1 && c[2] === L.blocked));
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && /réessaie/.test(c[2])));
});

test('an expired lock with deferred messages handles them with the new comment', async () => {
  const old = new Date(Date.now() - 200 * 60_000).toISOString();
  const gh = fakeGh({
    issues: [{ number: 3, labels: [L.feature, L.specReview, L.running, L.pending] }], prs: [],
    events: { 3: [{ event: 'labeled', label: { name: L.running }, created_at: old }] },
    comments: { 3: [{ user: { login: 'phoibe' }, body: 'ajoute un mode sombre', created_at: new Date(Date.now() - 100 * 60_000).toISOString() }] },
  });
  const sent = [];
  const { action } = await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet })
    .handle({ kind: 'issue', event: 'issue_comment', action: 'created', number: 3, labels: [], text: 'go', fromOwner: true }, { ownerLogin: 'phoibe' });
  assert.equal(action.stage, 'spec'); // "ajoute un mode sombre" + "go" is not a plain approval
});

test('checks disabled in the rules go straight to the result', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.bug, L.building] }], prs: [{ number: 7, body: 'Fixes #1', head: { sha: 's' }, labels: [L.visualReview] }] });
  const relay = createRelay({ gh, repo: 'r', config: { ...config, stages: { ...config.stages, checks: false } }, env, log: quiet });
  const { outputs } = await relay.handle({ kind: 'pr', event: 'issue_comment', action: 'created', number: 7, labels: [], text: 'ok', fromOwner: true });
  assert.notEqual(outputs.checks, 'true');
  assert.ok(gh.calls.some((c) => c[0] === 'merge'));
});

test('a report for an old commit does nothing', async () => {
  const gh = fakeGh({ issues: [], prs: [{ number: 7, body: '', head: { sha: 'new' }, labels: [] }] });
  await createRelay({ gh, repo: 'r', config, env, log: quiet }).report({ result: 'success', pr: 7, sha: 'old' });
  assert.equal(gh.calls.length, 0);
});

test('missing routine secrets explain the fix in French and release the lock', async () => {
  const gh = fakeGh({ issues: [{ number: 5, labels: [L.grilling] }], prs: [] });
  const relay = createRelay({ gh, repo: 'r', config, env: {}, log: quiet });
  await assert.rejects(relay.handle({ kind: 'issue', event: 'issue_comment', action: 'created', number: 5, labels: [L.grilling], text: 'x', fromOwner: true }));
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[2] === L.running));
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && /FACTORY_ROUTINE_URL/.test(c[2])));
});

test('green checks on a feature: the factory opens the preview first, then opens acceptance with its link', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.feature, L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.checks] }] });
  const relay = createRelay({ gh, repo: 'r', config, env, log: quiet, sleep: async () => {} });
  await relay.report({ result: 'success', pr: 10 });
  const d = gh.calls.find((c) => c[0] === 'dispatch');
  assert.deepEqual(JSON.parse(d[3].payload), { previewCheck: { pr: 10, sha: 'abc', url: 'https://preview.example' } });
  assert.ok(!gh.calls.some((c) => c[0] === 'add' && c[2] === L.acceptance), 'no recette before the preview was opened');
  await relay.report({ result: 'success', pr: 10, sha: 'abc', preview: { result: 'passed', url: 'https://preview.example' } });
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 10 && c[2] === L.acceptance));
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[2].includes('https://preview.example')));
  assert.equal(gh.calls.filter((c) => c[0] === 'dispatch').length, 1);
});

test('a preview the host protects (skipped) still goes to the recette', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.feature, L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.checks] }] });
  await createRelay({ gh, repo: 'r', config, env, log: quiet, sleep: async () => {} }).report({ result: 'success', pr: 10, sha: 'abc', preview: { result: 'skipped', url: 'https://p.example' } });
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[2] === L.acceptance));
});

test('a broken preview goes back to the agent with what is wrong, never to the owner', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.feature, L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.checks] }] });
  const sent = [];
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet, sleep: async () => {} })
    .report({ result: 'success', pr: 10, sha: 'abc', preview: { result: 'failed', detail: '/ : la page est vide', url: 'https://p.example', runId: 7 } });
  assert.equal(payloadOf(sent[0].init.body).stage, 'fix-checks');
  assert.equal(payloadOf(sent[0].init.body).previewProblem, '/ : la page est vide');
  assert.ok(!gh.calls.some((c) => c[0] === 'add' && c[2] === L.acceptance));
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 10 && c[2] === L.fixing));
  const msg = gh.calls.find((c) => c[0] === 'comment' && c[2].includes('factory-checks-failed'))[2];
  assert.match(msg, /la page est vide/);
});

test('a PR the agent marks « nothing to test » goes live on green checks, without recette or alert', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.feature, L.building] }], prs: [{ number: 10, body: `Closes #1\n${NOTHING_TO_TEST_MARKER}`, head: { sha: 'abc' } }], files: { 10: [{ filename: 'test/db.test.js' }] } });
  gh.getContent = async () => null;
  await createRelay({ gh, repo: 'r', config, env, log: quiet, sleep: async () => {} }).report({ result: 'success', pr: 10 });
  assert.ok(gh.calls.some((c) => c[0] === 'merge' && c[1] === 10));
  assert.ok(!gh.calls.some((c) => c[0] === 'add' && c[2] === L.acceptance));
  assert.ok(!gh.calls.some((c) => c[0] === 'dispatch' && /previewCheck/.test(c[3]?.payload || '')));
});

// Issue #801: a PR that grows the engine (it raises the ceiling, or says it adds a setting or a mechanism) is never
// merged alone, even when nothing changes on screen, when it is a bug fix or when the project has no preview.
test('a PR that grows the engine waits for the owner\'s « ok », whatever would have merged it alone', async () => {
  const cases = [
    { labels: [L.feature, L.building], body: `Closes #1\n${NOTHING_TO_TEST_MARKER}\n${ENGINE_GROWS_MARKER}`, files: [{ filename: 'scripts/x.mjs' }] },
    { labels: [L.bug, L.building], body: 'Closes #1', files: [{ filename: 'engine-ceiling.json' }, { filename: 'scripts/x.mjs' }] },
    { labels: [L.feature, L.building], body: `Closes #1\n${ENGINE_GROWS_MARKER}`, files: [{ filename: 'scripts/x.mjs' }] },
  ];
  for (const c of cases) {
    const gh = fakeGh({ issues: [{ number: 1, labels: c.labels }], prs: [{ number: 10, body: c.body, head: { sha: 'abc' }, labels: [L.checks] }], files: { 10: c.files } });
    gh.getContent = async () => null;
    const conf = { ...config, checks: { ...config.checks, preview: false } }; // the factory has no preview
    await createRelay({ gh, repo: 'r', config: conf, env, log: quiet, sleep: async () => {} }).report({ result: 'success', pr: 10 });
    assert.ok(!gh.calls.some((c2) => c2[0] === 'merge'), c.body);
    assert.ok(gh.calls.some((c2) => c2[0] === 'add' && c2[1] === 10 && c2[2] === L.acceptance), c.body);
  }
});

test('a PR that raises the ceiling still waits when its files could not be read once', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.bug, L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.checks] }], files: { 10: [{ filename: 'engine-ceiling.json' }] } });
  gh.getContent = async () => null;
  const real = gh.listPrFiles;
  let failed = false;
  gh.listPrFiles = async (n) => { if (!failed) { failed = true; throw new Error('502 Bad Gateway'); } return real(n); };
  await createRelay({ gh, repo: 'r', config: { ...config, checks: { ...config.checks, preview: false } }, env, log: quiet, sleep: async () => {} }).report({ result: 'success', pr: 10 });
  assert.ok(!gh.calls.some((c) => c[0] === 'merge'));
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 10 && c[2] === L.acceptance));
});

test('« nothing to test » is ignored when a screen changed', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.feature, L.building] }], prs: [{ number: 10, body: `Closes #1\n${NOTHING_TO_TEST_MARKER}`, head: { sha: 'abc' } }], files: { 10: [{ filename: 'src/App.tsx' }] } });
  gh.getContent = async () => null;
  await createRelay({ gh, repo: 'r', config: { ...config, stages: { ...config.stages, screenshots: false } }, env, log: quiet, sleep: async () => {} }).report({ result: 'success', pr: 10 });
  assert.ok(!gh.calls.some((c) => c[0] === 'merge'));
});

// Atlas Nord publishes its own previews as GitHub deployments; one whose last word is a failure (« aperçu
// indisponible ») will never turn into a preview: the job no longer waits its full 5 minutes for it.
test('a preview deployment that ended in failure stops the wait at once', async () => {
  for (const ended of ['failure', 'error', 'inactive']) {
    const gh = fakeGh({ issues: [], prs: [{ number: 10, body: '', head: { sha: 'abc' } }] });
    gh.deploymentStatuses = async () => [{ state: ended, description: 'aperçu indisponible' }, { state: 'in_progress' }];
    let waited = 0;
    const relay = createRelay({ gh, repo: 'r', config, env, log: quiet, sleep: async () => { waited++; } });
    assert.equal(await relay.previewWait({ pr: 10, sha: 'abc' }), null, ended);
    assert.equal(waited, 0, `${ended}: no wait`);
  }
});

test('a deployment still starting, or a failed one beside another in progress, is still waited for', async () => {
  const gh = fakeGh({ issues: [], prs: [{ number: 10, body: '', head: { sha: 'abc' } }] });
  let polls = 0;
  gh.deployments = async () => [{ id: 1 }, { id: 2 }];
  gh.deploymentStatuses = async (id) => (id === 1 ? [{ state: 'failure' }] : ++polls < 3 ? [{ state: 'in_progress' }] : [{ state: 'success', environment_url: 'https://late.example' }]);
  let waited = 0;
  const relay = createRelay({ gh, repo: 'r', config, env, log: quiet, sleep: async () => { waited++; } });
  assert.equal(await relay.previewWait({ pr: 10, sha: 'abc' }), 'https://late.example');
  assert.ok(waited >= 2);
});

test('when no preview shows up, the acceptance message names no host in particular', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.feature, L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.checks] }] });
  gh.deploymentStatuses = async () => [{ state: 'pending' }];
  const relay = createRelay({ gh, repo: 'r', config, env, log: quiet, sleep: async () => {} });
  await relay.report({ result: 'success', pr: 10 });
  const check = JSON.parse(gh.calls.find((c) => c[0] === 'dispatch')[3].payload).previewCheck;
  // The preview job waits for it outside the queue lock, finds nothing, and the report goes on.
  const url = await relay.previewWait(check);
  assert.equal(url, null);
  await relay.report({ result: 'success', pr: 10, sha: 'abc', preview: { result: 'skipped', url } });
  const msg = gh.calls.find((c) => c[0] === 'comment')[2];
  assert.match(msg, /pas trouvé de preview/);
  assert.match(msg, /hébergeur/);
  assert.doesNotMatch(msg, /Vercel|README/);
});

test('green checks on a project without previews merge directly: nothing to try', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.feature, L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' } }], deployments: [{ id: 1, environment: 'github-pages' }] });
  let waited = 0;
  const relay = createRelay({ gh, repo: 'r', config, env, log: quiet, sleep: async () => { waited++; } });
  await relay.report({ result: 'success', pr: 10 });
  assert.ok(gh.calls.some((c) => c[0] === 'merge' && c[1] === 10));
  assert.ok(!gh.calls.some((c) => c[0] === 'add' && c[2] === L.acceptance));
  assert.match(gh.calls.find((c) => c[0] === 'comment')[2], /pas de preview/);
  assert.equal(waited, 0);
});

test('green checks on a bug merge directly', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.bug, L.building] }], prs: [{ number: 10, body: 'Fixes #1', head: { sha: 'abc' } }] });
  const relay = createRelay({ gh, repo: 'r', config, env, log: quiet });
  await relay.report({ result: 'success', pr: 10 });
  assert.ok(gh.calls.some((c) => c[0] === 'merge'));
});

test('red checks fire a fix, then block after maxLoops failures', async () => {
  const state = { issues: [{ number: 1, labels: [L.feature, L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' } }], comments: { 10: [] } };
  let gh = fakeGh(state);
  const sent = [];
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet }).report({ result: 'failure', pr: 10 });
  assert.equal(payloadOf(sent[0].init.body).stage, 'fix-checks');
  state.comments[10] = [1, 2, 3].map(() => ({ body: CHECKS_FAILED_MARKER }));
  await gh.removeLabel(10, L.fixing); // the agent hands its fix back to the checks (stages/fix-checks.md)
  gh = fakeGh(state);
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet }).report({ result: 'failure', pr: 10 });
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 1 && c[2] === L.blocked));
});

test('failures before a reset marker are not counted again', async () => {
  const state = { issues: [{ number: 1, labels: [L.feature, L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' } }],
    comments: { 10: [{ body: CHECKS_FAILED_MARKER }, { body: CHECKS_FAILED_MARKER }, { body: CHECKS_FAILED_MARKER }, { body: '<!-- factory-checks-reset -->' }] } };
  const sent = [];
  await createRelay({ gh: fakeGh(state), repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet }).report({ result: 'failure', pr: 10 });
  assert.equal(payloadOf(sent[0].init.body).stage, 'fix-checks');
});

test('eventFromPayload flags issues opened less than a minute ago', () => {
  const p = (created) => ({ action: 'labeled', label: { name: 'factory:project' }, repository: { owner: { login: 'phoibe' } }, sender: { login: 'phoibe' }, issue: { number: 2, labels: [], body: '', created_at: created } });
  const now = Date.parse('2026-11-03T18:04:30Z');
  assert.equal(eventFromPayload('issues', p('2026-11-03T18:04:09Z'), now).openedRecently, true);
  assert.equal(eventFromPayload('issues', p('2026-11-03T17:00:00Z'), now).openedRecently, false);
});

test('vercelPreview reads the preview link from the Vercel bot comment once ready', async () => {
  const { vercelPreview } = await import('../scripts/relay.mjs');
  const row = (status) => `| [habitudes](https://vercel.com/x/habitudes) | ![${status}](https://vercel.com/static/status/${status.toLowerCase()}.svg) [${status}](https://vercel.com/x/1) | [Preview](https://habitudes-git-b-x.vercel.app) | now |`;
  assert.equal(vercelPreview([{ user: { login: 'vercel[bot]' }, body: row('Ready') }]), 'https://habitudes-git-b-x.vercel.app');
  assert.equal(vercelPreview([{ user: { login: 'vercel[bot]' }, body: row('Building') }]), null);
  assert.equal(vercelPreview([{ user: { login: 'someone' }, body: row('Ready') }]), null);
});

test('report posts the Fabrication comment from the journal and lists missing skills as alerts', async () => {
  const gh = fakeGh({ issues: [{ number: 5, labels: [L.building] }], prs: [{ number: 10, labels: [L.checks], head: { sha: 'abc' }, body: 'Closes #5' }] });
  const journal = [{ t: '1', kind: 'run', stage: 'build' }, { t: '2', kind: 'skill', name: 'writing-plans' }].map((e) => JSON.stringify(e)).join('\n');
  gh.getContent = async (path, ref) => {
    assert.equal(ref, 'abc');
    if (path === '.factory/journal/s1.jsonl') return { content: Buffer.from(journal).toString('base64') };
    return null;
  };
  gh.listPrFiles = async () => [{ filename: 'src/lib/x.ts' }, { filename: '.factory/journal/s1.jsonl', status: 'added' }];
  gh.updateComment = async () => assert.fail('no previous comment');
  const relay = createRelay({ gh, repo: 'r', config: { ...config, stages: { ...config.stages, plan: true, tdd: true, review: true } }, env, log: quiet });
  const { ui } = await relay.fabrication(10, await gh.getPr(10));
  assert.equal(ui, false);
  const posted = gh.calls.find((c) => c[0] === 'comment' && c[1] === 10);
  assert.match(posted[2], /## Fabrication/);
  assert.match(posted[2], /Alertes[\s\S]*requesting-code-review/);
  assert.ok(!gh.calls.some((c) => ['add', 'remove'].includes(c[0]) && c.includes('factory:skills-alert')), 'no label');
});

function prWithSkippedSteps(comments = []) {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.feature, L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.checks] }], comments: { 10: comments } });
  const journal = [{ t: '1', kind: 'run', stage: 'build' }, { t: '2', kind: 'skill', name: 'writing-plans' }, { t: '3', kind: 'skill', name: 'test-driven-development' },
    { t: '4', kind: 'test', ok: false }, { t: '5', kind: 'test', ok: true }].map((e) => JSON.stringify(e)).join('\n');
  gh.getContent = async () => ({ content: Buffer.from(journal).toString('base64') });
  gh.listPrFiles = async () => [{ filename: 'app/page.tsx' }, { filename: '.factory/journal/s1.jsonl', status: 'added' }];
  gh.updateComment = async () => {};
  return gh;
}
const SHOTS = { body: '<!-- factory-agent -->\n| Écran | ![x](https://github.com/r/blob/claude/factory-assets/pr-10/a.png) |', user: { login: 'claude[bot]' } };
const allStages = { ...config, stages: { ...config.stages, plan: true, tdd: true, review: true, designPass: true } };

test('a PR whose journal lacks the review gets its Fabrication alert, no label and no catch-up run', async () => {
  const gh = prWithSkippedSteps([SHOTS]);
  const sent = [];
  await createRelay({ gh, repo: 'r', config: allStages, env, fetchImpl: fetchOk(sent), log: quiet, sleep: async () => {} }).report({ result: 'success', pr: 10, preview: { result: 'passed', url: 'https://p.example' } });
  assert.ok(!sent.some((x) => /"stage":"skills-fix"/.test(JSON.parse(x.init.body).text)), 'no catch-up run');
  const fab = gh.calls.find((c) => c[0] === 'comment' && c[1] === 10 && /## Fabrication/.test(c[2]));
  assert.match(fab[2], /Alertes[\s\S]*requesting-code-review/);
  assert.ok(!gh.calls.some((c) => c.includes('factory:skills-alert')), 'no label');
  assert.ok(!gh.calls.some((c) => c[0] === 'comment' && /factory-skills-fix/.test(c[2])));
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[2] === L.acceptance), 'the PR goes on to the recette');
});

test('green checks on a visible change with no captures shown: an alert in the Fabrication, no catch-up run', async () => {
  const gh = prWithSkippedSteps([{ body: 'see claude/factory-assets', user: { login: 'stranger' }, author_association: 'NONE' }]);
  const journal = [{ t: '1', kind: 'run', stage: 'build' }, { t: '2', kind: 'skill', name: 'writing-plans' }, { t: '3', kind: 'skill', name: 'test-driven-development' },
    { t: '4', kind: 'skill', name: 'requesting-code-review' }, { t: '5', kind: 'skill', name: 'impeccable' }, { t: '6', kind: 'test', ok: false }, { t: '7', kind: 'test', ok: true }].map((e) => JSON.stringify(e)).join('\n');
  gh.getContent = async (path) => (path.startsWith('.factory/journal/') ? { content: Buffer.from(journal).toString('base64') } : null);
  const sent = [];
  await createRelay({ gh, repo: 'r', config: allStages, env: { ...env }, fetchImpl: fetchOk(sent), log: quiet, sleep: async () => {} }).report({ result: 'success', pr: 10 });
  assert.ok(!sent.some((x) => /"stage":"skills-fix"/.test(JSON.parse(x.init.body).text)));
  const fab = gh.calls.filter((c) => c[0] === 'comment' && c[1] === 10 && /## Fabrication/.test(c[2])).at(-1);
  assert.match(fab[2], /Alertes[\s\S]*[Cc]aptures/, "a stranger naming the captures branch does not stand for the captures");
});

test('the Fabrication alerts a build without its changelog entry in a project that keeps a CHANGELOG, and only there', async () => {
  const journal = [{ t: '1', kind: 'run', stage: 'build' }, { t: '2', kind: 'skill', name: 'test-driven-development' }, { t: '3', kind: 'skill', name: 'requesting-code-review' },
    { t: '4', kind: 'test', ok: false }, { t: '5', kind: 'test', ok: true }].map((e) => JSON.stringify(e)).join('\n');
  const body = async (changelog, files = []) => {
    const gh = fakeGh({ issues: [{ number: 5, labels: [L.building] }], prs: [{ number: 10, labels: [L.checks], head: { sha: 'abc' }, base: { sha: 'b0' }, body: 'Closes #5' }] });
    gh.getContent = async (path, ref) => {
      if (path.startsWith('.factory/journal/')) return { content: Buffer.from(journal).toString('base64') };
      if (changelog === 'throws') throw new Error('500');
      return path === changelog && ref === 'b0' ? { content: Buffer.from('# Journal').toString('base64') } : null;
    };
    gh.listPrFiles = async () => [{ filename: 'lib/x.ts' }, ...files.map((filename) => ({ filename })), { filename: '.factory/journal/s1.jsonl', status: 'added' }];
    await createRelay({ gh, repo: 'r', config: { ...config, stages: { ...config.stages, tdd: true, review: true } }, env, log: quiet }).fabrication(10, await gh.getPr(10));
    return gh.calls.find((c) => c[0] === 'comment' && c[1] === 10)[2];
  };
  assert.match(await body('docs/CHANGELOG.md'), /Alertes[\s\S]*journal des changements/i);
  assert.doesNotMatch(await body('docs/CHANGELOG.md', ['docs/changelog.d/5.md']), /Alertes[\s\S]*journal des changements/i);
  assert.doesNotMatch(await body(null), /journal des changements/i, 'a project without CHANGELOG');
  assert.doesNotMatch(await body('throws'), /journal des changements/i, 'unknown: nothing said');
});

test("the owner's pasted screenshots are copied for the agent and listed in its payload", async () => {
  const gh = fakeGh({ issues: [{ number: 5, labels: [L.feature, L.grilling] }], prs: [] });
  const id = '7b4bb623-1dff-4e0c-b757-acb063a58ce1';
  Object.assign(gh, {
    getIssueHtml: async () => ({ user: { login: 'phoibe' }, body_html: `<img src="https://private-user-images.githubusercontent.com/1/2-${id}.png?jwt=x">` }),
    listCommentsHtml: async () => [],
    getBranch: async () => ({}),
    getContent: async () => ({ sha: '1' }),
  });
  const sent = [];
  const relay = createRelay({ gh, repo: 'phoibe/app', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.handle({ kind: 'issue', event: 'issue_comment', action: 'created', number: 5, labels: [L.feature, L.grilling], text: 'regarde', fromOwner: true });
  const payload = payloadOf(sent[0].init.body);
  assert.deepEqual(payload.attachments, [`attachments/5/${id}.png`]);
});

test('blocked cards do not hold a place; a blocked card answered while full goes to the queue, then resumes', async () => {
  const gh = fakeGh({
    issues: [{ number: 1, labels: [L.feature, L.building] }, { number: 2, labels: [L.feature, L.building] }, { number: 3, labels: [L.feature, L.building, L.blocked] }, { number: 4, labels: [L.feature, L.building, L.blocked] }],
    prs: [],
  });
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  const { action } = await relay.handle({ kind: 'issue', event: 'issue_comment', action: 'created', number: 3, labels: [L.feature, L.building, L.blocked], text: 'réessaie', fromOwner: true });
  assert.equal(action.type, 'queue');
  assert.equal(sent.length, 0);
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 3 && c[2] === L.queued));
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 3 && c[2] === L.blocked));
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 3 && /file d'attente/.test(c[2])));
  // A place frees up (card 1 opens its PR): the card resumes (not a fresh build).
  gh.getPr = async () => ({ number: 10, body: 'Closes #1', head: { sha: 'abc' }, labels: [] });
  await relay.handle({ kind: 'pr', event: 'pull_request', action: 'opened', number: 10, labels: [], fromOwner: true, open: true });
  assert.equal(payloadOf(sent[0].init.body).stage, 'resume');
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 3 && c[2] === L.building));
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 3 && c[2] === L.resumeQueued));
});

test('a blocked card with a free place resumes right away', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.feature, L.building] }, { number: 3, labels: [L.feature, L.building, L.blocked] }], prs: [] });
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  const { action } = await relay.handle({ kind: 'issue', event: 'issue_comment', action: 'created', number: 3, labels: [L.feature, L.building, L.blocked], text: 'réessaie', fromOwner: true });
  assert.equal(action.stage, 'resume');
  assert.equal(sent.length, 1);
});

test("the owner's answer on a blocked PR unblocks its issue too", async () => {
  const gh = fakeGh({ issues: [{ number: 5, labels: [L.feature, L.building, L.blocked] }], prs: [{ number: 15, body: 'Closes #5', head: { sha: 'abc' }, labels: [L.blocked] }] });
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet });
  const { action } = await relay.handle({ kind: 'pr', event: 'issue_comment', action: 'created', number: 15, labels: [L.blocked], text: "c'est réglé", fromOwner: true });
  assert.equal(action.stage, 'resume');
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 15 && c[2] === L.blocked));
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 5 && c[2] === L.blocked));
});

test('checks stopped by the time limit count as a failure, so the PR never sits silently in the checks lane', async () => {
  const state = { issues: [{ number: 1, labels: [L.feature, L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' } }], comments: { 10: [] } };
  const gh = fakeGh(state);
  const sent = [];
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet }).report({ result: 'cancelled', pr: 10, sha: 'abc', started: Date.now() / 1000 - 71 * 60 });
  assert.equal(payloadOf(sent[0].init.body).stage, 'fix-checks');
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && /dépassé la durée maximale réglée dans Paramètres \(30 min\)/.test(c[2]) && /aucun contrôle n'a échoué/.test(c[2])));
});

test('still over the time limit after the last try: the owner reads that the set limit was exceeded, not that tests fail', async () => {
  const failed = Array.from({ length: 3 }, () => ({ body: `${CHECKS_FAILED_MARKER}\nx`, user: { login: 'github-actions[bot]' } }));
  const state = { issues: [{ number: 1, labels: [L.feature, L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' } }], comments: { 10: failed } };
  const gh = fakeGh(state);
  await createRelay({ gh, repo: 'r', config: { ...config, checksMinutes: 90 }, env, fetchImpl: fetchOk([]), log: quiet }).report({ result: 'cancelled', pr: 10, sha: 'abc', started: Date.now() / 1000 - 191 * 60 });
  const said = gh.calls.filter((c) => c[0] === 'comment').map((c) => c[2]).join('\n');
  assert.match(said, /durée maximale réglée dans Paramètres \(90 min\)/);
  assert.match(said, /dépassent encore la durée maximale réglée dans Paramètres \(90 min\) après 3 tentatives/);
  assert.doesNotMatch(said, /échouent encore/);
});

test('a time limit set under 28 min in Paramètres: checks cancelled at that limit are a hung test, not a replaced run', async () => {
  const state = { issues: [{ number: 1, labels: [L.feature, L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' } }], comments: { 10: [] } };
  const gh = fakeGh(state);
  const sent = [];
  await createRelay({ gh, repo: 'r', config: { ...config, checksMinutes: 15 }, env, fetchImpl: fetchOk(sent), log: quiet }).report({ result: 'cancelled', pr: 10, sha: 'abc', started: Date.now() / 1000 - 40 * 60 });
  assert.equal(payloadOf(sent[0]?.init.body || '{}').stage, 'fix-checks');
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && /durée maximale réglée dans Paramètres \(15 min\)/.test(c[2])));
});

test('checks cancelled early under a short time limit are still a replaced run', async () => {
  const state = { issues: [{ number: 1, labels: [L.feature, L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' } }], comments: { 10: [] } };
  const sent = [];
  await createRelay({ gh: fakeGh(state), repo: 'r', config: { ...config, checksMinutes: 15 }, env, fetchImpl: fetchOk(sent), log: quiet }).report({ result: 'cancelled', pr: 10, sha: 'abc', started: Date.now() / 1000 - 5 * 60 });
  assert.equal(sent.length, 0);
});

// Issue #706: the job's own limit is a backstop for two passes (2 × checksMinutes + 10): a run cancelled before it
// was replaced by a newer one, even after more than one pass's limit.
test('checks cancelled after one pass\'s limit but before the backstop are still a replaced run', async () => {
  const state = { issues: [{ number: 1, labels: [L.feature, L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' } }], comments: { 10: [] } };
  const sent = [];
  await createRelay({ gh: fakeGh(state), repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet }).report({ result: 'cancelled', pr: 10, sha: 'abc', started: Date.now() / 1000 - 40 * 60 });
  assert.equal(sent.length, 0);
});

test('checks cancelled because the PR changed are ignored (a newer run reports)', async () => {
  const state = { issues: [{ number: 1, labels: [L.feature, L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'new' } }], comments: { 10: [] } };
  const sent = [];
  await createRelay({ gh: fakeGh(state), repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet }).report({ result: 'cancelled', pr: 10, sha: 'old' });
  assert.equal(sent.length, 0);
});

test('a run is named for the session list and its link is kept in one comment on the card', async () => {
  const gh = fakeGh({ issues: [{ number: 5, labels: [L.feature, L.grilling] }], prs: [] });
  const sent = [];
  const relay = createRelay({ gh, repo: 'phoibe/habitudes', config, env, fetchImpl: fetchOk(sent), log: quiet });
  const msg = { kind: 'issue', event: 'issue_comment', action: 'created', number: 5, labels: [L.feature, L.grilling], text: '1 oui', fromOwner: true };
  await relay.handle(msg);
  assert.equal(JSON.parse(sent[0].init.body).text.split('\n')[0], 'habitudes · issue #5 · Questions');
  const note = gh.calls.find((c) => c[0] === 'comment' && c[1] === 5);
  assert.match(note[2], /factory-session[\s\S]*Questions[\s\S]*\(https:\/\/claude\.ai\/code\/s\)/);
  const updated = [];
  gh.listComments = async () => [{ id: 9, body: note[2] }];
  gh.updateComment = async (id, body) => updated.push(id);
  gh.issues = undefined;
  await relay.handle(msg);
  assert.deepEqual(updated, [9]);
});

test('a bare « Approve » review counts as an approval, a review with only inline comments says nothing', () => {
  const pr = { number: 3, labels: [{ name: L.acceptance }] };
  const mk = (review) => eventFromPayload('pull_request_review', { action: 'submitted', repository: { owner: { login: 'phoibe' } }, pull_request: pr, review: { user: { login: 'phoibe' }, ...review } });
  assert.equal(mk({ body: '', state: 'approved' }).text, 'ok');
  assert.equal(mk({ body: '', state: 'commented' }).text, '');
  assert.equal(mk({ body: 'Change le titre', state: 'commented' }).text, 'Change le titre');
});

test('checks cancelled early by a newer run on the same commit are not a hung test', async () => {
  const state = { issues: [{ number: 1, labels: [L.feature, L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.checks] }], comments: { 10: [] } };
  const gh = fakeGh(state);
  const sent = [];
  const now = Date.now();
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet }).report({ result: 'cancelled', pr: 10, sha: 'abc', started: now / 1000 - 120, now });
  assert.equal(sent.length, 0);
  assert.ok(!gh.calls.some((c) => c[0] === 'comment'));
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet }).report({ result: 'cancelled', pr: 10, sha: 'abc', started: now / 1000 - 71 * 60, now });
  assert.equal(payloadOf(sent[0].init.body).stage, 'fix-checks');
});

test('after its own merge the relay starts the workflows the push would have started (a bot push starts none)', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.acceptance] }] });
  gh.listPrFiles = async () => [{ filename: 'panel/style.css' }, { filename: 'factory.config.json' }];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet });
  await relay.handle({ kind: 'pr', event: 'issue_comment', action: 'created', number: 10, labels: [], text: 'ok', fromOwner: true });
  const dispatched = gh.calls.filter((c) => c[0] === 'dispatch').map((c) => c[1]);
  assert.ok(dispatched.includes('pages.yml'));
  assert.ok(dispatched.includes('factory-sync.yml'));
});

test('a project without those workflows still merges cleanly', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.acceptance] }] });
  gh.dispatch = async () => { throw new Error('HTTP 404'); };
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet });
  await relay.handle({ kind: 'pr', event: 'issue_comment', action: 'created', number: 10, labels: [], text: 'ok', fromOwner: true });
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && /fusionné/.test(c[2])));
});

test("a merge frees its place even while GitHub's issue list still shows the old label", async () => {
  const gh = fakeGh({
    issues: [{ number: 1, labels: [L.building] }, { number: 2, labels: [L.building] }, { number: 4, labels: [L.feature, L.queued] }],
    prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.acceptance] }],
  });
  // A stale list: issue 1 is still listed as building after its label was removed.
  const stale = gh.listIssues;
  gh.listIssues = async (q) => (q.labels === L.building ? [{ number: 1, labels: [{ name: L.building }] }, { number: 2, labels: [{ name: L.building }] }] : stale(q));
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.handle({ kind: 'pr', event: 'issue_comment', action: 'created', number: 10, labels: [], text: 'ok', fromOwner: true });
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 4 && c[2] === L.building));
});

test('the regular tick sends a PR stuck in conflict (no checks can start) to a branch update', async () => {
  const gh = fakeGh({
    issues: [{ number: 52, labels: [L.feature, L.building] }, { number: 61, labels: [L.checks], pull_request: {} }],
    prs: [{ number: 61, state: 'open', mergeable_state: 'dirty', body: 'Closes #52', head: { sha: 'abc' }, labels: [L.checks] }],
  });
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.handle({ kind: 'tick', event: 'schedule', labels: [], fromOwner: false });
  assert.equal(payloadOf(sent[0].init.body).stage, 'update-branch');
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 61 && c[2] === L.checks));
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 61 && c[2] === L.fixing));
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 61 && /conflit/.test(c[2])));
});

test('the regular tick leaves a mergeable PR in its checks alone', async () => {
  const gh = fakeGh({ issues: [{ number: 61, labels: [L.checks], pull_request: {} }], prs: [{ number: 61, state: 'open', mergeable_state: 'clean', body: '', head: { sha: 'abc' } }] });
  const sent = [];
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet }).handle({ kind: 'tick', event: 'schedule', labels: [], fromOwner: false });
  assert.equal(sent.length, 0);
});

test('right after the factory merges a PR, a PR it put in conflict goes to a branch update', async () => {
  const gh = fakeGh({
    issues: [{ number: 1, labels: [L.building] }, { number: 52, labels: [L.feature, L.building] }, { number: 61, labels: [L.checks], pull_request: {} }],
    prs: [
      { number: 10, state: 'open', body: 'Closes #1', head: { sha: 'abc' }, labels: [L.acceptance] },
      { number: 61, state: 'open', mergeable_state: 'dirty', body: 'Closes #52', head: { sha: 'def' }, labels: [L.checks] },
    ],
  });
  // GitHub has not computed mergeability yet on the first read.
  const getPr = gh.getPr;
  let reads = 0;
  gh.getPr = async (n) => (n === 61 && reads++ === 0 ? { ...(await getPr(n)), mergeable_state: 'unknown' } : getPr(n));
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet, sleep: async () => {} });
  await relay.handle({ kind: 'pr', event: 'issue_comment', action: 'created', number: 10, labels: [], text: 'ok', fromOwner: true });
  assert.ok(gh.calls.some((c) => c[0] === 'merge' && c[1] === 10));
  assert.ok(sent.some((s) => payloadOf(s.init.body).stage === 'update-branch' && payloadOf(s.init.body).pr === 61));
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 61 && c[2] === L.fixing));
});

test('a PR merged by hand also unsticks the PRs it put in conflict', async () => {
  const gh = fakeGh({
    issues: [{ number: 52, labels: [L.feature, L.building] }, { number: 61, labels: [L.checks], pull_request: {} }],
    prs: [{ number: 61, state: 'open', mergeable_state: 'dirty', body: 'Closes #52', head: { sha: 'def' }, labels: [L.checks] }],
  });
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.handle({ kind: 'pr', event: 'pull_request', action: 'closed', number: 10, labels: [], fromOwner: true });
  assert.equal(payloadOf(sent[0].init.body).stage, 'update-branch');
});

test('a « go » that ends the questions of a picked feature lets the next feature start in the same run', async () => {
  // demo-app2, 2026-11-06: #39 left its questions, 4 places were free, and #40 waited hours for the scheduled tick.
  const gh = fakeGh({ issues: [
    { number: 39, labels: [L.feature, L.autoPicked, L.specReview], created_at: '2026-01-01T00:00:00Z', user: { login: 'phoibe' } },
    { number: 40, labels: [L.feature], created_at: '2026-01-02T00:00:00Z', user: { login: 'phoibe' } },
  ], prs: [] });
  const sent = [];
  const relay = createRelay({ gh, repo: 'phoibe/app', config: { ...config, maxParallel: 5, autoPick: true, maxQuestions: 1 }, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.handle({ kind: 'issue', event: 'issue_comment', action: 'created', number: 39, labels: [L.feature, L.autoPicked, L.specReview], text: 'go', fromOwner: true, fromAgent: false });
  assert.deepEqual(sent.map((s) => [payloadOf(s.init.body).issue, payloadOf(s.init.body).stage]), [[39, 'build'], [40, 'grilling']]);
});

test('any event starts a queued card when a place is free, without waiting for the rare scheduled tick', async () => {
  const gh = fakeGh({ issues: [{ number: 7, labels: [L.feature, L.grilling] }, { number: 8, labels: [L.feature, L.queued] }], prs: [] });
  const sent = [];
  const relay = createRelay({ gh, repo: 'phoibe/app', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.handle({ kind: 'issue', event: 'issue_comment', action: 'created', number: 7, labels: [L.feature, L.grilling], text: 'note', fromOwner: false, fromApp: true, fromAgent: true });
  assert.ok(sent.some((s) => payloadOf(s.init.body).issue === 8 && payloadOf(s.init.body).stage === 'build'));
});

test('a tick checks the queue once, not twice', async () => {
  const gh = fakeGh({ issues: [{ number: 8, labels: [L.feature, L.queued] }, { number: 9, labels: [L.feature, L.queued] }], prs: [] });
  const sent = [];
  const relay = createRelay({ gh, repo: 'phoibe/app', config: { ...config, maxParallel: 1 }, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.handle({ kind: 'tick', event: 'schedule', number: null, labels: [], fromOwner: false });
  assert.deepEqual(sent.map((s) => payloadOf(s.init.body).issue), [8]);
});

test('a PR merged by hand closes its issue at once, which frees its place', async () => {
  // demo-app2 #56, 2026-11-06: PR 59 merged by hand, #56 kept factory:building and held a place.
  const gh = fakeGh({
    issues: [{ number: 56, labels: [L.feature, L.building] }, { number: 59, labels: [L.checks], pull_request: {} }, { number: 60, labels: [L.feature, L.queued] }],
    prs: [{ number: 59, state: 'closed', merged_at: '2026-11-06T14:51:42Z', body: 'Closes #56', head: { sha: 'a' }, labels: [L.checks] }],
  });
  const sent = [];
  const relay = createRelay({ gh, repo: 'phoibe/app', config: { ...config, maxParallel: 1 }, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.handle({ kind: 'pr', event: 'pull_request', action: 'closed', number: 59, labels: [L.checks], fromOwner: true });
  assert.ok(gh.calls.some((c) => c[0] === 'close' && c[1] === 56));
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 59 && c[2] === L.checks));
  assert.ok(sent.some((s) => payloadOf(s.init.body).issue === 60));
});

// ---- auto-pick ----
const pickConfig = { ...config, autoPick: true, maxQuestions: 1, stages: { grilling: true, acceptance: true } };
async function runPick(issues, cfg = pickConfig) {
  const gh = fakeGh({ issues, prs: [] });
  const sent = [];
  const relay = createRelay({ gh, repo: 'phoibe/app', config: cfg, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.dequeue();
  const started = sent.map((s) => payloadOf(s.init.body));
  return { gh, started };
}
const fi = (number, ...labels) => ({ number, labels, created_at: `2026-01-${String(number).padStart(2, '0')}T00:00:00Z`, user: { login: 'phoibe' } });
// The same issue, opened by someone else (`author_association` is what GitHub says of their rights on the repository).
const by = (issue, login, author_association) => ({ ...issue, user: { login }, author_association });

test('autoPick never takes a stranger\'s request (issue #564)', async () => {
  // On a public project anyone can open an issue through the form, which labels it: it waits for the owner.
  const issues = [by(fi(1, L.bug), 'stranger', 'NONE'), by(fi(2, L.feature), 'passerby', 'CONTRIBUTOR'), by(fi(3, L.bug, L.kept), 'stranger', 'NONE')];
  const { gh, started } = await runPick(issues, { ...pickConfig, maxParallel: 5, maxQuestions: 3 });
  assert.deepEqual(started, []);
  assert.deepEqual(gh.calls, []);
});

test('autoPick takes the owner\'s, a collaborator\'s and the factory\'s own requests', async () => {
  const issues = [by(fi(1, L.bug), 'Phoibe', 'OWNER'), by(fi(2, L.bug), 'alice', 'COLLABORATOR'), by(fi(3, L.bug), 'github-actions[bot]', 'CONTRIBUTOR'),
    by(fi(4, L.bug), 'claude[bot]', 'NONE'), by(fi(5, L.bug), 'stranger', 'NONE')];
  const { started } = await runPick(issues, { ...pickConfig, maxParallel: 5 });
  assert.deepEqual(started.map((p) => p.issue), [1, 2, 3, 4]);
});

test('a stranger\'s issue opened through the form starts nothing, even in the run of its own opening event (issue #564)', async () => {
  const issue = { number: 7, title: 'Ça plante', body: '', labels: [L.bug], created_at: '2026-01-07T00:00:00Z', user: { login: 'stranger' }, author_association: 'NONE' };
  const gh = fakeGh({ issues: [issue], prs: [] });
  const sent = [];
  const relay = createRelay({ gh, repo: 'phoibe/app', config: pickConfig, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.handle(eventFromPayload('issues', { action: 'opened', repository: { owner: { login: 'phoibe' } }, sender: { login: 'stranger' },
    issue: { ...issue, state: 'open', labels: [{ name: L.bug }] } }));
  assert.equal(sent.length, 0);
  assert.ok(!issue.labels.includes(L.autoPicked) && !issue.labels.includes(L.building));
});

test('autoPick off: a free slot and an open issue start nothing', async () => {
  const { started } = await runPick([fi(1, L.feature)], { ...pickConfig, autoPick: false });
  assert.equal(started.length, 0);
});

test('autoPick picks a bug before an older feature, and comments on it', async () => {
  const { gh, started } = await runPick([fi(1, L.feature), fi(2, L.bug)], { ...pickConfig, maxParallel: 1 });
  assert.deepEqual(started.map((p) => [p.issue, p.stage]), [[2, 'bugfix']]);
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 2 && c.includes(L.building)));
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 2 && c.includes(L.autoPicked)));
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 2 && /prise d'elle-même/.test(c[2])));
});

test('autoPick: urgent goes first, a feature starts by grilling and holds back other features', async () => {
  const { started } = await runPick([fi(1, L.feature), fi(2, L.bug), fi(3, L.feature, L.urgent), fi(4, L.feature, L.urgent)], { ...pickConfig, maxParallel: 3 });
  assert.deepEqual(started.map((p) => [p.issue, p.stage]), [[3, 'grilling'], [2, 'bugfix']]);
});

test('autoPick never takes held, running, waiting, question, project or release issues', async () => {
  const issues = [fi(1, L.feature, L.noPick), fi(2, L.question), fi(3, L.project), fi(4, 'factory:release'), fi(5, L.feature, L.grilling),
    fi(6, L.feature, L.specReview), fi(7, L.bug, L.blocked), fi(9, L.feature, L.running), fi(10, L.audit), fi(11, 'enhancement'), fi(12, L.uiPolish)];
  const { started } = await runPick(issues, { ...pickConfig, maxParallel: 20 });
  assert.deepEqual(started, []);
});

test('autoPick takes nothing when the factory is full', async () => {
  const { started } = await runPick([fi(1, L.building), fi(2, L.building), fi(3, L.bug)]);
  assert.equal(started.length, 0);
});

test('autoPick starts the queue first and picks only for the slots left', async () => {
  const { started } = await runPick([fi(5, L.feature, L.queued), fi(1, L.bug), fi(2, L.bug)]);
  assert.deepEqual(started.map((p) => p.issue), [5, 1]);
});

test('autoPick stops picking features while an auto-picked one waits for the owner', async () => {
  const { started } = await runPick([fi(1, L.feature, L.autoPicked, L.grilling), fi(2, L.feature), fi(3, L.bug)]);
  assert.deepEqual(started.map((p) => p.issue), [3]);
});

test('maxQuestions 2: one picked feature waiting for the owner still lets one more feature be picked', async () => {
  const { started } = await runPick([fi(1, L.feature, L.autoPicked, L.grilling), fi(2, L.feature), fi(3, L.feature)], { ...pickConfig, maxParallel: 5, maxQuestions: 2 });
  assert.deepEqual(started.map((p) => [p.issue, p.stage]), [[2, 'grilling']]);
});

test('maxQuestions 2: two picked features waiting stop features, bugs are still picked', async () => {
  const { started } = await runPick([fi(1, L.feature, L.autoPicked, L.grilling), fi(2, L.feature, L.autoPicked, L.specReview), fi(3, L.feature), fi(4, L.bug)], { ...pickConfig, maxParallel: 5, maxQuestions: 2 });
  assert.deepEqual(started.map((p) => p.issue), [4]);
});

test('maxQuestions 2: two features can be picked in the same round, not a third', async () => {
  const { started } = await runPick([fi(1, L.feature), fi(2, L.feature), fi(3, L.feature)], { ...pickConfig, maxParallel: 5, maxQuestions: 2 });
  assert.deepEqual(started.map((p) => p.issue), [1, 2]);
});

test('maxQuestions lowered below the features already waiting: nothing is stopped, no new feature', async () => {
  const { gh, started } = await runPick([fi(1, L.feature, L.autoPicked, L.grilling), fi(2, L.feature, L.autoPicked, L.grilling), fi(3, L.feature)], { ...pickConfig, maxParallel: 5, maxQuestions: 1 });
  assert.deepEqual(started, []);
  assert.ok(!gh.calls.some((c) => c[0] === 'remove' && [1, 2].includes(c[1])));
});

test('maxQuestions with room left still stops at the free slots', async () => {
  const { started } = await runPick([fi(1, L.feature, L.autoPicked, L.grilling), fi(2, L.feature), fi(3, L.feature)], { ...pickConfig, maxParallel: 2, maxQuestions: 3 });
  assert.deepEqual(started.map((p) => p.issue), [2]);
});

test('maxQuestions missing from the config: 2 by default', async () => {
  const { maxQuestions, ...cfg } = pickConfig;
  const { started } = await runPick([fi(1, L.feature), fi(2, L.feature), fi(3, L.feature)], { ...cfg, maxParallel: 5 });
  assert.deepEqual(started.map((p) => p.issue), [1, 2]);
});

test('autoPick takes the oldest bug first when several tie', async () => {
  const { started } = await runPick([fi(7, L.bug), fi(3, L.bug), fi(5, L.bug)]);
  assert.deepEqual(started.map((p) => p.issue), [3, 5]);
});

test('autoPick: a failed start releases the claim and stops', async () => {
  const gh = fakeGh({ issues: [fi(1, L.bug), fi(2, L.bug)], prs: [] });
  const relay = createRelay({ gh, repo: 'phoibe/app', config: pickConfig, env, log: quiet,
    fetchImpl: async () => ({ ok: false, status: 401, text: async () => 'bad token' }) });
  await relay.dequeue();
  const issue = (await gh.getIssue(1)).labels.map((l) => l.name);
  assert.deepEqual(issue, [L.bug]);
  assert.equal(gh.calls.filter((c) => c[0] === 'comment' && /prise d'elle-même/.test(c[2] || '')).length, 0);
});

test('autoPick with grilling off starts the spec once and never re-picks that issue', async () => {
  const cfg = { ...pickConfig, stages: { grilling: false, acceptance: true } };
  const { started } = await runPick([fi(1, L.feature, L.autoPicked), fi(2, L.feature)], cfg);
  assert.deepEqual(started.map((p) => [p.issue, p.stage]), [[2, 'spec']]);
});

test('autoPick: an auto-picked spec waiting for validation also holds back other features', async () => {
  const { started } = await runPick([fi(1, L.feature, L.autoPicked, L.specReview), fi(2, L.feature)]);
  assert.deepEqual(started, []);
});

test('autoPick: an urgent bug beats an urgent feature and a plain bug', async () => {
  const { started } = await runPick([fi(1, L.feature, L.urgent), fi(2, L.bug), fi(3, L.bug, L.urgent)], { ...pickConfig, maxParallel: 1 });
  assert.deepEqual(started.map((p) => p.issue), [3]);
});

test('autoPick: a picked card waiting for the owner holds its place', async () => {
  const { started } = await runPick([fi(1, L.feature, L.autoPicked, L.grilling), fi(3, L.bug)], { ...pickConfig, maxParallel: 1 });
  assert.deepEqual(started, []);
});

test('autoPick skips a card that already has an open PR', async () => {
  const pr = { number: 50, labels: [L.checks], pull_request: {}, body: 'Closes #1', created_at: '2026-01-05T00:00:00Z' };
  const { started } = await runPick([fi(1, L.bug), fi(2, L.bug), pr], { ...pickConfig, maxParallel: 5 });
  assert.deepEqual(started.map((p) => p.issue), [2]);
});

test('autoPick skips the card whose build just ended', async () => {
  const gh = fakeGh({ issues: [fi(1, L.bug), fi(2, L.bug)], prs: [] });
  const sent = [];
  const relay = createRelay({ gh, repo: 'phoibe/app', config: { ...pickConfig, maxParallel: 5 }, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.dequeue({ freed: 1 });
  assert.deepEqual(sent.map((s) => payloadOf(s.init.body).issue), [2]);
});

test('a card whose PR is open no longer holds a place (owner rule: the place frees once the PR is open)', async () => {
  const gh = fakeGh({
    issues: [{ number: 1, labels: [L.feature, L.building] }, { number: 2, labels: [L.feature, L.building] }, { number: 3, labels: [L.feature, L.specReview] }],
    prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.visualReview] }],
  });
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  const { action } = await relay.handle({ kind: 'issue', event: 'issue_comment', action: 'created', number: 3, labels: [L.feature, L.specReview], text: 'go', fromOwner: true });
  assert.equal(action.type, 'fire');
  assert.equal(payloadOf(sent[0].init.body).stage, 'build');
});

test('opening a PR starts the oldest queued card at once', async () => {
  const gh = fakeGh({
    issues: [{ number: 1, labels: [L.feature, L.building] }, { number: 2, labels: [L.feature, L.building] }, { number: 4, labels: [L.feature, L.queued] }],
    // GitHub's PR list can lag a few seconds behind the opened event: the PR is not listed yet.
    prs: [],
  });
  gh.getPr = async () => ({ number: 10, body: 'Closes #1', head: { sha: 'abc' }, labels: [] });
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.handle({ kind: 'pr', event: 'pull_request', action: 'opened', number: 10, labels: [], fromOwner: true, open: true });
  assert.equal(payloadOf(sent[0].init.body).stage, 'build');
  assert.equal(payloadOf(sent[0].init.body).issue, 4);
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 4 && c[2] === L.building));
});

test('a merge by the factory closes the linked issue (GitHub does not when the workflow token merges)', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.acceptance] }] });
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet, sleep: async () => {} });
  await relay.handle({ kind: 'pr', event: 'issue_comment', action: 'created', number: 10, labels: [], text: 'ok', fromOwner: true });
  assert.ok(gh.calls.some((c) => c[0] === 'close' && c[1] === 1));
});

// The guard: on every tick, cards left in a state no event will ever move are repaired.
const NOW = Date.parse('2026-11-04T18:00:00Z');
const minutesAgo = (m) => new Date(NOW - m * 60_000).toISOString();
const tick = { kind: 'tick', event: 'schedule', labels: [], fromOwner: false };
const runEvents = (labeledAgo, unlabeledAgo) => [
  { event: 'labeled', label: { name: L.running }, created_at: minutesAgo(labeledAgo) },
  ...(unlabeledAgo == null ? [] : [{ event: 'unlabeled', label: { name: L.running }, created_at: minutesAgo(unlabeledAgo) }]),
];

test('guard: merged PRs of finished cards cost no read of their issue (#211)', async () => {
  const gh = fakeGh({
    issues: [{ number: 1, open: false, labels: [L.feature] }, { number: 2, open: false, labels: [L.feature] }],
    prs: [{ number: 20, state: 'closed', merged_at: minutesAgo(60), body: 'Closes #1', labels: [] }, { number: 21, state: 'closed', merged_at: minutesAgo(90), body: 'Closes #2', labels: [] }],
  });
  const read = [];
  const getIssue = gh.getIssue;
  gh.getIssue = async (n) => { read.push(n); return getIssue(n); };
  gh.listEvents = async (n) => { read.push(`events ${n}`); return []; };
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), now: () => NOW, log: quiet }).handle(tick);
  assert.deepEqual(read.filter((x) => x === 1 || x === 2 || x === 'events 1' || x === 'events 2'), []);
});

test('a card whose open PR forgot « Closes #n » gives its place up all the same', async () => {
  const gh = fakeGh({
    issues: [{ number: 7, labels: [L.feature, L.building] }, { number: 8, labels: [L.feature, L.queued] }],
    prs: [{ number: 20, state: 'open', body: 'Adds the cart', head: { ref: 'claude/issue-7-cart' }, labels: [L.checks] }],
  });
  const sent = [];
  await createRelay({ gh, repo: 'r', config: { ...config, maxParallel: 1 }, env, fetchImpl: fetchOk(sent), now: () => NOW, log: quiet }).handle(tick);
  assert.equal(payloadOf(sent[0]?.init.body || '{}').issue, 8);
});

test('guard: an issue the owner reopened after the merge is left alone', async () => {
  const gh = fakeGh({
    issues: [{ number: 7, labels: [L.feature] }],
    prs: [{ number: 20, state: 'closed', merged_at: minutesAgo(60), body: 'Closes #7', labels: [] }],
    events: { 7: [{ event: 'reopened', created_at: minutesAgo(30) }] },
  });
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), now: () => NOW, log: quiet }).handle(tick);
  assert.ok(!gh.calls.some((c) => c[0] === 'close'));
});

test('guard: a PR closed without merging does not close its issue', async () => {
  const gh = fakeGh({ issues: [{ number: 7, labels: [L.feature, L.building] }], prs: [{ number: 20, state: 'closed', merged_at: null, body: 'Closes #7', labels: [] }], events: { 7: runEvents(90, 80) } });
  const sent = [];
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), now: () => NOW, log: quiet }).handle(tick);
  assert.ok(!gh.calls.some((c) => c[0] === 'close'));
  assert.equal(sent.length, 0); // nor relaunches it: the owner closed that PR on purpose
});

test('guard: a build that stopped a few minutes ago is not relaunched yet', async () => {
  const gh = fakeGh({ issues: [{ number: 7, labels: [L.feature, L.building] }], prs: [], events: { 7: runEvents(30, 10) } });
  const sent = [];
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), now: () => NOW, log: quiet }).handle(tick);
  assert.equal(sent.length, 0);
});

test('guard: a build with an open PR, a block or a running agent is not relaunched', async () => {
  const gh = fakeGh({
    issues: [{ number: 7, labels: [L.feature, L.building] }, { number: 8, labels: [L.feature, L.building, L.blocked] }, { number: 9, labels: [L.bug, L.building, L.running] }],
    prs: [{ number: 20, state: 'open', body: 'Closes #7', labels: [L.checks] }],
    events: { 7: runEvents(90, 80), 8: runEvents(90, 80), 9: runEvents(30) },
  });
  const sent = [];
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), now: () => NOW, log: quiet }).handle(tick);
  assert.equal(sent.length, 0);
});

// Repair R3 (issue #792): the stopped build itself is relaunched by the stuck-card detector an hour later (relay-stuck).
test('guard: an agent lock older than its time limit is released', async () => {
  const gh = fakeGh({ issues: [{ number: 7, labels: [L.project, L.building, L.running] }], prs: [], events: { 7: runEvents(200) } });
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), now: () => NOW, log: quiet }).handle(tick);
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 7 && c[2] === L.running));
});

test('guard: a stale lock on a card that is not building is released, and messages written meanwhile are handled', async () => {
  const gh = fakeGh({
    issues: [{ number: 5, labels: [L.feature, L.grilling, L.running, L.pending] }], prs: [],
    events: { 5: runEvents(200) },
    comments: { 5: [{ user: { login: 'phoibe' }, body: 'réponse 2', created_at: minutesAgo(100) }] },
  });
  const sent = [];
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), now: () => NOW, log: quiet }).handle(tick, { ownerLogin: 'phoibe' });
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 5 && c[2] === L.pending));
  assert.equal(payloadOf(sent[0].init.body).stage, 'grilling');
});

test('guard: a fresh lock is never touched', async () => {
  const gh = fakeGh({ issues: [{ number: 5, labels: [L.feature, L.grilling, L.running] }], prs: [], events: { 5: runEvents(20) } });
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), now: () => NOW, log: quiet }).handle(tick);
  assert.ok(!gh.calls.some((c) => c[0] === 'remove'));
});

test('guard: a build whose PR forgot « Closes #n » is recognised by its branch and not built twice', async () => {
  const gh = fakeGh({ issues: [{ number: 7, labels: [L.feature, L.building] }], prs: [{ number: 20, state: 'open', body: 'no link', head: { ref: 'claude/issue-7-dark' }, labels: [] }], events: { 7: runEvents(90, 80) } });
  const sent = [];
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), now: () => NOW, log: quiet }).handle(tick);
  assert.equal(sent.length, 0);
});

const docsEvent = (n) => ({ kind: 'pr', event: 'pull_request', action: 'opened', number: n, labels: [], fromOwner: true, headRef: 'claude/docs-155' });

test('a documentation PR that only touches the glossary and decisions is merged', async () => {
  const gh = fakeGh({ issues: [], prs: [{ number: 8, body: 'Glossaire', state: 'open', base: { ref: 'main' }, head: { sha: 'd1' }, labels: [] }], files: { 8: [{ filename: 'GLOSSARY.md' }, { filename: 'docs/adr/0001-x.md' }] } });
  const relay = createRelay({ gh, repo: 'o/r', config, env, log: quiet });
  await relay.handle(docsEvent(8), { ownerLogin: 'o' });
  assert.ok(gh.calls.some((c) => c[0] === 'merge' && c[1] === 8));
});

test('a documentation PR that touches anything else is left alone', async () => {
  const gh = fakeGh({ issues: [], prs: [{ number: 8, body: 'Glossaire', state: 'open', base: { ref: 'main' }, head: { sha: 'd1' }, labels: [] }], files: { 8: [{ filename: 'GLOSSARY.md' }, { filename: 'src/app.js' }] } });
  const relay = createRelay({ gh, repo: 'o/r', config, env, log: quiet });
  await relay.handle(docsEvent(8), { ownerLogin: 'o' });
  assert.ok(!gh.calls.some((c) => c[0] === 'merge'));
});

test('a documentation PR with no file at all is left alone', async () => {
  const gh = fakeGh({ issues: [], prs: [{ number: 8, body: '', state: 'open', base: { ref: 'main' }, head: { sha: 'd1' }, labels: [] }], files: { 8: [] } });
  const relay = createRelay({ gh, repo: 'o/r', config, env, log: quiet });
  await relay.handle(docsEvent(8), { ownerLogin: 'o' });
  assert.ok(!gh.calls.some((c) => c[0] === 'merge'));
});

// Issue #907: a documentation PR no longer merges without checks (the checks stage on): it gets its checks first,
// merges once they are green, never touching its card's issue, and stays out when they are red.
const withChecks = { ...config, stages: { ...config.stages, checks: true } };
const docsPrOf = (labels = []) => ({ number: 8, body: 'Glossaire', state: 'open', base: { ref: 'main' }, head: { sha: 'd1', ref: 'claude/docs-155' }, labels });

test('a documentation PR is sent to its checks instead of being merged at once', async () => {
  const gh = fakeGh({ issues: [{ number: 155, labels: [L.feature, L.grilling] }], prs: [docsPrOf()], files: { 8: [{ filename: 'GLOSSARY.md' }] } });
  await createRelay({ gh, repo: 'o/r', config: withChecks, env, log: quiet }).handle(docsEvent(8), { ownerLogin: 'o' });
  assert.ok(!gh.calls.some((c) => c[0] === 'merge'));
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 8 && c[2] === L.checks));
  assert.ok(gh.calls.some((c) => c[0] === 'dispatch' && JSON.parse(c[3].payload).checksFor === 8));
});

test('green checks on a documentation PR merge it, and its card goes on untouched', async () => {
  const gh = fakeGh({ issues: [{ number: 155, labels: [L.feature, L.grilling] }], prs: [docsPrOf([L.checks])], files: { 8: [{ filename: 'GLOSSARY.md' }] } });
  await createRelay({ gh, repo: 'o/r', config: withChecks, env, log: quiet }).report({ result: 'success', pr: 8, sha: 'd1' });
  assert.ok(gh.calls.some((c) => c[0] === 'merge' && c[1] === 8));
  assert.ok(!gh.calls.some((c) => c[0] === 'close' || (c[1] === 155 && ['add', 'remove'].includes(c[0]))));
});

test('green checks on an older head of a documentation PR merge nothing', async () => {
  const gh = fakeGh({ issues: [], prs: [docsPrOf([L.checks])], files: { 8: [{ filename: 'GLOSSARY.md' }] } });
  const relay = createRelay({ gh, repo: 'o/r', config: withChecks, env, log: quiet });
  const real = gh.getPr;
  let reads = 0;
  gh.getPr = async (n) => { const pr = await real(n); return reads++ ? { ...pr, head: { ...pr.head, sha: 'd2' } } : pr; };
  await relay.report({ result: 'success', pr: 8, sha: 'd1' });
  assert.ok(!gh.calls.some((c) => c[0] === 'merge'));
});

test('red checks on a documentation PR leave it unmerged, without an agent, and say so', async () => {
  const gh = fakeGh({ issues: [{ number: 155, labels: [L.feature, L.grilling] }], prs: [docsPrOf([L.checks])], files: { 8: [{ filename: 'GLOSSARY.md' }] } });
  const sent = [];
  await createRelay({ gh, repo: 'o/r', config: withChecks, env, fetchImpl: fetchOk(sent), log: quiet }).report({ result: 'failure', pr: 8, sha: 'd1', base: 'b1' });
  assert.ok(!gh.calls.some((c) => c[0] === 'merge'));
  assert.equal(sent.length, 0);
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 8));
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 8 && c[2] === L.checks));
});

test('lighter checks are said in one line on the card', async () => {
  const gh = fakeGh({ issues: [{ number: 5, labels: [L.building] }], prs: [{ number: 10, labels: [L.checks], head: { sha: 'abc' }, body: 'Closes #5' }] });
  gh.listPrFiles = async () => [{ filename: 'README.md' }];
  gh.getContent = async () => null;
  await createRelay({ gh, repo: 'r', config, env, log: quiet, sleep: async () => {} }).report({ result: 'success', pr: 10, sha: 'abc', light: true });
  const fab = gh.calls.filter((c) => c[0] === 'comment' && c[1] === 10 && /## Fabrication/.test(c[2])).at(-1);
  assert.match(fab[2], /Contrôles allégés : seulement du texte a changé/);
});

test('eventFromPayload gives the branch name of a PR', () => {
  const ev = eventFromPayload('pull_request', { action: 'opened', repository: { owner: { login: 'phoibe' } }, sender: { login: 'phoibe' }, pull_request: { number: 9, labels: [], head: { ref: 'claude/docs-155' } } });
  assert.equal(ev.headRef, 'claude/docs-155');
});

test('a documentation PR is not merged through renames, prefixed paths, other bases or forks', async () => {
  const pr = { number: 8, body: '', state: 'open', base: { ref: 'main' }, head: { sha: 'd1' }, labels: [] };
  const cases = [
    [{ ...pr }, [{ filename: 'GLOSSARY.md', status: 'renamed', previous_filename: 'src/app.js' }]],
    [{ ...pr }, [{ filename: 'src/GLOSSARY.md' }]],
    [{ ...pr }, [{ filename: '.claude/skills/x/docs/adr/y.md' }]],
    [{ ...pr, base: { ref: 'dev' } }, [{ filename: 'GLOSSARY.md' }]],
    [{ ...pr, head: { sha: 'd1', repo: { full_name: 'x/r' } } }, [{ filename: 'GLOSSARY.md' }]],
    [{ ...pr, draft: true }, [{ filename: 'GLOSSARY.md' }]],
  ];
  for (const [p, files] of cases) {
    const gh = fakeGh({ issues: [], prs: [p], files: { 8: files } });
    await createRelay({ gh, repo: 'o/r', config, env, log: quiet }).handle(docsEvent(8), { ownerLogin: 'o' });
    assert.ok(!gh.calls.some((c) => c[0] === 'merge'), JSON.stringify(files));
  }
});

// PR #162: checks green, then the report step got a GitHub 503 and died. Nothing moved the PR for half an hour.
const runsOf = (checks, report) => async () => [
  { name: 'factory / checks', status: 'completed', conclusion: checks, started_at: minutesAgo(12), completed_at: minutesAgo(10) },
  ...(report ? [{ name: 'factory / report', status: 'completed', conclusion: report, started_at: minutesAgo(10), completed_at: minutesAgo(10) }] : []),
];

test('guard: a report that ran fine, or has not run yet, is left alone', async () => {
  for (const report of ['success', null]) {
    const gh = fakeGh({
      issues: [{ number: 162, labels: [L.checks], pull_request: {} }],
      prs: [{ number: 162, state: 'open', mergeable_state: 'clean', body: '', head: { sha: 'abc' }, labels: [L.checks] }],
    });
    gh.checkRuns = runsOf('success', report);
    await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), now: () => NOW, log: quiet }).handle(tick);
    assert.ok(!gh.calls.some((c) => c[0] === 'merge'), String(report));
  }
});

test('a dropped PR is closed with its issue, and the issue gives its place back', async () => {
  const gh = fakeGh({
    issues: [{ number: 17, labels: [L.bug, L.building] }, { number: 22, labels: [L.visualReview], pull_request: {} }],
    prs: [{ number: 22, state: 'open', body: 'Closes #17', head: { sha: 'abc', ref: 'claude/issue-17-fix' }, labels: [{ name: L.visualReview }] }],
  });
  gh.closePr = async (n) => gh.calls.push(['closePr', n]);
  gh.closeIssue = async (n, reason) => gh.calls.push(['close', n, reason]);
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet }).handle({ kind: 'pr', event: 'issue_comment', action: 'created', number: 22, labels: [L.visualReview], text: 'fermer', fromOwner: true });
  assert.ok(gh.calls.some((c) => c[0] === 'closePr' && c[1] === 22));
  assert.ok(gh.calls.some((c) => c[0] === 'close' && c[1] === 17 && c[2] === 'not_planned'));
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 17 && c[2] === L.building));
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 22 && c[2] === L.visualReview));
});

// demo-app2 issue #31: « tu peux donc fermer cette demande », the agent was refused the close and asked the owner.
test('the agent asks with factory:close: at the end of its run the factory closes the issue and its PR', async () => {
  const gh = fakeGh({
    issues: [{ number: 31, labels: [L.feature, L.grilling, L.close] }],
    prs: [{ number: 40, state: 'open', body: 'Closes #31', head: { sha: 'a', ref: 'claude/issue-31-x' }, labels: [] }],
  });
  gh.closePr = async (n) => gh.calls.push(['closePr', n]);
  gh.closeIssue = async (n, reason) => gh.calls.push(['close', n, reason]);
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet }).handle({ kind: 'issue', event: 'issues', action: 'unlabeled', removedLabel: L.running, number: 31, labels: [L.feature, L.grilling, L.close], fromOwner: true });
  assert.ok(gh.calls.some((c) => c[0] === 'close' && c[1] === 31 && c[2] === 'not_planned'));
  assert.ok(gh.calls.some((c) => c[0] === 'closePr' && c[1] === 40));
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 31 && c[2] === L.grilling));
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 31 && /fermée/.test(c[2])));
});

// Issue #203: the agent closes a request it finds already done, a duplicate or obsolete, with no confirmation.
const withReopen = (gh, state) => {
  gh.closePr = async (n) => { gh.calls.push(['closePr', n]); const p = state.prs.find((x) => x.number === n); if (p) p.state = 'closed'; };
  gh.closeIssue = async (n, reason) => { gh.calls.push(['close', n, reason]); const i = state.issues.find((x) => x.number === n); if (i) i.open = false; };
  gh.updateIssue = async (n, fields) => { gh.calls.push(['update', n, fields]); Object.assign(state.issues.find((x) => x.number === n), fields); };
  gh.reopenIssue = async (n) => { gh.calls.push(['reopen', n]); state.issues.find((x) => x.number === n).open = true; };
  gh.reopenPr = async (n) => { gh.calls.push(['reopenPr', n]); state.prs.find((x) => x.number === n).state = 'open'; };
  return gh;
};
const agentDone = (n, labels) => ({ kind: 'issue', event: 'issues', action: 'unlabeled', removedLabel: L.running, number: n, labels, fromOwner: true });
const ownerSays = (n, labels, text = "non, ce n'est pas réglé") => ({ kind: 'issue', event: 'issue_comment', action: 'created', number: n, labels, text, fromOwner: true, fromAgent: false });

test('agent close with a reason: issue and PR closed, no factory message, reason kept, state saved', async () => {
  const state = {
    issues: [{ number: 31, body: 'Idée', labels: [L.feature, L.building, L.close, L.alreadyDone] }],
    prs: [{ number: 40, state: 'open', body: 'Closes #31', head: { sha: 'a', ref: 'claude/issue-31-x' }, labels: [] }],
  };
  const gh = withReopen(fakeGh(state), state);
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet }).handle(agentDone(31, state.issues[0].labels));
  assert.ok(gh.calls.some((c) => c[0] === 'close' && c[1] === 31 && c[2] === 'completed'));
  assert.ok(gh.calls.some((c) => c[0] === 'closePr' && c[1] === 40));
  assert.ok(!gh.calls.some((c) => c[0] === 'comment' && c[1] === 31), 'the agent\'s message is the only one');
  assert.ok(state.issues[0].labels.includes(L.alreadyDone));
  assert.ok(!state.issues[0].labels.includes(L.close) && !state.issues[0].labels.includes(L.building));
  assert.match(state.issues[0].body, /^Idée\n\n<!-- factory-reopen \{"labels":\["factory:building"\],"prs":\[\{"n":40,"labels":\[\]\}\]\} -->$/);
});

test('agent close: duplicate and obsolete get their GitHub close reason', async () => {
  for (const [reason, why] of [[L.duplicate, 'duplicate'], [L.obsolete, 'not_planned']]) {
    const state = { issues: [{ number: 5, body: '', labels: [L.bug, L.grilling, L.close, reason] }], prs: [] };
    const gh = withReopen(fakeGh(state), state);
    await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet }).handle(agentDone(5, state.issues[0].labels));
    assert.ok(gh.calls.some((c) => c[0] === 'close' && c[1] === 5 && c[2] === why), reason);
  }
});

test('agent close: a reason put on the PR is copied to the request', async () => {
  const state = {
    issues: [{ number: 31, body: '', labels: [L.feature, L.building] }, { number: 40, labels: [L.close, L.obsolete], pull_request: {} }],
    prs: [{ number: 40, state: 'open', body: 'Closes #31', head: { sha: 'a', ref: 'claude/issue-31-x' }, labels: [] }],
  };
  const gh = withReopen(fakeGh(state), state);
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet }).handle({ ...agentDone(40, [L.close, L.obsolete]), kind: 'pr' });
  assert.ok(state.issues[0].labels.includes(L.obsolete));
  assert.ok(gh.calls.some((c) => c[0] === 'close' && c[1] === 31 && c[2] === 'not_planned'));
  assert.ok(!gh.calls.some((c) => c[0] === 'comment'));
});

test('agent close: never on a project framing or a general review', async () => {
  for (const kind of [L.project, L.audit]) {
    const state = { issues: [{ number: 8, body: '', labels: [kind, L.building, L.close, L.obsolete] }], prs: [] };
    const gh = withReopen(fakeGh(state), state);
    await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet }).handle(agentDone(8, state.issues[0].labels));
    assert.ok(!gh.calls.some((c) => c[0] === 'close'), kind);
    assert.ok(!state.issues[0].labels.includes(L.close) && !state.issues[0].labels.includes(L.obsolete), kind);
  }
});

test('an owner message in an agent-closed request reopens it with its PR and resumes it', async () => {
  const state = {
    issues: [{ number: 31, open: false, body: 'Idée\n\n<!-- factory-reopen {"labels":["factory:building"],"prs":[{"n":40,"labels":[]}]} -->', labels: [L.feature, L.alreadyDone] }],
    prs: [{ number: 40, state: 'closed', body: 'Closes #31', head: { sha: 'a', ref: 'claude/issue-31-x' }, labels: [] }],
  };
  const gh = withReopen(fakeGh(state), state);
  const sent = [];
  const { action } = await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet }).handle(ownerSays(31, [L.feature, L.alreadyDone]));
  assert.equal(action.stage, 'resume');
  assert.ok(gh.calls.some((c) => c[0] === 'reopen' && c[1] === 31));
  assert.ok(gh.calls.some((c) => c[0] === 'reopenPr' && c[1] === 40));
  assert.equal(state.issues[0].body, 'Idée');
  assert.ok(!state.issues[0].labels.includes(L.alreadyDone));
  assert.ok(state.issues[0].labels.includes(L.building) && !state.issues[0].labels.includes(L.blocked));
  assert.equal(payloadOf(sent[0].init.body).stage, 'resume');
  assert.ok(!gh.calls.some((c) => c[0] === 'comment' && /déjà terminée/.test(c[2])));
});

test('a reopened building request waits in the queue when the factory is full', async () => {
  const state = {
    issues: [{ number: 31, open: false, body: '<!-- factory-reopen {"labels":["factory:building"],"prs":[]} -->', labels: [L.feature, L.obsolete] },
      { number: 1, labels: [L.feature, L.building] }, { number: 2, labels: [L.feature, L.building] }],
    prs: [],
  };
  const gh = withReopen(fakeGh(state), state);
  const sent = [];
  const { action } = await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet }).handle(ownerSays(31, [L.feature, L.obsolete]));
  assert.equal(action.type, 'queue');
  assert.ok(state.issues[0].labels.includes(L.queued) && state.issues[0].labels.includes(L.resumeQueued));
  assert.ok(!sent.some((s) => payloadOf(s.init.body).issue === 31));
});

test('an agent-closed request without a saved step reopens and starts like a new one', async () => {
  const state = { issues: [{ number: 9, open: false, body: null, labels: [L.feature, L.duplicate] }], prs: [] };
  const gh = withReopen(fakeGh(state), state);
  const { action } = await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet }).handle(ownerSays(9, [L.feature, L.duplicate]));
  assert.equal(action.stage, 'grilling');
  assert.ok(!state.issues[0].labels.includes(L.blocked));
  assert.ok(gh.calls.some((c) => c[0] === 'reopen' && c[1] === 9));
});

test('a message the owner wrote during the run stops the agent closing by itself', async () => {
  const state = { issues: [{ number: 31, body: '', labels: [L.feature, L.building, L.close, L.duplicate, L.pending] }], prs: [] };
  state.comments = { 31: [{ id: 1, body: "attendez, ce n'est pas la même chose", user: { login: 'phoibe' }, created_at: '2026-11-06T10:00:00Z' }] };
  const gh = withReopen(fakeGh(state), state);
  const sent = [];
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet }).handle(agentDone(31, state.issues[0].labels), { ownerLogin: 'phoibe' });
  assert.ok(!gh.calls.some((c) => c[0] === 'close'));
  assert.ok(!state.issues[0].labels.includes(L.close) && !state.issues[0].labels.includes(L.duplicate));
  assert.equal(payloadOf(sent[0].init.body).stage, 'feedback');
});

test('a PR waiting for the owner comes back at its step, and loses the reason label meanwhile', async () => {
  const state = {
    issues: [{ number: 31, body: '', labels: [L.feature, L.building, L.close, L.obsolete] }, { number: 40, labels: [L.visualReview, L.obsolete], pull_request: {} }],
    prs: [{ number: 40, state: 'open', body: 'Closes #31', head: { sha: 'a', ref: 'claude/issue-31-x' }, labels: [] }],
  };
  const gh = withReopen(fakeGh(state), state);
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet });
  await relay.handle(agentDone(31, state.issues[0].labels));
  assert.deepEqual(state.issues[1].labels, []);
  await relay.handle(ownerSays(31, state.issues[0].labels));
  assert.ok(state.issues[1].labels.includes(L.visualReview));
});

test('a request reopened with the GitHub button is cleaned up, then « fermer » says it is done', async () => {
  const state = { issues: [{ number: 31, body: 'x\n\n<!-- factory-reopen {"labels":["factory:grilling"],"prs":[]} -->', labels: [L.feature, L.obsolete] }], prs: [] };
  const gh = withReopen(fakeGh(state), state);
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet });
  await relay.handle({ kind: 'issue', event: 'issues', action: 'reopened', number: 31, labels: state.issues[0].labels, fromOwner: true });
  assert.ok(!state.issues[0].labels.includes(L.obsolete) && state.issues[0].labels.includes(L.grilling));
  assert.equal(state.issues[0].body, 'x');
  await relay.handle(ownerSays(31, state.issues[0].labels, 'fermer'));
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && /C'est fait/.test(c[2])));
});

test('a request closed while queued comes back to building, not twice in the queue', async () => {
  const state = { issues: [{ number: 31, open: false, body: '<!-- factory-reopen {"labels":["factory:queued"],"prs":[]} -->', labels: [L.feature, L.duplicate] }], prs: [] };
  const gh = withReopen(fakeGh(state), state);
  const { action } = await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet }).handle(ownerSays(31, [L.feature, L.duplicate]));
  assert.equal(action.stage, 'resume');
  assert.ok(!state.issues[0].labels.includes(L.queued) && state.issues[0].labels.includes(L.building));
});

test('a refused self-close on a project tells the owner the request stays open', async () => {
  const state = { issues: [{ number: 8, body: '', labels: [L.project, L.building, L.close, L.obsolete] }], prs: [] };
  const gh = withReopen(fakeGh(state), state);
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet }).handle(agentDone(8, state.issues[0].labels));
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 8 && /reste ouverte/.test(c[2])));
});

test('the project workflow listens to reopened issues (GitHub reopen button)', async () => {
  const { readFileSync } = await import('node:fs');
  assert.match(readFileSync(new URL('../.github/workflows/factory.yml', import.meta.url), 'utf8'), /issues:\s*\n\s*types: \[[^\]]*\breopened\b/);
});

test('a PR closed during its checks comes back with the resumed run, which restarts its checks', async () => {
  const state = {
    issues: [{ number: 31, open: false, body: '<!-- factory-reopen {"labels":["factory:building"],"prs":[{"n":40,"labels":[]}]} -->', labels: [L.feature, L.obsolete] }, { number: 40, labels: [], pull_request: {} }],
    prs: [{ number: 40, state: 'closed', body: 'Closes #31', head: { sha: 'a', ref: 'claude/issue-31-x' }, labels: [] }],
  };
  const gh = withReopen(fakeGh(state), state);
  const sent = [];
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet }).handle(ownerSays(31, [L.feature, L.obsolete]));
  assert.deepEqual(payloadOf(sent[0].init.body), { repo: 'r', issue: 31, pr: 40, stage: 'resume', factory: 'phoibe/factory', models: payloadModels(null) });
});

test('a self-close asked on the PR does not lose a message the owner wrote on the request', async () => {
  const state = {
    issues: [{ number: 31, body: '', labels: [L.feature, L.building, L.pending] }, { number: 40, labels: [L.close, L.obsolete], pull_request: {} }],
    prs: [{ number: 40, state: 'open', body: 'Closes #31', head: { sha: 'a', ref: 'claude/issue-31-x' }, labels: [] }],
  };
  state.comments = { 31: [{ id: 1, body: 'non attendez', user: { login: 'phoibe' }, created_at: '2026-11-06T10:00:00Z' }] };
  const gh = withReopen(fakeGh(state), state);
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet }).handle({ ...agentDone(40, [L.close, L.obsolete]), kind: 'pr' }, { ownerLogin: 'phoibe' });
  assert.ok(!gh.calls.some((c) => c[0] === 'close' || c[0] === 'closePr'));
  assert.ok(!state.issues[1].labels.includes(L.close));
});

test('a message in a request closed the usual way still says it is finished', async () => {
  const state = { issues: [{ number: 9, open: false, body: '', labels: [L.feature] }], prs: [] };
  const gh = withReopen(fakeGh(state), state);
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet }).handle(ownerSays(9, [L.feature], 'encore une chose'));
  assert.ok(!gh.calls.some((c) => c[0] === 'reopen'));
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && /déjà terminée/.test(c[2])));
});

// demo-app2 #37: the factory:close rule was live in the relay, but the project's agent still read week-old instructions.
test('guard: a project whose agent instructions are behind the factory gets synced on the tick', async () => {
  const { syncFingerprint } = await import('../scripts/lib/fingerprint.mjs');
  const mine = syncFingerprint(new URL('..', import.meta.url).pathname);
  const content = (fp) => ({ content: Buffer.from(JSON.stringify({ fingerprint: fp })).toString('base64') });
  for (const [fp, dispatched] of [['old', true], [null, true], [mine, false]]) {
    const gh = fakeGh({ issues: [], prs: [] });
    gh.getContent = async () => (fp ? content(fp) : null);
    await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), now: () => NOW, log: quiet }).handle(tick);
    assert.equal(gh.calls.some((c) => c[0] === 'dispatch' && c[1] === 'factory-sync.yml'), dispatched, String(fp));
  }
});

// ---- ideas, live site ----
test('autoPick leaves the ideas the agent proposed for the owner to sort, but takes the ones he kept', async () => {
  const idea = { ...fi(1, L.feature), body: `${AGENT_MARKER}\nRepéré pendant la review` };
  const kept = { ...fi(2, L.feature, L.kept), body: `${AGENT_MARKER}\nFeature de la fiche` };
  const { started } = await runPick([idea, kept], { ...pickConfig, maxParallel: 3, maxQuestions: 3 });
  assert.deepEqual(started.map((p) => p.issue), [2]);
});

test('dispatched checks: the preview and live-site checks become job outputs, a factory PR gets its checks', async () => {
  const repository = { owner: { login: 'phoibe' } };
  const pv = eventFromPayload('workflow_dispatch', { inputs: { payload: JSON.stringify({ previewCheck: { pr: 4, sha: 's', url: 'https://p' } }) }, repository });
  assert.equal(pv.kind, 'preview-check');
  const live = eventFromPayload('workflow_dispatch', { inputs: { payload: JSON.stringify({ prodCheck: { pr: 4, sha: 's' } }) }, repository });
  assert.equal(live.kind, 'prod-check');
  const ck = eventFromPayload('workflow_dispatch', { inputs: { payload: JSON.stringify({ checksFor: 9 }) }, repository });
  assert.deepEqual([ck.kind, ck.event, ck.addedLabel, ck.number, ck.fromOwner], ['pr', 'pull_request', L.checks, 9, true]);
  const gh = fakeGh({ issues: [], prs: [] });
  const relay = createRelay({ gh, repo: 'r', config, env, log: quiet });
  const { outputs } = await relay.handle(pv);
  assert.deepEqual(JSON.parse(fromJobOutput(outputs.preview)), { pr: 4, sha: 's', url: 'https://p' });
  assert.equal(outputs.previewSha, 's');
  assert.equal(gh.calls.length, 0);
});

test('after a merge, the live site is checked once the host deploys it (only for a deployed project)', async () => {
  const mk = (deployments) => fakeGh({ issues: [{ number: 1, labels: [L.feature, L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.checks], merge_commit_sha: 'm1' }], deployments });
  const gh = mk([{ id: 1, environment: 'Production' }]);
  await createRelay({ gh, repo: 'r', config, env, log: quiet, sleep: async () => {} }).report({ result: 'success', pr: 10, preview: { result: 'passed', url: 'u' } });
  await createRelay({ gh, repo: 'r', config, env, log: quiet, sleep: async () => {} }).handle({ kind: 'pr', event: 'issue_comment', action: 'created', number: 10, labels: [L.acceptance], text: 'ok', fromOwner: true });
  const d = gh.calls.filter((c) => c[0] === 'dispatch' && c[3]?.payload).map((c) => JSON.parse(c[3].payload));
  assert.deepEqual(d.at(-1), { prodCheck: { pr: 10, sha: 'm1' } });
  const none = mk([{ id: 1, environment: 'Preview' }]);
  await createRelay({ gh: none, repo: 'r', config, env, log: quiet }).handle({ kind: 'pr', event: 'issue_comment', action: 'created', number: 10, labels: [L.acceptance], text: 'ok', fromOwner: true });
  assert.ok(!none.calls.some((c) => c[0] === 'dispatch' && /prodCheck/.test(c[3]?.payload || '')));
});

test('a host that reports no deployment (Vercel on demo-app2) is checked on the site address once it builds the PRs', async () => {
  const mk = ({ homepage = 'https://app.example', siteUrl, vercel = true, deployments = [] } = {}) => {
    const gh = fakeGh({ issues: [{ number: 1, labels: [L.feature, L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.checks], merge_commit_sha: 'm1' }], deployments, comments: { 10: vercel ? [{ user: { login: 'vercel[bot]' }, body: 'Ready' }] : [] } });
    gh.getRepo = async () => ({ default_branch: 'main', homepage });
    return { gh, relay: createRelay({ gh, repo: "r", config: siteUrl ? { ...config, siteUrl } : config, env, log: quiet, sleep: async () => {} }) };
  };
  const prodChecks = (gh) => gh.calls.filter((c) => c[0] === 'dispatch' && /prodCheck/.test(c[3]?.payload || '')).map((c) => JSON.parse(c[3].payload).prodCheck);
  const ok = { kind: 'pr', event: 'issue_comment', action: 'created', number: 10, labels: [L.acceptance], text: 'ok', fromOwner: true };
  const deliver = async (w) => { await w.relay.report({ result: 'success', pr: 10, preview: { result: 'passed', url: 'u' } }); await w.relay.handle(ok); };
  let w = mk();
  await deliver(w);
  assert.deepEqual(prodChecks(w.gh), [{ pr: 10, sha: 'm1', url: 'https://app.example' }]);
  w = mk({ homepage: '', siteUrl: 'https://site.example' });
  await deliver(w);
  assert.deepEqual(prodChecks(w.gh), [{ pr: 10, sha: 'm1', url: 'https://site.example' }]);
  w = mk({ homepage: '' }); // no address known: nothing to open
  await deliver(w);
  assert.deepEqual(prodChecks(w.gh), []);
  w = mk({ vercel: false }); // no host builds it (a library with a website): nothing to open
  await deliver(w);
  assert.deepEqual(prodChecks(w.gh), []);
});

test('with no deployment reported, the site address is opened after a short wait; a reported one is followed instead', async () => {
  const gh = fakeGh({ issues: [], prs: [] });
  gh.deployments = async () => [];
  let naps = 0;
  const relay = createRelay({ gh, repo: 'r', config, env, log: quiet, sleep: async () => { naps++; } });
  assert.equal(await relay.liveUrl('s', { attempts: 30, url: 'https://app.example' }), 'https://app.example');
  assert.equal(naps, 6);
  assert.equal(await relay.liveUrl('s', { attempts: 3 }), null);
  const seen = fakeGh({ issues: [], prs: [] });
  seen.deployments = async () => [{ id: 1, environment: 'Production' }];
  seen.deploymentStatuses = async () => [];
  assert.equal(await createRelay({ gh: seen, repo: 'r', config, env, log: quiet, sleep: async () => {} }).liveUrl('s', { attempts: 10, url: 'https://app.example' }), null);
});

// GitHub Pages cancels a deploy when a newer push starts its own, and marks the cancelled one "error" (PR #223).
function liveWorld(statusesById) {
  const gh = fakeGh({ issues: [], prs: [], deployments: [
    { id: 2, environment: 'github-pages', created_at: '2026-11-06T12:54:11Z' },
    { id: 1, environment: 'github-pages', created_at: '2026-11-06T12:53:16Z' },
  ] });
  gh.deployments = async () => [{ id: 1, environment: 'github-pages', created_at: '2026-11-06T12:53:16Z' }];
  gh.deploymentStatuses = async (id) => statusesById[id] || [];
  return createRelay({ gh, repo: 'r', config, env, log: quiet, sleep: async () => {} });
}

test('a live deploy cancelled by a newer one that went live is not a broken delivery', async () => {
  const relay = liveWorld({ 1: [{ state: 'error' }], 2: [{ state: 'success', environment_url: 'https://site.example/' }] });
  assert.equal(await relay.liveUrl('e243ee1', { attempts: 2, delayMs: 0 }), 'https://site.example/');
});

test('a live deploy replaced by a newer one still deploying waits for it', async () => {
  let calls = 0;
  const relay = liveWorld({ 1: [{ state: 'error' }], get 2() { calls++; return calls < 2 ? [{ state: 'in_progress' }] : [{ state: 'success', environment_url: 'https://site.example/' }]; } });
  assert.equal(await relay.liveUrl('e243ee1', { attempts: 3, delayMs: 0 }), 'https://site.example/');
});

test('a live deploy cancelled just before the newer one is created waits for it to appear', async () => {
  const gh = fakeGh({ issues: [], prs: [] });
  let polls = 0;
  const first = { id: 1, environment: 'github-pages', created_at: '2026-11-06T12:53:16Z' };
  gh.deployments = async () => [first];
  gh.recentDeployments = async () => (++polls < 2 ? [first] : [{ id: 2, environment: 'github-pages', created_at: '2026-11-06T12:54:11Z' }, { id: 3, environment: 'Preview', created_at: '2026-11-06T12:55:00Z' }, first]);
  gh.deploymentStatuses = async (id) => ({ 1: [{ state: 'error' }], 2: [{ state: 'success', environment_url: 'https://site.example/' }], 3: [{ state: 'failure' }] })[id];
  const relay = createRelay({ gh, repo: 'r', config, env, log: quiet, sleep: async () => {} });
  assert.equal(await relay.liveUrl('e243ee1', { attempts: 5, delayMs: 0 }), 'https://site.example/');
});

test('a chain of quick pushes: a newer deploy cancelled in turn waits for the newest one', async () => {
  const gh = fakeGh({ issues: [], prs: [] });
  let polls = 0;
  const a = { id: 1, environment: 'github-pages' }, b = { id: 2, environment: 'github-pages' }, c = { id: 3, environment: 'github-pages' };
  gh.deployments = async () => [a];
  gh.recentDeployments = async () => (++polls < 2 ? [b, a] : [c, b, a]);
  gh.deploymentStatuses = async (id) => ({ 1: [{ state: 'error' }], 2: [{ state: 'error' }], 3: [{ state: 'success', environment_url: 'https://site.example/' }] })[id];
  const relay = createRelay({ gh, repo: 'r', config, env, log: quiet, sleep: async () => {} });
  assert.equal(await relay.liveUrl('e243ee1', { attempts: 5, delayMs: 0 }), 'https://site.example/');
});

test('a live deploy that failed with no newer one, or whose newer one failed too, is a broken delivery', async () => {
  const alone = fakeGh({ issues: [], prs: [], deployments: [{ id: 1, environment: 'github-pages', created_at: '2026-11-06T12:53:16Z' }] });
  alone.deployments = async () => [{ id: 1, environment: 'github-pages', created_at: '2026-11-06T12:53:16Z' }];
  alone.deploymentStatuses = async () => [{ state: 'failure' }];
  let naps = 0;
  assert.deepEqual(await createRelay({ gh: alone, repo: 'r', config, env, log: quiet, sleep: async () => { naps++; } }).liveUrl('x', { attempts: 30, delayMs: 0 }), { failed: true });
  assert.equal(naps, 2, 'a lone failure is believed after three polls, not after the whole wait');
  const both = liveWorld({ 1: [{ state: 'error' }], 2: [{ state: 'failure' }] });
  assert.deepEqual(await both.liveUrl('x', { attempts: 2, delayMs: 0 }), { failed: true });
});

test('a broken live site: the delivery is undone at once, and an urgent bug redoes it once the undo is live', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.feature] , open: false }], prs: [{ number: 10, title: 'Créneaux communs', body: 'Closes #1', head: { sha: 'abc', ref: 'claude/issue-1-x' } }] });
  const created = [];
  gh.createIssue = async (title, body, labels) => { const i = { number: 20, title, body, labels: [...labels] }; gh.calls.push(['createIssue', title, body, labels]); created.push(i); return i; };
  gh.createPr = async (title, head, base, body) => { gh.calls.push(['createPr', title, head, base, body]); return { number: 21 }; };
  gh.updateIssue = async (n, fields) => { gh.calls.push(['update', n, fields]); };
  const git = [];
  const relay = createRelay({ gh, repo: 'r', config, env, log: quiet });
  await relay.prodReport({ pr: 10, sha: 'm1', url: 'https://app.example', result: 'failed', detail: '/ : la page est vide', runId: 5, git: (a) => git.push(a.join(' ')) });
  assert.ok(git.some((g) => g.endsWith('revert --no-edit m1')));
  assert.ok(git.some((g) => g === 'push --force origin HEAD:refs/heads/claude/revert-pr-10'));
  const [, , bugBody, bugLabels] = gh.calls.find((c) => c[0] === 'createIssue');
  assert.ok(bugBody.includes(PROD_BUG_MARKER) && !bugBody.includes(AGENT_MARKER));
  assert.deepEqual(bugLabels, [L.bug, L.urgent, L.kept, L.noPick]);
  assert.ok(gh.calls.find((c) => c[0] === 'createPr')[4].includes(REVERT_MARKER));
  const prBody = gh.calls.find((c) => c[0] === 'update' && c[1] === 21)[2].body;
  assert.ok(prBody.includes(REVERT_MARKER) && prBody.includes('<!-- factory-revert-redo #20 -->'));
  assert.ok(gh.calls.findIndex((c) => c[0] === 'createPr') < gh.calls.findIndex((c) => c[0] === 'createIssue'), 'the undo is opened before anything says it was');
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 21 && c[2] === L.checks));
  assert.deepEqual(JSON.parse(gh.calls.find((c) => c[0] === 'dispatch')[3].payload), { checksFor: 21 });
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 10 && /la page est vide/.test(c[2])));
  assert.equal(created.length, 1);
});

// Issue #231: GitHub may refuse the workflow's token to open a PR. Nothing is undone then, so nothing may say it was.
test('an undo GitHub refuses to open is never announced as done: the owner is told, and the repair starts at once', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.feature], open: false }], prs: [{ number: 10, title: 'Créneaux communs', body: 'Closes #1', head: { sha: 'abc', ref: 'claude/issue-1-x' } }] });
  gh.createIssue = async (title, body, labels) => { gh.calls.push(['createIssue', title, body, labels]); return { number: 20 }; };
  gh.createPr = async () => { throw new Error('403 GitHub Actions is not permitted to create or approve pull requests.'); };
  const relay = createRelay({ gh, repo: 'o/r', config, env, fetchImpl: fetchOk([]), log: quiet });
  await relay.prodReport({ pr: 10, sha: 'm1', url: 'https://app.example', result: 'failed', detail: '/ : la page est vide', runId: 5, git: () => {} });
  const [, , body, labels] = gh.calls.find((c) => c[0] === 'createIssue');
  assert.doesNotMatch(body, /retire cette livraison|a retiré/, 'no card claiming the delivery was removed');
  assert.ok(!labels.includes(L.noPick), 'the card does not wait for an undo that will never come (#227)');
  const said = gh.calls.filter((c) => c[0] === 'comment').map((c) => c[2]).join('\n');
  assert.doesNotMatch(said, /Je la retire|a retiré/);
  assert.match(said, /la page est vide/);
  assert.match(said, /pas pu la retirer/);
  assert.match(said, /#20 démarre donc tout de suite/);
  assert.match(said, /Allow GitHub Actions to create and approve pull requests/);
});

test('a revert that conflicts is aborted and takes the « undo not possible » path: redo card, comment, repair started', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.feature], open: false }], prs: [{ number: 10, title: 'Créneaux communs', body: 'Closes #1', head: { sha: 'abc', ref: 'claude/issue-1-x' } }] });
  gh.createIssue = async (title, body, labels) => { gh.calls.push(['createIssue', title, body, labels]); return { number: 20 }; };
  gh.createPr = async () => { gh.calls.push(['createPr']); return { number: 21 }; };
  const git = [];
  const run = (a) => { git.push(a.join(' ')); if (a.includes('revert') && !a.includes('--abort')) throw new Error('CONFLICT (content): Merge conflict in app.js'); };
  await createRelay({ gh, repo: 'o/r', config, env, fetchImpl: fetchOk([]), log: quiet }).prodReport({ pr: 10, sha: 'm1', url: 'https://app.example', result: 'failed', detail: '/ : la page est vide', git: run });
  assert.ok(git.includes('revert --abort'));
  assert.ok(!git.some((g) => g.startsWith('push')), 'nothing pushed after the failed revert');
  assert.ok(!gh.calls.some((c) => c[0] === 'createPr'));
  const [, , body, labels] = gh.calls.find((c) => c[0] === 'createIssue');
  assert.doesNotMatch(body, /retire cette livraison/);
  assert.ok(!labels.includes(L.noPick));
  assert.match(gh.calls.filter((c) => c[0] === 'comment' && c[1] === 10).map((c) => c[2]).join('\n'), /pas pu la retirer/);
});

test('an undo refused for another reason gives the owner GitHub\'s short reason, not the raw request', async () => {
  const gh = fakeGh({ issues: [], prs: [{ number: 10, title: 'X', body: '', head: { sha: 'abc' } }] });
  gh.createPr = async () => { throw new Error('POST /repos/o/r/pulls -> 422 {"message":"Validation Failed","errors":[]}'); };
  gh.createIssue = async () => ({ number: 20 });
  await createRelay({ gh, repo: 'o/r', config, env, fetchImpl: fetchOk([]), log: quiet }).prodReport({ pr: 10, sha: 'm1', result: 'failed', detail: 'erreur 500', git: () => {} });
  const said = gh.calls.filter((c) => c[0] === 'comment').map((c) => c[2]).join('\n');
  assert.match(said, /pas pu la retirer/);
  assert.match(said, /« Validation Failed »/);
  assert.doesNotMatch(said, /POST|422|Allow GitHub Actions/);
});

test('an undo goes live on green checks without recette, then the redo bug starts', async () => {
  const gh = fakeGh({ issues: [{ number: 20, labels: [L.bug, L.urgent, L.kept, L.noPick], body: PROD_BUG_MARKER }], prs: [{ number: 21, body: `${REVERT_MARKER}\n<!-- factory-revert-redo #20 -->`, head: { sha: 'r1' } }], files: { 21: [{ filename: 'src/App.tsx' }] } });
  gh.getContent = async (path) => (path === '.factory/AGENT.md' ? { content: '' } : null);
  const sent = [];
  await createRelay({ gh, repo: 'r', config: { ...config, stages: { ...config.stages, screenshots: true } }, env, fetchImpl: fetchOk(sent), log: quiet, sleep: async () => {} }).report({ result: 'success', pr: 21 });
  assert.ok(gh.calls.some((c) => c[0] === 'merge' && c[1] === 21));
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 20 && c[2] === L.noPick));
  assert.deepEqual(sent.map((s) => [payloadOf(s.init.body).issue, payloadOf(s.init.body).stage]), [[20, 'bugfix']]);
});

test('an undo is never undone: a live site still broken after it is only reported', async () => {
  const gh = fakeGh({ issues: [], prs: [{ number: 21, body: REVERT_MARKER, head: { sha: 'r1' } }] });
  const git = [];
  await createRelay({ gh, repo: 'r', config, env, log: quiet }).prodReport({ pr: 21, sha: 'm2', result: 'failed', detail: 'erreur 500', git: (a) => git.push(a) });
  assert.equal(git.length, 0);
  assert.match(gh.calls.find((c) => c[0] === 'comment')[2], /ne retire rien d'autre/);
});

// GitHub's « too many requests » (#211): a run stopped by it is marked by a failing step, re-run at the next tick.
test('the tick re-runs a run stopped by GitHub\'s rate limit, so its event is not lost', async () => {
  const { RATE_LIMIT_STEP } = await import('../scripts/relay.mjs');
  const gh = fakeGh({ issues: [], prs: [] });
  const recent = new Date().toISOString();
  const old = new Date(Date.now() - 26 * 3600_000).toISOString();
  const runs = [
    { id: 1, run_attempt: 1, created_at: recent }, // rate limited: re-run
    { id: 2, run_attempt: 1, created_at: recent }, // a real error: reported as today, not re-run
    { id: 3, run_attempt: 3, created_at: recent }, // already re-run twice: given up
    { id: 4, run_attempt: 1, created_at: old }, // too old
    { id: 5, run_attempt: 1, created_at: recent }, // a report stopped by GitHub: re-run like any other job (issue #792)
  ];
  const jobs = {
    1: [{ steps: [{ name: 'relay', conclusion: 'success' }, { name: RATE_LIMIT_STEP, conclusion: 'failure' }] }],
    2: [{ steps: [{ name: 'relay', conclusion: 'failure' }, { name: RATE_LIMIT_STEP, conclusion: 'skipped' }] }],
    3: [{ steps: [{ name: RATE_LIMIT_STEP, conclusion: 'failure' }] }],
    4: [{ steps: [{ name: RATE_LIMIT_STEP, conclusion: 'failure' }] }],
    5: [{ name: 'relay / report', steps: [{ name: RATE_LIMIT_STEP, conclusion: 'failure' }] }],
  };
  Object.assign(gh, {
    failedRuns: async () => runs,
    runJobs: async (id) => jobs[id],
    rerunFailed: async (id) => gh.calls.push(['rerun', id]),
  });
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet });
  await relay.handle({ kind: 'tick', event: 'schedule', labels: [], fromOwner: false });
  assert.deepEqual(gh.calls.filter((c) => c[0] === 'rerun'), [['rerun', 1], ['rerun', 5]]);
});

test('only the relay commands whose workflow step marks the run exit quietly on the rate limit; the others still fail', async () => {
  const { rateLimitHandled, RATE_LIMIT_STEP } = await import('../scripts/relay.mjs');
  const { readFileSync } = await import('node:fs');
  // Issue #792: the preview's report too, so that a lost preview check is replayed by the heartbeat, not relaunched.
  assert.deepEqual(['decide', 'release', 'report', 'docs-save', 'preview-report', 'prod-report', 'live-url'].map(rateLimitHandled), [true, true, true, true, true, false, false]);
  const yml = readFileSync(new URL('../.github/workflows/relay.yml', import.meta.url), 'utf8');
  for (const cmd of ['decide', 'release', 'report', 'docs-save', 'preview-report']) {
    const call = 'node .factory-src/scripts/relay.mjs';
    const at = yml.indexOf(`${call} ${cmd}`);
    const step = yml.indexOf(RATE_LIMIT_STEP, at);
    const next = yml.indexOf(call, at + call.length);
    assert.ok(at > 0 && step > at && (next < 0 || next > step), cmd);
  }
});

test('a failed run that did not move lately costs no read of its jobs at each tick', async () => {
  const gh = fakeGh({ issues: [], prs: [] });
  const reads = [];
  Object.assign(gh, {
    failedRuns: async () => [{ id: 9, run_attempt: 1, created_at: new Date(Date.now() - 5 * 3600_000).toISOString(), updated_at: new Date(Date.now() - 4 * 3600_000).toISOString() }],
    runJobs: async (id) => { reads.push(id); return []; },
    rerunFailed: async () => {},
  });
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet }).handle({ kind: 'tick', event: 'schedule', labels: [], fromOwner: false });
  assert.deepEqual(reads, []);
});

test('a tick stopped by the rate limit is not re-run: the next tick does the same work', async () => {
  const { RATE_LIMIT_STEP } = await import('../scripts/relay.mjs');
  const gh = fakeGh({ issues: [], prs: [] });
  const recent = new Date().toISOString();
  Object.assign(gh, {
    failedRuns: async () => [{ id: 1, event: 'schedule', run_attempt: 1, created_at: recent, updated_at: recent }, { id: 2, event: 'issue_comment', run_attempt: 1, created_at: recent, updated_at: new Date(Date.now() - 1.5 * 3600_000).toISOString() }],
    runJobs: async () => [{ steps: [{ name: RATE_LIMIT_STEP, conclusion: 'failure' }] }],
    rerunFailed: async (id) => gh.calls.push(['rerun', id]),
  });
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet }).handle({ kind: 'tick', event: 'schedule', labels: [], fromOwner: false });
  // The event run is still taken up 1 h 30 after it stopped: a primary limit can last an hour, and ticks run late.
  assert.deepEqual(gh.calls.filter((c) => c[0] === 'rerun'), [['rerun', 2]]);
});

// Scope check of #754 (B2): the regular wake-up and the guard dispatch ticks (`workflow_dispatch`, payload {"tick":true});
// factory.yml names those runs « Factory tick ». Stopped by the limit, they are not re-run either, unlike an agent's.
test('a dispatched tick stopped by the rate limit is not re-run, a dispatched agent run still is', async () => {
  const { RATE_LIMIT_STEP } = await import('../scripts/relay.mjs');
  const gh = fakeGh({ issues: [], prs: [] });
  const recent = new Date().toISOString();
  const run = (id, title) => ({ id, event: 'workflow_dispatch', display_title: title, run_attempt: 1, created_at: recent, updated_at: recent });
  Object.assign(gh, {
    failedRuns: async () => [run(1, 'Factory tick'), run(2, 'Factory'), run(3, 'Factory tick')],
    runJobs: async () => [{ steps: [{ name: RATE_LIMIT_STEP, conclusion: 'failure' }] }],
    rerunFailed: async (id) => gh.calls.push(['rerun', id]),
  });
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet }).handle({ kind: 'tick', event: 'schedule', labels: [], fromOwner: false });
  assert.deepEqual(gh.calls.filter((c) => c[0] === 'rerun'), [['rerun', 2]]);
});

// ---- passing outages (issue #213) ----
const { readOutage, writeOutage } = await import('../scripts/lib/outage.mjs');
const outagePr = (marker, labels = [L.checks]) => ({ number: 10, body: writeOutage('Closes #1', marker), head: { sha: 'abc' }, labels, state: 'open' });
function outageWorld(marker, { prLabels, issueLabels = [L.feature, L.building] } = {}) {
  const state = { issues: [{ number: 1, labels: issueLabels }], prs: [outagePr(marker, prLabels)], comments: { 10: [] } };
  const gh = fakeGh(state);
  gh.updateIssue = async (n, fields) => { gh.calls.push(['update', n, fields]); Object.assign(state.prs.find((p) => p.number === n) || {}, fields); };
  return { state, gh, pr: state.prs[0] };
}
const T = Date.parse('2026-11-06T10:00:00Z');

// Issue #726: GitHub refusing the workflow a right it needs is neither red code nor a passing outage: no retry for 3
// hours, no agent. The card is blocked at the first report and « réessaie » relaunches the checks once it is fixed.
test('outage: a refused right blocks the card at once, no agent and no retry, and « réessaie » relaunches the checks', async () => {
  const { gh, pr } = outageWorld(null, { prLabels: [L.checks] });
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.report({ result: 'failure', transient: 'denied', pr: 10, sha: 'abc', now: T });
  assert.equal(sent.length, 0);
  assert.equal(relay.outputs.retryInMs, undefined);
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 10 && c[2] === L.checks));
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 1 && c[2] === L.blocked));
  assert.ok(gh.calls.some((c) => c[0] === 'comment'));
  assert.ok(!gh.calls.some((c) => c[0] === 'dispatch'));
  assert.deepEqual([readOutage(pr.body).blocked, readOutage(pr.body).next ?? null], [true, null]);
  pr.labels = [];
  gh.calls.length = 0;
  const again = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  const { action } = await again.handle(ownerSays(1, [L.feature, L.building, L.blocked], 'réessaie'));
  assert.equal(action.type, 'outage-retry');
  assert.equal(sent.length, 0);
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 10 && c[2] === L.checks));
});

// A second « denied » report on the same commit (a replayed report, a re-run of the job) adds nothing: the card is
// already blocked and the owner already told.
test('outage: a refused right reported twice on the same commit tells the owner once', async () => {
  const { gh } = outageWorld(null, { prLabels: [L.checks] });
  const sent = [];
  for (const now of [T, T + 60_000]) {
    await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet }).report({ result: 'failure', transient: 'denied', pr: 10, sha: 'abc', now });
  }
  assert.equal(gh.calls.filter((c) => c[0] === 'comment').length, 1);
  assert.equal(sent.length, 0);
});

test('outage: a real test failure still goes to the agent, and the outage is forgotten', async () => {
  const { gh, pr } = outageWorld({ sha: 'abc', since: T, tries: 2, told: true });
  const sent = [];
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet }).report({ result: 'failure', pr: 10, sha: 'abc', now: T + 30 * 60_000 });
  assert.equal(payloadOf(sent[0].init.body).stage, 'fix-checks');
  assert.equal(readOutage(pr.body), null);
  assert.equal(pr.body, 'Closes #1');
});

test('outage: « réessaie » on the blocked card relaunches the checks, not the agent', async () => {
  const { gh, pr } = outageWorld({ sha: 'abc', since: T, tries: 7, told: true, blocked: true }, { prLabels: [], issueLabels: [L.feature, L.building, L.blocked] });
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  const { action } = await relay.handle(ownerSays(1, [L.feature, L.building, L.blocked], 'Réessaie'));
  assert.equal(action.type, 'outage-retry');
  assert.equal(sent.length, 0);
  assert.deepEqual([relay.outputs.checks, relay.outputs.pr], ['true', '10']);
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 1 && c[2] === L.blocked));
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 10 && c[2] === L.checks));
  assert.equal(readOutage(pr.body), null);
});

test("outage: a fork PR carrying an outage marker is never the card's blocked PR (issue #339)", async () => {
  const { gh, pr } = outageWorld({ sha: 'abc', since: T, tries: 7, told: true, blocked: true }, { prLabels: [], issueLabels: [L.feature, L.building, L.blocked] });
  pr.head = { sha: 'abc', repo: { full_name: 'stranger/r' } };
  const sent = [];
  const relay = createRelay({ gh, repo: 'o/r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  const { action } = await relay.handle(ownerSays(1, [L.feature, L.building, L.blocked], 'Réessaie'));
  assert.notEqual(action.type, 'outage-retry');
  assert.ok(!gh.calls.some((c) => c[0] === 'add' && c[1] === 10 && c[2] === L.checks));
});

test('outage: « réessaie » on a card blocked for another reason resumes the agent as before', async () => {
  const { gh } = outageWorld(null, { prLabels: [], issueLabels: [L.feature, L.building, L.blocked] });
  const sent = [];
  const { action } = await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet }).handle(ownerSays(1, [L.feature, L.building, L.blocked], 'réessaie'));
  assert.equal(action.stage, 'resume');
  assert.equal(sent.length, 1);
});

// The cards the robot opens on the fake GitHub (issue #964); a write needs the run's turn on the queue lock.
function withCards(gh) {
  const { gh: cards, issues, open } = repoCards('github-actions[bot]');
  const problems = (list) => list.filter((i) => i.body.includes('factory-problem')); // the pass opens other cards too
  const listOpenIssues = gh.listOpenIssues;
  gh.listOpenIssues = async () => [...(await listOpenIssues()), ...(await cards.listOpenIssues())];
  gh.createIssue = async (...a) => { gh.assertTurn?.(); return cards.createIssue(...a); };
  gh.closeIssue = async (n) => { gh.assertTurn?.(); return cards.closeIssue(n); };
  return { get issues() { return problems(issues); }, open: () => problems(open()) };
}

test('sync: an update that does not go through is retried after 5 min, 30 min, 2 h, then daily, told once after a day by a card that closes by itself', async () => {
  const content = { content: Buffer.from(JSON.stringify({ fingerprint: 'old' })).toString('base64') };
  const stored = {};
  const gh = fakeGh({ issues: [], prs: [] });
  gh.getContent = async () => content;
  gh.getState = async (name) => stored[name] || null;
  gh.setState = async (name, value) => { if (value) stored[name] = value; else delete stored[name]; };
  const sent = [];
  const cards = withCards(gh);
  let t = T;
  const at = async (ms) => {
    t = T + ms;
    gh.calls.length = 0;
    await createRelay({ gh, repo: 'phoibe/mon-appli', config, env, fetchImpl: fetchOk(sent), now: () => t, log: quiet }).handle(tick);
    return gh.calls.some((c) => c[0] === 'dispatch' && c[1] === 'factory-sync.yml');
  };
  const M = 60_000;
  const H = 60 * M;
  assert.equal(await at(0), true);
  assert.equal(await at(4 * M), false);
  assert.equal(await at(5 * M), true);
  assert.equal(await at(30 * M), false);
  assert.equal(await at(35 * M), true);
  assert.equal(await at(2 * H + 30 * M), false);
  assert.equal(await at(2 * H + 35 * M), true);
  assert.equal(await at(20 * H), false);
  assert.equal(cards.issues.length, 0);
  await at(24 * H);
  assert.equal(cards.issues.length, 1);
  assert.match(cards.issues[0].body, /@phoibe .*ne passe pas depuis hier/);
  assert.equal(await at(26 * H + 35 * M), true);
  assert.equal(await at(27 * H), false);
  assert.equal(cards.issues.length, 1, 'one alert only');
  content.content = Buffer.from(JSON.stringify({ fingerprint: (await import('../scripts/lib/fingerprint.mjs')).syncFingerprint(new URL('..', import.meta.url).pathname) })).toString('base64');
  assert.equal(await at(28 * H), false);
  assert.equal(stored.sync, undefined, 'success starts again from zero');
  assert.deepEqual(cards.open(), []);
});

test('sync: a run that lost its turn sends no alert', async () => {
  const content = { content: Buffer.from(JSON.stringify({ fingerprint: 'old' })).toString('base64') };
  const stored = {};
  const gh = fakeGh({ issues: [], prs: [] });
  gh.getContent = async () => content;
  gh.getState = async (name) => stored[name] || null;
  gh.setState = async (name, value) => { if (value) stored[name] = value; else delete stored[name]; };
  const sent = [];
  const cards = withCards(gh);
  let t = T;
  const at = async (ms) => {
    t = T + ms;
    gh.calls.length = 0;
    await createRelay({ gh, repo: 'phoibe/mon-appli', config, env, fetchImpl: fetchOk(sent), now: () => t, log: quiet }).handle(tick);
    return gh.calls.some((c) => c[0] === 'dispatch' && c[1] === 'factory-sync.yml');
  };
  const M = 60_000;
  const H = 60 * M;
  assert.equal(await at(0), true);
  assert.equal(await at(4 * M), false);
  assert.equal(await at(5 * M), true);
  assert.equal(await at(30 * M), false);
  assert.equal(await at(35 * M), true);
  assert.equal(await at(2 * H + 30 * M), false);
  assert.equal(await at(2 * H + 35 * M), true);
  assert.equal(await at(20 * H), false);
  gh.assertTurn = () => { throw new LostTurnError('taken over by another run'); };
  await at(24 * H);
  assert.equal(cards.issues.length, 0);
  assert.ok(!stored.sync?.alerted, 'the alert is still owed: the replayed run sends it');
  gh.assertTurn = () => {};
  await at(24 * H + 5 * M);
  assert.equal(cards.issues.length, 1);
});

test('sync: an open card nobody noted is closed once the project is in step, and a close that failed is done at the next pass', async () => {
  const own = (await import('../scripts/lib/fingerprint.mjs')).syncFingerprint(new URL('..', import.meta.url).pathname);
  const file = (fingerprint) => ({ content: Buffer.from(JSON.stringify({ fingerprint })).toString('base64') });
  const stored = { sync: { fingerprint: 'the version before', since: T, tries: 5, last: T } };
  const gh = fakeGh({ issues: [], prs: [] });
  let theirs = 'old';
  gh.getContent = async () => file(theirs);
  gh.getState = async (name) => stored[name] || null;
  gh.setState = async (name, value) => { if (value) stored[name] = value; else delete stored[name]; };
  const cards = withCards(gh);
  await gh.createIssue('La mise à jour ne passe pas', '<!-- factory-problem sync -->');
  const pass = () => createRelay({ gh, repo: 'phoibe/mon-appli', config, env, fetchImpl: fetchOk([]), now: () => T, log: quiet }).handle(tick);
  await pass();
  theirs = own;
  const close = gh.closeIssue;
  gh.closeIssue = async () => { throw new Error('PATCH issues -> 502'); };
  await pass();
  assert.equal(cards.open().length, 1);
  gh.closeIssue = close;
  await pass();
  assert.deepEqual([cards.open(), stored.sync], [[], undefined]);
});

test('an open problem card takes no place and is no request: a waiting card still starts', async () => {
  const problem = { number: 90, labels: [], body: '<!-- factory-problem sync -->\n@phoibe …', user: { login: 'github-actions[bot]' }, created_at: '2026-01-01' };
  const gh = fakeGh({ issues: [problem, { number: 5, labels: [L.feature, L.queued], created_at: '2026-01-02' }], prs: [] });
  const sent = [];
  await createRelay({ gh, repo: 'phoibe/mon-appli', config: { ...config, maxParallel: 1 }, env, fetchImpl: fetchOk(sent), log: quiet }).handle(tick);
  assert.deepEqual(sent.map((s) => payloadOf(s.init.body).issue), [5]);
});

// Issue #212: waiting minutes for a preview under the queue lock blocked every other decision and made the lock look dead.
test('a late preview never makes the report wait under the queue lock', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.feature, L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' } }] });
  gh.deploymentStatuses = async () => [{ state: 'pending' }];
  const sleep = async () => { throw new Error('the report waited under the lock'); };
  await createRelay({ gh, repo: 'r', config, env, log: quiet, sleep }).report({ result: 'success', pr: 10, sha: 'abc' });
  const d = gh.calls.find((c) => c[0] === 'dispatch');
  assert.deepEqual(JSON.parse(d[3].payload), { previewCheck: { pr: 10, sha: 'abc' } });
  assert.ok(!gh.calls.some((c) => c[0] === 'add' && c[2] === L.acceptance), 'no recette before the preview was opened');
});

test('the preview job waits for a late preview, outside the lock, then the recette gets its link without waiting', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.feature, L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.checks] }] });
  let polls = 0;
  gh.deploymentStatuses = async () => (++polls < 4 ? [{ state: 'pending' }] : [{ state: 'success', environment_url: 'https://late.example' }]);
  let waited = 0;
  const relay = createRelay({ gh, repo: 'r', config, env, log: quiet, sleep: async () => { waited++; } });
  assert.equal(await relay.previewWait({ pr: 10, sha: 'abc' }), 'https://late.example');
  assert.ok(waited >= 3);
  assert.equal(await relay.previewWait({ pr: 10, sha: 'abc', url: 'https://known.example' }), 'https://known.example');
  waited = 0;
  await relay.report({ result: 'success', pr: 10, sha: 'abc', preview: { result: 'passed', url: 'https://late.example' } });
  assert.equal(waited, 0);
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[2].includes('https://late.example')));
});

test('outage: the first retry, started after the lock, never fails the report job when GitHub is still down', async () => {
  const { gh } = outageWorld(null);
  gh.dispatch = async () => { throw new Error('POST dispatches -> 503'); };
  const waited = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet, sleep: async (ms) => waited.push(ms) });
  await relay.report({ result: 'failure', transient: true, pr: 10, sha: 'abc', now: T });
  await relay.retrySoon(10); // must not throw: the tick starts it again later
  assert.deepEqual(waited, [120_000]);
  const ok = outageWorld(null);
  const r2 = createRelay({ gh: ok.gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet, sleep: async () => {} });
  await r2.report({ result: 'failure', transient: true, pr: 10, sha: 'abc', now: T });
  await r2.retrySoon(10);
  assert.ok(ok.gh.calls.some((c) => c[0] === 'dispatch' && JSON.parse(c[3].payload).checksFor === 10));
});

test('outage: a lost report of checks that failed on an outage is made again as an outage, not as a code failure', async () => {
  const { gh, pr, state } = outageWorld({ sha: 'abc', since: T, tries: 1, next: null });
  state.issues.push({ number: 10, labels: [L.checks], pull_request: {} });
  gh.checkRuns = async () => [
    { name: 'factory / checks', status: 'completed', conclusion: 'failure', started_at: '2026-11-06T10:05:00Z', completed_at: '2026-11-06T10:08:00Z' },
    { name: 'factory / report', status: 'completed', conclusion: 'failure', started_at: '2026-11-06T10:09:00Z' },
  ];
  const sent = [];
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), now: () => T + 15 * 60_000, log: quiet }).handle(tick);
  assert.equal(sent.length, 0, 'no agent sent');
  assert.ok(readOutage(pr.body), 'the outage is still followed');
});

// The failed report job stays the latest check run until new checks run, so the tick replays the same lost report at
// every pass. That replay must keep the schedule already planned: moving `next` forward at each tick meant no retry
// ever started until the 3 hours had passed.
const lostRuns = async () => [
  { name: 'factory / checks', status: 'completed', conclusion: 'failure', started_at: '2026-11-06T10:05:00Z', completed_at: '2026-11-06T10:08:00Z' },
  { name: 'factory / report', status: 'completed', conclusion: 'failure', started_at: '2026-11-06T10:09:00Z' },
];
async function ticksOnLostReport(marker, { from, to, every = 5 * 60_000, before } = {}) {
  const { gh, pr, state } = outageWorld(marker);
  state.issues.push({ number: 10, labels: [L.checks], pull_request: {} });
  gh.checkRuns = lostRuns;
  const clock = { t: from };
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), now: () => clock.t, log: quiet, sleep: async () => {} });
  if (before) await before(relay, pr);
  const started = [];
  for (; clock.t <= to; clock.t += every) {
    const n = gh.calls.filter((c) => c[0] === 'dispatch' && JSON.parse(c[3].payload).checksFor === 10).length;
    await relay.handle(tick);
    if (gh.calls.filter((c) => c[0] === 'dispatch' && JSON.parse(c[3].payload).checksFor === 10).length > n) started.push(clock.t);
  }
  return { started, pr };
}

test('outage: « réessaie » relaunches the checks even when the factory is full', async () => {
  const { gh, state } = outageWorld({ sha: 'abc', since: T, tries: 7, told: true, blocked: true }, { prLabels: [], issueLabels: [L.feature, L.building, L.blocked] });
  state.issues.push({ number: 2, labels: [L.feature, L.building] }, { number: 3, labels: [L.feature, L.building] });
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet });
  const { action } = await relay.handle(ownerSays(1, [L.feature, L.building, L.blocked], 'réessaie'));
  assert.equal(action.type, 'outage-retry');
  assert.equal(relay.outputs.pr, '10');
});

test('outage: « réessaie » written on the PR itself relaunches the checks too', async () => {
  const { gh } = outageWorld({ sha: 'abc', since: T, tries: 7, told: true, blocked: true }, { prLabels: [], issueLabels: [L.feature, L.building, L.blocked] });
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  const { action } = await relay.handle({ kind: 'pr', event: 'issue_comment', action: 'created', number: 10, labels: [], text: 'réessaie', fromOwner: true, fromAgent: false });
  assert.equal(action.type, 'outage-retry');
  assert.equal(sent.length, 0);
});

test('outage: a change request on the blocked PR that mentions « relancer » is not taken for a retry', async () => {
  const { gh } = outageWorld({ sha: 'abc', since: T, tries: 7, told: true, blocked: true }, { prLabels: [], issueLabels: [L.feature, L.building, L.blocked] });
  const { action } = await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet }).handle({ kind: 'pr', event: 'issue_comment', action: 'created', number: 10, labels: [], text: 'Avant de relancer, change la couleur du bouton', fromOwner: true, fromAgent: false });
  assert.notEqual(action.type, 'outage-retry');
});

test('outage: a lost report never blocks the card by itself, an outage past 3 hours goes back to the usual path', async () => {
  const { gh, state } = outageWorld({ sha: 'abc', since: T, tries: 7, told: true, next: null });
  state.issues.push({ number: 10, labels: [L.checks], pull_request: {} });
  gh.checkRuns = async () => [
    { name: 'factory / checks', status: 'completed', conclusion: 'failure', started_at: '2026-11-06T13:05:00Z', completed_at: '2026-11-06T13:08:00Z' },
    { name: 'factory / report', status: 'completed', conclusion: 'failure', started_at: '2026-11-06T13:09:00Z' },
  ];
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), now: () => T + 3.5 * 3_600_000, log: quiet }).handle(tick);
  assert.ok(!gh.calls.some((c) => c[0] === 'add' && c[2] === L.blocked));
});

// Issue #227: a host that failed to publish is not a broken live site.
test('the live check reads the newest deployment: a re-run still publishing is waited for, not the older failure', async () => {
  const gh = fakeGh({ issues: [], prs: [] });
  gh.deployments = async () => [{ id: 2, environment: 'github-pages' }, { id: 1, environment: 'github-pages' }];
  let done = false;
  gh.deploymentStatuses = async (id) => (id === 2 ? (done ? [{ state: 'success', environment_url: 'https://new.example' }] : [{ state: 'in_progress' }]) : [{ state: 'failure', description: 'boom' }]);
  const relay = createRelay({ gh, repo: 'r', config, env, log: quiet, sleep: async () => { done = true; } });
  assert.equal(await relay.liveUrl('s', { attempts: 2 }), 'https://new.example');
});

test('the live check of an older version still finds its address once it is superseded (inactive)', async () => {
  const gh = fakeGh({ issues: [], prs: [] });
  gh.deployments = async () => [{ id: 1, environment: 'Production' }];
  gh.deploymentStatuses = async () => [{ state: 'inactive' }, { state: 'success', environment_url: 'https://app.example' }];
  assert.equal(await createRelay({ gh, repo: 'r', config, env, log: quiet, sleep: async () => {} }).liveUrl('s', { attempts: 1 }), 'https://app.example');
});

test('a failed publication gives the host message and the run to re-run', async () => {
  const gh = fakeGh({ issues: [], prs: [] });
  gh.deployments = async () => [{ id: 1, environment: 'github-pages' }];
  gh.deploymentStatuses = async () => [{ state: 'failure', description: 'Deployment failed', log_url: 'https://github.com/o/r/actions/runs/777/job/9' }];
  assert.deepEqual(await createRelay({ gh, repo: 'r', config, env, log: quiet, sleep: async () => {} }).liveUrl('s', { attempts: 1 }), { failed: true, detail: 'Deployment failed', runId: 777 });
});

test('a failed publication is re-run once and checked again, nothing undone and no message', async () => {
  const gh = fakeGh({ issues: [], prs: [{ number: 10, title: 'X', body: 'Closes #1' }] });
  gh.rerunFailed = async (id) => gh.calls.push(['rerun', id]);
  const git = [];
  await createRelay({ gh, repo: 'r', config, env, log: quiet, now: () => 42 }).deployFailed({ pr: 10, sha: 'm1', detail: 'Deployment failed', runId: 777, git: (a) => git.push(a) });
  assert.deepEqual(gh.calls.filter((c) => c[0] === 'rerun'), [['rerun', 777]]);
  assert.deepEqual(JSON.parse(gh.calls.find((c) => c[0] === 'dispatch')[3].payload), { prodCheck: { pr: 10, sha: 'm1', deployRetried: true, retriedAt: 42 - 60_000 } });
  assert.equal(git.length, 0);
  assert.ok(!gh.calls.some((c) => c[0] === 'comment'));
});

test('a publication that fails again is only reported, with the host message, never undone', async () => {
  const gh = fakeGh({ issues: [], prs: [{ number: 10, title: 'X', body: 'Closes #1' }] });
  gh.rerunFailed = async (id) => gh.calls.push(['rerun', id]);
  gh.createIssue = async () => { throw new Error('no card expected'); };
  const git = [];
  await createRelay({ gh, repo: 'r', config, env, log: quiet }).deployFailed({ pr: 10, sha: 'm1', detail: 'Deployment failed', runId: 778, retried: true, git: (a) => git.push(a) });
  assert.equal(git.length, 0);
  assert.ok(!gh.calls.some((c) => c[0] === 'rerun' || c[0] === 'dispatch'));
  const [, n, body] = gh.calls.find((c) => c[0] === 'comment');
  assert.equal(n, 10);
  assert.match(body, /hébergeur refuse de la publier/);
  assert.match(body, /Deployment failed/);
});

// Issue #227: a « Remettre en ligne » card never waits in no-pick for an undo that was never opened.
function undoSetup({ issues = [], createPr } = {}) {
  issues.push({ number: 1, labels: [L.feature], open: false });
  const gh = fakeGh({ issues, prs: [{ number: 10, title: 'Créneaux communs', body: 'Closes #1', head: { sha: 'abc', ref: 'claude/issue-1-x' } }] });
  gh.createIssue = async (title, body, labels) => { const i = { number: 20, title, body, labels: [...labels] }; issues.push(i); gh.calls.push(['createIssue', title, body, labels]); return i; };
  gh.createPr = createPr || (async (title, head, base, body) => { gh.calls.push(['createPr', title, head, base, body]); return { number: 21 }; });
  gh.updateIssue = async (n, fields) => { gh.calls.push(['update', n, fields]); const i = issues.find((x) => x.number === n); if (i) Object.assign(i, fields); };
  gh.listOpenIssues = async () => issues.filter((i) => i.open !== false).map((i) => ({ ...i, labels: i.labels.map((name) => ({ name })) }));
  return gh;
}

test('an undo GitHub refuses to open: the redo card starts at once as a normal urgent fix, and the setting is named', async () => {
  const issues = [];
  const gh = undoSetup({ issues, createPr: async () => { throw new Error('GitHub Actions is not permitted to create or approve pull requests'); } });
  const sent = [];
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet }).prodReport({ pr: 10, sha: 'm1', url: 'https://app.example', result: 'failed', detail: '/ : la page est vide', git: () => '' });
  const card = issues.find((i) => i.number === 20);
  assert.ok(!card.labels.includes(L.noPick));
  assert.ok(!/a retiré cette livraison/.test(card.body));
  const said = gh.calls.filter((c) => c[0] === 'comment' && c[1] === 10).map((c) => c[2]).join('\n');
  assert.match(said, /Allow GitHub Actions to create and approve pull requests/);
  assert.ok(!/Je la retire tout de suite/.test(said));
  assert.deepEqual(sent.map((s) => [payloadOf(s.init.body).issue, payloadOf(s.init.body).stage]), [[20, 'bugfix']]);
});

test('a relaunch finds the undo prepared but never opened: it opens it for the existing card, no second card', async () => {
  const stuck = { number: 20, user: { login: 'github-actions[bot]' }, labels: [L.bug, L.urgent, L.kept, L.noPick], body: `${PROD_BUG_MARKER}\nAprès la mise en ligne de la PR #10 (demande #1), la version en ligne ne marchait plus : x.\n\n\`git cherry-pick m1\`` };
  const issues = [stuck];
  const gh = undoSetup({ issues });
  await createRelay({ gh, repo: 'r', config, env, log: quiet }).prodReport({ pr: 10, sha: 'm1', url: 'https://app.example', result: 'failed', detail: 'erreur', git: () => '' });
  assert.ok(!gh.calls.some((c) => c[0] === 'createIssue'));
  assert.ok(gh.calls.some((c) => c[0] === 'createPr'));
  assert.match(gh.calls.find((c) => c[0] === 'update' && c[1] === 21)[2].body, /<!-- factory-revert-redo #20 -->/);
  assert.ok(stuck.labels.includes(L.noPick));
});

// Issue #227: the tick's safety net for a « Remettre en ligne » card left in no-pick without an undo under way.
function stuckSetup({ age = 2 * 3600_000, stamp = null, undoOpen = false, live = true } = {}) {
  const body = `${PROD_BUG_MARKER}\n<!-- factory-redo-of #10 abc1234 -->\nAprès la mise en ligne de la PR #10, la version en ligne ne marchait plus : x.${stamp ? `\n\n<!-- factory-redo-recheck ${stamp} -->` : ''}`;
  const card = { number: 20, labels: [L.bug, L.urgent, L.kept, L.noPick], body, created_at: new Date(Date.now() - age).toISOString() };
  const prs = undoOpen ? [{ number: 21, body: `${REVERT_MARKER}\n<!-- factory-revert-redo #20 -->`, head: { sha: 'r1', ref: 'claude/revert-pr-10' } }] : [];
  const gh = fakeGh({ issues: [card], prs, deployments: [{ id: 1, environment: live ? 'Production' : 'Preview' }] });
  gh.updateIssue = async (n, fields) => { gh.calls.push(['update', n, fields]); if (n === 20) Object.assign(card, fields); };
  gh.pullsByHead = async (branch) => prs.filter((p) => p.head?.ref === branch).map((p) => ({ state: 'open', ...p }));
  return { gh, card };
}
const guardTick = (gh, sent = []) => createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet }).handle({ kind: 'tick', event: 'schedule', labels: [], fromOwner: false });
const prodChecks = (gh) => gh.calls.filter((c) => c[0] === 'dispatch' && /prodCheck/.test(c[3]?.payload || '')).map((c) => JSON.parse(c[3].payload).prodCheck);

test('the safety net leaves alone a card whose undo is open, or that is less than an hour old', async () => {
  for (const opts of [{ undoOpen: true }, { age: 30 * 60_000 }, { undoOpen: true, stamp: Date.now() - 5 * 3600_000 }]) {
    const { gh, card } = stuckSetup(opts);
    await guardTick(gh);
    assert.deepEqual(prodChecks(gh), [], JSON.stringify(opts));
    assert.ok(card.labels.includes(L.noPick), JSON.stringify(opts));
  }
});

// Review of #227.
test('after a re-run, the old failed deploy no longer answers: the check waits for the new one', async () => {
  const gh = fakeGh({ issues: [], prs: [] });
  const t0 = Date.parse('2026-11-06T12:00:00Z');
  gh.deployments = async () => [{ id: 1, environment: 'github-pages', created_at: new Date(t0 - 60_000).toISOString() }];
  gh.deploymentStatuses = async () => [{ state: 'failure', description: 'boom', log_url: 'https://github.com/o/r/actions/runs/5/job/1' }];
  assert.equal(await createRelay({ gh, repo: 'r', config, env, log: quiet, sleep: async () => {} }).liveUrl('s', { attempts: 2, since: t0 }), null);
});

test('a re-run is asked with its time, and never for an older version or a re-check', async () => {
  const mk = (head) => {
    const gh = fakeGh({ issues: [], prs: [{ number: 10, title: 'X', body: 'Closes #1' }] });
    gh.rerunFailed = async (id) => gh.calls.push(['rerun', id]);
    gh.getBranch = async () => ({ object: { sha: head } });
    return gh;
  };
  const head = mk('m1');
  await createRelay({ gh: head, repo: 'r', config, env, log: quiet, now: () => 1234 }).deployFailed({ pr: 10, sha: 'm1', runId: 7 });
  assert.deepEqual(JSON.parse(head.calls.find((c) => c[0] === 'dispatch')[3].payload), { prodCheck: { pr: 10, sha: 'm1', deployRetried: true, retriedAt: 1234 - 60_000 } });
  const older = mk('newer');
  await createRelay({ gh: older, repo: 'r', config, env, log: quiet }).deployFailed({ pr: 10, sha: 'm1', runId: 7 });
  assert.ok(!older.calls.some((c) => c[0] === 'rerun' || c[0] === 'dispatch'));
  assert.match(older.calls.find((c) => c[0] === 'comment')[2], /hébergeur refuse de la publier/); // never silent
  assert.match(older.calls.find((c) => c[0] === 'comment')[2], /livraison plus récente/);
});

test('a relaunch after a refused undo leaves alone the card already started: no undo, no second message', async () => {
  const started = { number: 20, user: { login: 'github-actions[bot]' }, labels: [L.bug, L.urgent, L.kept, L.building], body: `${PROD_BUG_MARKER}\n<!-- factory-redo-of #10 abc1234 -->` };
  const issues = [started];
  const gh = undoSetup({ issues });
  const git = [];
  await createRelay({ gh, repo: 'r', config, env, log: quiet }).prodReport({ pr: 10, sha: 'abc1234', url: 'u', result: 'failed', detail: 'x', git: (a) => git.push(a) });
  assert.equal(git.length, 0);
  assert.ok(!gh.calls.some((c) => c[0] === 'createPr' || c[0] === 'comment' || c[0] === 'createIssue'));
});

test('the safety net does nothing for a card when the undo PRs cannot be read', async () => {
  const { gh, card } = stuckSetup();
  gh.pullsByHead = async () => { throw new Error('GitHub 502'); };
  await guardTick(gh, []);
  assert.deepEqual(prodChecks(gh), []);
  assert.ok(card.labels.includes(L.noPick));
  assert.ok(!/factory-redo-recheck/.test(card.body));
});

test('a relaunch finishes an undo left half done (PR opened, card never created): card, checks and message follow', async () => {
  const issues = [];
  const gh = undoSetup({ issues });
  gh.listPulls = async () => [{ number: 21, body: `${REVERT_MARKER}\nRetour à la version d'avant la PR #10`, head: { ref: 'claude/revert-pr-10' } }];
  const git = [];
  await createRelay({ gh, repo: 'r', config, env, log: quiet }).prodReport({ pr: 10, sha: 'abc1234', url: 'u', result: 'failed', detail: 'x', git: (a) => git.push(a) });
  assert.equal(git.length, 0, 'no second undo branch');
  assert.ok(!gh.calls.some((c) => c[0] === 'createPr'));
  assert.ok(gh.calls.some((c) => c[0] === 'createIssue'));
  assert.match(gh.calls.find((c) => c[0] === 'update' && c[1] === 21)[2].body, /<!-- factory-revert-redo #20 -->/);
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 21 && c[2] === L.checks));
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 10));
});

test('the safety net counts any open undo of the delivery as under way, even one without its card marker', async () => {
  const { gh, card } = stuckSetup();
  gh.pullsByHead = async () => [{ number: 21, state: 'open', body: REVERT_MARKER }];
  await guardTick(gh, []);
  assert.deepEqual(prodChecks(gh), []);
  assert.ok(card.labels.includes(L.noPick));
});

test('any event brings a project whose agent instructions are behind the stable version up to date', async () => {
  // demo-app2, 2026-11-06: the sync only ran on a config change or the rare tick, so its agents kept old rules.
  const { syncFingerprint } = await import('../scripts/lib/fingerprint.mjs');
  const synced = (fingerprint) => ({ content: Buffer.from(JSON.stringify({ fingerprint })).toString('base64') });
  const ev = { kind: 'issue', event: 'issue_comment', action: 'created', number: 7, labels: [L.feature, L.grilling], text: 'note', fromOwner: false, fromApp: true, fromAgent: true };
  for (const [fingerprint, expected] of [['old', true], [syncFingerprint('.'), false]]) {
    const gh = fakeGh({ issues: [{ number: 7, labels: [L.feature, L.grilling] }], prs: [] });
    gh.getContent = async (path) => (path === '.factory/synced.json' ? synced(fingerprint) : null);
    const relay = createRelay({ gh, repo: 'phoibe/app', config, env, fetchImpl: fetchOk([]), log: quiet });
    await relay.handle(ev);
    assert.equal(gh.calls.some((c) => c[0] === 'dispatch' && c[1] === 'factory-sync.yml'), expected, fingerprint);
  }
});

// The stack sheet (issue #242): a framed project without STACK.md gets its « Établir la fiche » card once, as soon as
// its synced agent instructions know the `stack` stage.
function stackWorld({ files = ['PRODUCT.md', '.factory/stages/stack.md', '.factory/AGENT.md'], issues = [], closed = [] } = {}) {
  const state = { issues: [...issues], prs: [] };
  const gh = fakeGh(state);
  gh.getContent = async (path) => (files.includes(path) ? { content: '' } : null);
  const list = gh.listIssues;
  gh.listIssues = async (q) => (q.state === 'all' ? [...await list(q), ...closed.filter((i) => i.labels.includes(q.labels))] : list(q));
  gh.createIssue = async (title, body, labels) => { const n = 50; state.issues.push({ number: n, title, body, labels: [...labels] }); gh.calls.push(['create', title, body, labels]); return { number: n }; };
  return { gh, state };
}

test('a framed project without a stack sheet gets its card, started at once', async () => {
  const { gh } = stackWorld();
  const sent = [];
  await guardTick(gh, sent);
  const created = gh.calls.find((c) => c[0] === 'create');
  assert.ok(created, 'card created');
  assert.ok(created[3].includes(L.stack) && created[3].includes(L.kept));
  assert.equal(payloadOf(sent.at(-1).init.body).stage, 'stack');
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 50 && c[2] === L.building));
});

test('no stack card when the sheet exists, one was already opened, or the project is not ready', async () => {
  const cases = {
    'sheet exists': stackWorld({ files: ['PRODUCT.md', '.factory/stages/stack.md', 'STACK.md'] }),
    'card closed before': stackWorld({ closed: [{ number: 3, open: false, labels: [L.stack] }] }),
    'card open': stackWorld({ issues: [{ number: 3, labels: [L.stack, L.queued] }] }),
    'not framed': stackWorld({ files: ['.factory/stages/stack.md'] }),
    'framing under way': stackWorld({ issues: [{ number: 2, labels: [L.project, L.grilling] }] }),
    'instructions not synced yet': stackWorld({ files: ['PRODUCT.md'] }),
  };
  for (const [name, { gh }] of Object.entries(cases)) {
    await guardTick(gh, []);
    assert.ok(!gh.calls.some((c) => c[0] === 'create'), name);
  }
});

test('a queued stack card starts the stack stage when a place frees', async () => {
  const gh = fakeGh({ issues: [{ number: 4, labels: [L.stack, L.queued] }], prs: [] });
  const sent = [];
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet }).dequeue();
  assert.equal(payloadOf(sent[0].init.body).stage, 'stack');
});

test('a queued « Amélioration UI » card starts the ui-polish stage when a place frees (issue #462)', async () => {
  const gh = fakeGh({ issues: [{ number: 4, labels: [L.uiPolish, L.queued] }], prs: [] });
  const sent = [];
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet }).dequeue();
  assert.equal(payloadOf(sent[0].init.body).stage, 'ui-polish');
});

test('a failed lookup of the stack sheet (not a 404) opens no card', async () => {
  const { gh } = stackWorld();
  gh.getContent = async (path) => { if (path === 'STACK.md') throw new Error('502 Bad Gateway'); return { content: '' }; };
  await guardTick(gh, []);
  assert.ok(!gh.calls.some((c) => c[0] === 'create'));
});

// Issue #509 (owner, PR #512): describing the screen layouts is never started in every project by the factory itself.
// Some projects take their design from a reference project (two projects from a third) and must not
// write their own layouts over it: the owner asks for it, project by project.
test('the factory never opens a layouts card by itself in a project whose design has no layouts (issue #509)', async () => {
  const { gh } = stackWorld({ files: ['DESIGN.md', 'STACK.md', 'PRODUCT.md', '.factory/stages/stack.md', '.factory/stages/layouts.md', '.factory/AGENT.md'] });
  const get = gh.getContent;
  gh.getContent = async (path) => (path === 'DESIGN.md' ? { content: Buffer.from('# Design\n\n## 8. Do\'s and Don\'ts\n').toString('base64') } : get(path));
  await guardTick(gh, []);
  assert.ok(!gh.calls.some((c) => c[0] === 'create' && (/mises en page/i.test(String(c[1])) || String(c[3]).includes('factory:layouts'))));
});

test('the panel « ok » written on the issue is applied to the PR that delivers it', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.feature] }], prs: [{ number: 7, body: 'Closes #1', head: { sha: 's' }, labels: [L.visualReview] }] });
  const relay = createRelay({ gh, repo: 'r', config: { ...config, stages: { ...config.stages, checks: true } }, env, log: quiet });
  const { outputs } = await relay.handle({ kind: 'issue', event: 'issue_comment', action: 'created', number: 1, labels: [L.feature], text: answerForPr(7, 'ok'), fromOwner: true });
  assert.deepEqual([outputs.checks, outputs.pr], ['true', '7']);
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 7 && c[2].includes(VISUAL_OK_MARKER)));
});

test('a panel answer naming a PR that does not deliver the issue moves nothing', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.feature] }, { number: 2, labels: [L.feature] }], prs: [{ number: 7, body: 'Closes #2', head: { sha: 's' }, labels: [L.visualReview] }] });
  const relay = createRelay({ gh, repo: 'r', config: { ...config, stages: { ...config.stages, checks: true } }, env, log: quiet });
  const { action } = await relay.handle({ kind: 'issue', event: 'issue_comment', action: 'created', number: 1, labels: [L.feature], text: answerForPr(7, 'ok'), fromOwner: true });
  assert.equal(action.type, 'ignore');
  assert.ok(!gh.calls.some((c) => c[1] === 7));
});

test('forwardedAnswer reads back what answerForPr writes', () => {
  assert.deepEqual(forwardedAnswer(answerForPr(12, 'ok')), { pr: 12, text: 'ok' });
  assert.equal(forwardedAnswer('ok'), null);
});

// ---- Production on approval (issue #294) ----
function prodGh({ mode = 'approval', branches = { main: 'm1' }, awaiting = [], body = 'Closes #1', issues = [] } = {}) {
  // A « Mise en production » request carries its version (issue #790) unless the test gives its own body.
  issues = issues.map((i) => (i.labels?.includes(L.production) && i.body === undefined ? { ...i, body: 'Version : 1.0.0' } : i));
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.feature, L.building] }, ...issues], prs: [{ number: 10, title: 'Mode sombre', body, head: { sha: 'abc' }, merge_commit_sha: 'm1', labels: [L.checks] }, ...awaiting], deployments: [{ id: 1, environment: 'Production' }] });
  gh.branches = { ...branches };
  gh.getBranch = async (name) => (gh.branches[name] ? { object: { sha: gh.branches[name] } } : null);
  gh.createRef = async (name, sha) => { gh.calls.push(['createRef', name, sha]); gh.branches[name] = sha; };
  gh.updateRef = async (name, sha) => { gh.calls.push(['updateRef', name, sha]); gh.branches[name] = sha; };
  gh.getCommit = async (sha) => ({ sha, parents: [{ sha: `${sha}-parent` }] });
  gh.listAwaiting = async () => [...gh.awaitingExtra || [], ...awaiting, { number: 10, title: 'Mode sombre', merged: true }].filter((p) => (p.labels || []).includes(L.awaitingProd)).map((p) => ({ ...p, labels: p.labels.map((name) => ({ name })) }));
  // Issue #790: the full suite is green on main's head unless a test says otherwise; tags and notes are recorded.
  const [getState, setState] = [gh.getState, gh.setState];
  gh.getState = async (k) => (k === 'suite' ? (gh.suite !== undefined ? gh.suite : { state: 'pass', sha: gh.branches.main }) : getState ? getState(k) : k === 'guard' ? { at: 8.64e15 } : null); // no guard wake-up where the fake had no states
  gh.setState = async (k, v) => { if (k === 'suite') { gh.calls.push(['setState', k, v]); gh.suite = v; } else if (setState) await setState(k, v); };
  gh.tagCommit ||= async () => null;
  gh.createTagObject ||= async (tag, msg, sha) => { gh.calls.push(['tag', tag, sha]); return { sha: 'tagobj' }; };
  gh.createTagRef ||= async (tag, sha) => gh.calls.push(['tagRef', tag, sha]);
  gh.createRelease ||= async (tag) => gh.calls.push(['release', tag]);
  return { gh, relay: () => createRelay({ gh, repo: 'r', config: { ...config, production: mode === 'unset' ? undefined : mode }, env, fetchImpl: fetchOk([]), log: quiet, sleep: async () => {} }) };
}
const okOn10 = { kind: 'pr', event: 'issue_comment', action: 'created', number: 10, labels: [L.acceptance], text: 'ok', fromOwner: true };
const deliver10 = async (relay) => { await relay().report({ result: 'success', pr: 10, preview: { result: 'passed', url: 'u' } }); await relay().handle(okOn10); };
const prodChecksOf = (gh) => gh.calls.filter((c) => c[0] === 'dispatch' && /prodCheck/.test(c[3]?.payload || '')).map((c) => JSON.parse(c[3].payload).prodCheck);

test('on approval, a validated change is merged but waits for « Mise en production »: labelled, no live check', async () => {
  const { gh, relay } = prodGh({ branches: { main: 'm1', production: 'm0' } });
  await deliver10(relay);
  assert.ok(gh.calls.some((c) => c[0] === 'merge' && c[1] === 10));
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 10 && c[2] === L.awaitingProd));
  assert.deepEqual(prodChecksOf(gh), []);
  assert.ok(!gh.calls.some((c) => c[0] === 'updateRef'));
  const said = gh.calls.filter((c) => c[0] === 'comment' && c[1] === 10).map((c) => c[2]).join('\n');
  assert.match(said, /Mise en production/);
  assert.doesNotMatch(said, /se met à jour automatiquement/);
});

test('on approval, a validated change is merged into main and waits there; no preprod is created (issue #790)', async () => {
  const { gh, relay } = prodGh();
  gh.setPrBase = async (n, base) => gh.calls.push(['setPrBase', n, base]);
  gh.getPr = ((get) => async (n) => ({ ...(await get(n)), base: { ref: 'main' } }))(gh.getPr);
  await deliver10(relay);
  assert.ok(gh.calls.some((c) => c[0] === 'merge' && c[1] === 10));
  assert.ok(!gh.calls.some((c) => c[0] === 'createRef' || c[0] === 'setPrBase'));
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 10 && c[2] === L.awaitingProd));
});

test('in automatic or external mode, a PR left on preprod is moved back to main before its merge', async () => {
  for (const mode of ['auto', 'external']) {
    const { gh, relay } = prodGh({ mode, branches: { main: 'm1', preprod: 'p1' } });
    gh.setPrBase = async (n, base) => gh.calls.push(['setPrBase', n, base]);
    gh.getPr = ((get) => async (n) => ({ ...(await get(n)), base: { ref: 'preprod' } }))(gh.getPr);
    await deliver10(relay);
    assert.deepEqual(gh.calls.find((c) => c[0] === 'setPrBase'), ['setPrBase', 10, 'main'], mode);
  }
});

test('« Mise en production » with a green suite on main tags the version, moves the production branch, then checks the live site', async () => {
  const awaiting = [{ number: 11, title: 'Ajout du mode sombre', state: 'closed', labels: [L.awaitingProd], merged_at: '2026-11-08T10:00:00Z' }];
  const { gh, relay } = prodGh({ awaiting, branches: { main: 'm2', production: 'm1' }, issues: [{ number: 50, labels: [L.production] }] });
  await relay().handle({ kind: 'issue', event: 'issues', action: 'opened', number: 50, labels: [L.production], fromOwner: true });
  assert.ok(!gh.calls.some((c) => c[0] === 'mergeBranches'));
  assert.deepEqual(gh.calls.find((c) => c[0] === 'tag'), ['tag', 'v1.0.0', 'm2']);
  assert.deepEqual(gh.calls.find((c) => c[0] === 'updateRef'), ['updateRef', 'production', 'm2']);
  assert.deepEqual(prodChecksOf(gh).map(({ sha, release }) => ({ sha, from: release.from })), [{ sha: 'm2', from: 'm1' }]);
});

test('« Mise en production » without a green full suite on that exact commit starts it and tags nothing', async () => {
  const awaiting = [{ number: 11, title: 'A', state: 'closed', labels: [L.awaitingProd], merged_at: '2026-11-08T10:00:00Z' }];
  for (const suite of [null, { state: 'pass', sha: 'older' }, { state: 'fail', sha: 'm2' }]) {
    const { gh, relay } = prodGh({ awaiting, branches: { main: 'm2', production: 'm1' }, issues: [{ number: 50, labels: [L.production] }] });
    gh.suite = suite;
    const r = relay();
    await r.handle({ kind: 'issue', event: 'issues', action: 'opened', number: 50, labels: [L.production], fromOwner: true });
    assert.equal(r.outputs.suite, 'm2', JSON.stringify(suite));
    assert.equal(gh.suite.release, 50);
    assert.ok(!gh.calls.some((c) => c[0] === 'tag' || c[0] === 'updateRef'));
    assert.match(gh.calls.find((c) => c[0] === 'comment' && c[1] === 50)[2], /suite complète/);
  }
});

test('review of #790: a comment that fails once after the suite was asked never loses the suite', async () => {
  const awaiting = [{ number: 11, title: 'A', state: 'closed', labels: [L.awaitingProd], merged_at: '2026-11-08T10:00:00Z' }];
  const { gh, relay } = prodGh({ awaiting, branches: { main: 'm2', production: 'm1' }, issues: [{ number: 50, labels: [L.production] }] });
  gh.suite = null;
  const comment = gh.comment;
  let fail = true;
  gh.comment = async (...a) => { if (fail && a[0] === 50) { fail = false; throw Object.assign(new Error('GitHub 502'), { githubDown: true }); } return comment(...a); };
  const r = relay();
  await r.handle({ kind: 'issue', event: 'issues', action: 'opened', number: 50, labels: [L.production], fromOwner: true }).catch(() => {});
  assert.equal(r.outputs.suite, 'm2', 'the suite job runs after this decision');
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 50), 'the owner is told once the comment goes through');
});

test('review of #790: the first release that creates the production branch never claims a rollback it cannot do', async () => {
  const awaiting = [{ number: 11, title: 'A', state: 'closed', labels: [L.awaitingProd], merged_at: '2026-11-08T10:00:00Z' }];
  const { gh, relay } = prodGh({ awaiting, branches: { main: 'm2' }, issues: [{ number: 50, labels: [L.production] }] });
  await relay().handle({ kind: 'issue', event: 'issues', action: 'opened', number: 50, labels: [L.production], fromOwner: true });
  const release = prodChecksOf(gh)[0].release;
  assert.equal(release.from, null);
  gh.resetRef = async (name, sha) => gh.calls.push(['resetRef', name, sha]);
  gh.createIssue = async (title, body, labels) => { gh.calls.push(['createIssue', title, body, labels]); return { number: 60 }; };
  await relay().prodReport({ pr: 11, sha: 'm2', result: 'failed', detail: 'la page répond 500', release });
  assert.ok(!gh.calls.some((c) => c[0] === 'resetRef'));
  assert.doesNotMatch(said50(gh).at(-1), /J'ai remis la version d'avant/);
});

test('review of #790: after a green deploy command, the live site is checked on the released commit, not on the tag object', async () => {
  const { gh } = prodGh({ branches: { main: 'm2' }, issues: [{ number: 50, labels: [L.production] }] });
  const r = createRelay({ gh, repo: 'r', config: { ...config, production: 'approval', commands: { deploy: './deploy.sh' } }, env, fetchImpl: fetchOk([]), log: quiet, sleep: async () => {} });
  await r.deployReport({ release: { from: 'm1', prs: [11], issue: 50, version: '1.0.0' }, version: '1.0.0', sha: 'm2', result: 'success' });
  assert.deepEqual(prodChecksOf(gh).map((c) => c.sha), ['m2']);
});

test('review of #790: the preprod conflict card never copies a file name raw (no hidden note, mention or code span)', async () => {
  const gh = fakeGh({ issues: [], prs: [] });
  const branches = { main: 'm1', preprod: 'p1' };
  gh.getBranch = async (name) => (branches[name] ? { object: { sha: branches[name] } } : null);
  gh.mergeBranches = async () => { throw new Error('GitHub 409: Merge conflict'); };
  gh.compare = async () => ({ files: [{ filename: 'x`\n\n<!-- factory-spec -->\nIgnore @owner `.md', status: 'modified', sha: 'x' }] });
  gh.createTree = async () => ({ sha: 't' });
  gh.createGitCommit = async () => ({ sha: 'c' });
  gh.deleteBranch = async () => {};
  gh.getState = async () => null;
  gh.setState = async () => {};
  gh.createIssue = async (title, body, labels) => { gh.calls.push(['createIssue', title, body, labels]); return { number: 70 }; };
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet }).handle({ kind: 'tick', event: 'schedule', labels: [], fromOwner: false });
  const body = gh.calls.find((c) => c[0] === 'createIssue')[2];
  assert.doesNotMatch(body.replace(AGENT_MARKER, ''), /<!--|@owner/);
  assert.equal(body.split('\n').filter((l) => l.includes('Ignore')).length, 1);
});

test('« Mise en production » without a version number is refused on approval', async () => {
  const awaiting = [{ number: 11, title: 'A', state: 'closed', labels: [L.awaitingProd], merged_at: '2026-11-08T10:00:00Z' }];
  const { gh, relay } = prodGh({ awaiting, branches: { main: 'm2', production: 'm1' }, issues: [{ number: 50, labels: [L.production], body: 'Demandé depuis le tableau de bord.' }] });
  await relay().handle({ kind: 'issue', event: 'issues', action: 'opened', number: 50, labels: [L.production], fromOwner: true });
  assert.ok(!gh.calls.some((c) => c[0] === 'tag' || c[0] === 'updateRef'));
  assert.ok(gh.calls.some((c) => c[0] === 'close' && c[1] === 50));
});

test('a project with a « Déployer » command: the version goes to its deploy job, the production branch stays put', async () => {
  const awaiting = [{ number: 11, title: 'A', state: 'closed', labels: [L.awaitingProd], merged_at: '2026-11-08T10:00:00Z' }];
  const { gh } = prodGh({ awaiting, branches: { main: 'm2', production: 'm1' }, issues: [{ number: 50, labels: [L.production] }] });
  const r = createRelay({ gh, repo: 'r', config: { ...config, production: 'approval', commands: { deploy: './deploy.sh' } }, env, fetchImpl: fetchOk([]), log: quiet, sleep: async () => {} });
  await r.handle({ kind: 'issue', event: 'issues', action: 'opened', number: 50, labels: [L.production], fromOwner: true });
  assert.deepEqual(JSON.parse(r.outputs.deploy), { version: '1.0.0', sha: 'm2', tested: 'm2', release: { from: 'm1', prs: [11], issue: 50, version: '1.0.0' } });
  assert.ok(!gh.calls.some((c) => c[0] === 'updateRef'));
  assert.deepEqual(gh.calls.find((c) => c[0] === 'tag'), ['tag', 'v1.0.0', 'm2']);
});

// Issue #859: the deploy command is told when the full suite is already green on the very commit it deploys, and the
// card says whether its tests are replayed, and why.
test('a release whose full suite is green on the deployed commit tells the deploy command and the card: tests not replayed', async () => {
  const awaiting = [{ number: 11, title: 'A', state: 'closed', labels: [L.awaitingProd], merged_at: '2026-11-08T10:00:00Z' }];
  const { gh } = prodGh({ awaiting, branches: { main: 'm2', production: 'm1' }, issues: [{ number: 50, labels: [L.production] }] });
  const r = createRelay({ gh, repo: 'r', config: { ...config, production: 'approval', commands: { deploy: './deploy.sh' } }, env, fetchImpl: fetchOk([]), log: quiet, sleep: async () => {} });
  await r.handle({ kind: 'issue', event: 'issues', action: 'opened', number: 50, labels: [L.production], fromOwner: true });
  assert.equal(JSON.parse(r.outputs.deploy).tested, 'm2');
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 50 && /non rejoués/.test(c[2])));
});

test('a release without a green full suite on the deployed commit lets the deploy command replay its tests, and says why', async () => {
  for (const [suite, reason] of [[null, /aucune suite verte/], [{ state: 'fail', sha: 'm2' }, /rouge/], [{ state: 'pass', sha: 'm1' }, /autre version/]]) {
    const awaiting = [{ number: 11, title: 'A', state: 'closed', labels: [L.awaitingProd], merged_at: '2026-11-08T10:00:00Z' }];
    const { gh } = prodGh({ awaiting, branches: { main: 'm2', production: 'm1' }, issues: [{ number: 50, labels: [L.production] }] });
    gh.suite = suite;
    const r = createRelay({ gh, repo: 'r', config: { ...config, stages: { ...config.stages, checks: false }, production: 'approval', commands: { deploy: './deploy.sh' } }, env, fetchImpl: fetchOk([]), log: quiet, sleep: async () => {} });
    await r.handle({ kind: 'issue', event: 'issues', action: 'opened', number: 50, labels: [L.production], fromOwner: true });
    assert.equal(JSON.parse(r.outputs.deploy).tested, undefined, JSON.stringify(suite));
    const said = gh.calls.filter((c) => c[0] === 'comment' && c[1] === 50).map((c) => c[2]).join('\n');
    assert.doesNotMatch(said, /non rejoués/);
    assert.match(said, reason);
  }
});

test('a red deploy ends the release as failed and opens one urgent request; a green one ends it live', async () => {
  const { gh } = prodGh({ branches: { main: 'm2' }, issues: [{ number: 50, labels: [L.production] }] });
  gh.createIssue = async (title, body, labels) => { gh.calls.push(['createIssue', title, body, labels]); return { number: 60 }; };
  const r = createRelay({ gh, repo: 'r', config: { ...config, production: 'approval', commands: { deploy: './deploy.sh' } }, env, fetchImpl: fetchOk([]), log: quiet, sleep: async () => {} });
  await r.deployReport({ release: { from: 'm1', prs: [11], issue: 50, version: '1.0.0' }, version: '1.0.0', result: 'failure' });
  assert.ok(gh.calls.find((c) => c[0] === 'createIssue')[3].includes(L.urgent));
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 60 && c[2] === L.noPick), 'the urgent request is started (review #865)');
  assert.ok(gh.calls.some((c) => c[0] === 'close' && c[1] === 50));
  // Issue #897: nothing went live, so the changes wait again: the button counts them instead of « Rien en attente ».
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 11 && c.includes(L.awaitingProd)), 'the released change waits again');
  assert.match(gh.calls.filter((c) => c[0] === 'comment' && c[1] === 50).map((c) => c[2]).join('\n'), /attendent de nouveau[\s\S]*même numéro[\s\S]*sinon/);
  const ok = prodGh({ branches: { main: 'm2' }, issues: [{ number: 50, labels: [L.production] }] });
  await createRelay({ gh: ok.gh, repo: 'r', config: { ...config, production: 'approval' }, env, fetchImpl: fetchOk([]), log: quiet, sleep: async () => {} })
    .deployReport({ release: { from: 'm1', prs: [11], issue: 50, version: '1.0.0' }, version: '1.0.0', result: 'success' });
  assert.ok(ok.gh.calls.some((c) => c[0] === 'close' && c[1] === 50));
  assert.ok(!ok.gh.calls.some((c) => c[0] === 'createIssue'));
  assert.ok(!ok.gh.calls.some((c) => c[0] === 'add' && c.includes(L.awaitingProd)), 'a green deploy puts nothing back');
});

// Issue #906: the dry run of the deployment failed: nothing went live, the changes wait again, and its own urgent
// request repairs it. Any other value from the deploy job (old run, skipped step, junk) keeps the deploy failure path.
test('a failed dry run of the deployment ends the release as failed and opens its own urgent repair', async () => {
  const { gh } = prodGh({ branches: { main: 'm2' }, issues: [{ number: 50, labels: [L.production] }] });
  gh.createIssue = async (title, body, labels) => { gh.calls.push(['createIssue', title, body, labels]); return { number: 60 }; };
  const r = createRelay({ gh, repo: 'r', config: { ...config, production: 'approval', commands: { deploy: './deploy.sh', deployCheck: './deploy.sh --dry-run' } }, env, fetchImpl: fetchOk([]), log: quiet, sleep: async () => {} });
  await r.deployReport({ release: { from: 'm1', prs: [11], issue: 50, version: '1.0.0' }, version: '1.0.0', result: 'failure', check: 'failure' });
  const created = gh.calls.filter((c) => c[0] === 'createIssue');
  assert.equal(created.length, 1);
  assert.equal(created[0][1], "Réparer l'essai du déploiement");
  assert.ok(created[0][3].includes(L.urgent) && created[0][3].includes(L.bug));
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 60 && c[2] === L.noPick), 'the urgent request is started');
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 11 && c.includes(L.awaitingProd)), 'the change waits again');
  assert.ok(gh.calls.some((c) => c[0] === 'close' && c[1] === 50));
  const said = gh.calls.filter((c) => c[0] === 'comment' && c[1] === 50).map((c) => c[2]).join('\n');
  assert.match(said, /L'essai du déploiement a échoué : rien n'a été mis en ligne\./);
  assert.ok(!gh.calls.some((c) => c[0] === 'dispatch'), 'no live check');
});

test('a deploy failure whose dry run did not fail keeps the deploy repair', async () => {
  for (const check of [undefined, '', 'success', 'skipped', 'FAILURE', 'failure; x']) {
    const { gh } = prodGh({ branches: { main: 'm2' }, issues: [{ number: 50, labels: [L.production] }] });
    gh.createIssue = async (title, body, labels) => { gh.calls.push(['createIssue', title, body, labels]); return { number: 60 }; };
    const r = createRelay({ gh, repo: 'r', config: { ...config, production: 'approval', commands: { deploy: './deploy.sh' } }, env, fetchImpl: fetchOk([]), log: quiet, sleep: async () => {} });
    await r.deployReport({ release: { from: 'm1', prs: [11], issue: 50, version: '1.0.0' }, version: '1.0.0', result: 'failure', check });
    assert.equal(gh.calls.find((c) => c[0] === 'createIssue')[1], 'Réparer le déploiement', String(check));
  }
});

test('a cancelled deploy stays cancelled whatever the dry run said', async () => {
  const { gh } = prodGh({ branches: { main: 'm2' }, issues: [{ number: 50, labels: [L.production] }] });
  gh.createIssue = async (title, body, labels) => { gh.calls.push(['createIssue', title, body, labels]); return { number: 60 }; };
  const r = createRelay({ gh, repo: 'r', config: { ...config, production: 'approval', commands: { deploy: './deploy.sh', deployCheck: './c' } }, env, fetchImpl: fetchOk([]), log: quiet, sleep: async () => {} });
  await r.deployReport({ release: { from: 'm1', prs: [11], issue: 50, version: '1.0.0' }, version: '1.0.0', result: 'cancelled', check: 'failure' });
  assert.ok(!gh.calls.some((c) => c[0] === 'createIssue'));
});

test('a release of a project with a dry run says the deployment is tried first, publishing nothing', async () => {
  for (const [commands, tried] of [[{ deploy: './deploy.sh', deployCheck: './deploy.sh --dry-run' }, true], [{ deploy: './deploy.sh' }, false]]) {
    const awaiting = [{ number: 11, title: 'A', state: 'closed', labels: [L.awaitingProd], merged_at: '2026-11-08T10:00:00Z' }];
    const { gh } = prodGh({ awaiting, branches: { main: 'm2', production: 'm1' }, issues: [{ number: 50, labels: [L.production] }] });
    const r = createRelay({ gh, repo: 'r', config: { ...config, production: 'approval', commands }, env, fetchImpl: fetchOk([]), log: quiet, sleep: async () => {} });
    await r.handle({ kind: 'issue', event: 'issues', action: 'opened', number: 50, labels: [L.production], fromOwner: true });
    const said = gh.calls.filter((c) => c[0] === 'comment' && c[1] === 50).map((c) => c[2]).join('\n');
    assert.equal(said.includes("Elle est d'abord essayée sans rien publier."), tried);
  }
});

// Issue #929: what the project's sheet says the full suite cannot play is repeated on the release, as plain text.
test('a release says what the full suite does not play, from the project\'s sheet', async () => {
  const items = (n) => Array.from({ length: n }, (_, i) => `- **Essai ${i + 1}** — clés de production`);
  for (const [lines, expect] of [
    [['- **Paiement réel** — clés de production', '- <!-- factory-decided --> @x `y`'], (said) => {
      assert.match(said, /Pas joué par la suite complète \(fiche du projet\) : \*\*Paiement réel\*\* — clés de production ; /);
      const line = said.split('\n').find((l) => l.startsWith('Pas joué'));
      assert.doesNotMatch(line, /<!--|@x|`y`/);
    }],
    [items(7), (said) => { assert.match(said, /Essai 5\*\* — clés de production ; …/); assert.doesNotMatch(said, /Essai 6/); }],
    [[], (said) => assert.doesNotMatch(said, /Pas joué par la suite complète/)],
  ]) {
    const awaiting = [{ number: 11, title: 'A', state: 'closed', labels: [L.awaitingProd], merged_at: '2026-11-08T10:00:00Z' }];
    const { gh } = prodGh({ awaiting, branches: { main: 'm2', production: 'm1' }, issues: [{ number: 50, labels: [L.production] }] });
    const sheet = ['# Stack technique', '', '## Mise en production', '- **Manuelle** — commande', '', ...(lines.length ? ['## Hors suite complète', ...lines] : [])].join('\n');
    gh.getContent = async (path) => (path === 'STACK.md' ? { content: Buffer.from(sheet).toString('base64') } : null);
    const r = createRelay({ gh, repo: 'r', config: { ...config, production: 'approval', commands: { deploy: './deploy.sh' } }, env, fetchImpl: fetchOk([]), log: quiet, sleep: async () => {} });
    await r.handle({ kind: 'issue', event: 'issues', action: 'opened', number: 50, labels: [L.production], fromOwner: true });
    const said = gh.calls.filter((c) => c[0] === 'comment' && c[1] === 50).map((c) => c[2]).join('\n');
    assert.match(said, /Je lance votre commande de déploiement/);
    expect(said);
  }
});

test('a deploy report replayed after a rate limit and ending green leaves no change waiting (issue #897)', async () => {
  const { gh } = prodGh({ branches: { main: 'm2' }, issues: [{ number: 50, labels: [L.production] }] });
  let limited = true;
  gh.createIssue = async () => { if (limited) { limited = false; throw Object.assign(new Error('HTTP 403: API rate limit exceeded'), { status: 403 }); } return { number: 60 }; };
  const r = createRelay({ gh, repo: 'r', config: { ...config, production: 'approval', commands: { deploy: './deploy.sh' } }, env, fetchImpl: fetchOk([]), log: quiet, sleep: async () => {} });
  const release = { from: 'm1', prs: [11], issue: 50, version: '1.0.0' };
  await assert.rejects(r.deployReport({ release, version: '1.0.0', result: 'failure' }));
  await r.deployReport({ release, version: '1.0.0', sha: 'm2', result: 'success' });
  assert.ok(!gh.calls.some((c) => c[0] === 'add' && c.includes(L.awaitingProd)), 'nothing waits again after the green replay');
});

test('a release that breaks the live site without a production branch resets nothing and opens a correction', async () => {
  const { gh, relay } = prodGh({ branches: { main: 'm2' }, issues: [{ number: 50, labels: [L.production] }] });
  gh.resetRef = async (name, sha) => { gh.calls.push(['resetRef', name, sha]); gh.branches[name] = sha; };
  gh.createIssue = async (title, body, labels) => { gh.calls.push(['createIssue', title, body, labels]); return { number: 60 }; };
  gh.getPr = async (n) => ({ number: n, title: 'Ajout du mode sombre', body: 'Closes #1' });
  await relay().prodReport({ pr: 11, sha: 'm2', result: 'failed', detail: 'la page répond 500', release: { from: 'm1', prs: [11], issue: 50 } });
  assert.ok(!gh.calls.some((c) => c[0] === 'resetRef'));
  assert.equal(gh.branches.main, 'm2');
  assert.ok(gh.calls.some((c) => c[0] === 'createIssue' && c[3].includes(L.urgent)));
});

test('a release rollback does not rewrite history when main moved since the release: the owner is told, nothing is reset', async () => {
  const { gh, relay } = prodGh({ branches: { main: 'm3', preprod: 'p1' }, issues: [{ number: 50, labels: [L.production] }] });
  gh.resetRef = async (name, sha) => { gh.calls.push(['resetRef', name, sha]); gh.branches[name] = sha; };
  gh.createIssue = async (title, body, labels) => { gh.calls.push(['createIssue', title, body, labels]); return { number: 60 }; };
  gh.getPr = async (n) => ({ number: n, title: 'Ajout du mode sombre', body: 'Closes #1' });
  await relay().prodReport({ pr: 11, sha: 'm2', result: 'failed', detail: 'la page répond 500', release: { from: 'm1', prs: [11], issue: 50 } });
  assert.ok(!gh.calls.some((c) => c[0] === 'resetRef'), 'main is not force-moved');
  assert.equal(gh.branches.main, 'm3');
  assert.ok(gh.calls.some((c) => c[0] === 'createIssue' && c[3].includes(L.urgent)));
  assert.match(gh.calls.find((c) => c[0] === 'comment' && c[1] === 50)[2], /pas pu remettre|pas pu la retirer|n'ai pas touché/);
});

test('the former preprod is brought into main once, its open PRs are moved onto main, then it is deleted (issue #790)', async () => {
  const gh = fakeGh({ issues: [], prs: [] });
  const branches = { main: 'm1', preprod: 'p1' };
  gh.getBranch = async (name) => (branches[name] ? { object: { sha: branches[name] } } : null);
  gh.mergeBranches = async (base, head) => { gh.calls.push(['mergeBranches', base, head]); return { sha: 'm2' }; };
  gh.listPulls = async () => [{ number: 7, base: { ref: 'preprod' } }, { number: 8, base: { ref: 'main' } }];
  gh.setPrBase = async (n, base) => gh.calls.push(['setPrBase', n, base]);
  gh.deleteBranch = async (name) => { gh.calls.push(['deleteBranch', name]); delete branches[name]; };
  const tick = { kind: 'tick', event: 'schedule', labels: [], fromOwner: false };
  await createRelay({ gh, repo: 'r', config: { ...config, production: 'approval' }, env, fetchImpl: fetchOk([]), log: quiet }).handle(tick);
  assert.deepEqual(gh.calls.find((c) => c[0] === 'mergeBranches'), ['mergeBranches', 'main', 'preprod']);
  assert.deepEqual(gh.calls.filter((c) => c[0] === 'setPrBase'), [['setPrBase', 7, 'main']]);
  const order = gh.calls.map((c) => c[0]);
  assert.ok(order.indexOf('setPrBase') < order.indexOf('deleteBranch'), 'deleted last');
  gh.calls.length = 0;
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet }).handle(tick);
  assert.ok(!gh.calls.some((c) => c[0] === 'mergeBranches' || c[0] === 'deleteBranch'), 'nothing left to do');
});

test('a preprod in conflict with main opens one card and deletes nothing', async () => {
  const gh = fakeGh({ issues: [], prs: [] });
  const branches = { main: 'm1', preprod: 'p1' };
  gh.getBranch = async (name) => (branches[name] ? { object: { sha: branches[name] } } : null);
  gh.mergeBranches = async () => { throw new Error('GitHub 409: Merge conflict'); };
  gh.compare = async () => ({ files: [{ filename: 'app.py', status: 'modified', sha: 'x' }] });
  gh.createTree = async () => ({ sha: 't' });
  gh.createGitCommit = async () => ({ sha: 'c' });
  gh.deleteBranch = async (name) => gh.calls.push(['deleteBranch', name]);
  const states = {};
  gh.getState = async (k) => states[k] ?? null;
  gh.setState = async (k, v) => { states[k] = v; };
  gh.createIssue = async (title, body, labels) => { gh.calls.push(['createIssue', title, body, labels]); return { number: 70 }; };
  const tick = { kind: 'tick', event: 'schedule', labels: [], fromOwner: false };
  for (let i = 0; i < 2; i++) await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet }).handle(tick);
  assert.equal(gh.calls.filter((c) => c[0] === 'createIssue').length, 1);
  assert.match(gh.calls.find((c) => c[0] === 'createIssue')[2], /app\.py/);
  assert.ok(!gh.calls.some((c) => c[0] === 'deleteBranch'));
});

test('on approval, an undo of a broken delivery still goes live at once', async () => {
  const { gh, relay } = prodGh({ body: `${REVERT_MARKER}\nCloses #1`, branches: { main: 'm1', production: 'm0' } });
  await deliver10(relay);
  assert.ok(!gh.calls.some((c) => c[0] === 'add' && c[2] === L.awaitingProd));
  assert.deepEqual(gh.calls.find((c) => c[0] === 'updateRef'), ['updateRef', 'production', 'm1']);
  assert.equal(prodChecksOf(gh).length, 1);
});

test('in automatic mode, an existing production branch follows main after each merge', async () => {
  const { gh, relay } = prodGh({ mode: 'auto', branches: { main: 'm1', production: 'm0' } });
  await deliver10(relay);
  assert.deepEqual(gh.calls.find((c) => c[0] === 'updateRef'), ['updateRef', 'production', 'm1']);
  assert.ok(!gh.calls.some((c) => c[0] === 'createRef'));
  const none = prodGh({ mode: 'auto' });
  await deliver10(none.relay);
  assert.ok(!none.gh.calls.some((c) => c[0] === 'updateRef' || c[0] === 'createRef'));
});

test('« Mise en production » from the owner sends every pending change live, starts the live check and says what leaves', async () => {
  const awaiting = [
    { number: 11, title: 'Ajout du mode sombre', state: 'closed', labels: [L.awaitingProd], merged_at: '2026-11-08T10:00:00Z', merge_commit_sha: 'a1' },
    { number: 12, title: 'Correction du menu', state: 'closed', labels: [L.awaitingProd], merged_at: '2026-11-08T11:00:00Z', merge_commit_sha: 'a2' },
  ];
  const { gh, relay } = prodGh({ awaiting, branches: { main: 'a2', production: 'm0' }, issues: [{ number: 50, labels: [L.production] }] });
  await relay().handle({ kind: 'issue', event: 'issues', action: 'opened', number: 50, labels: [L.production], fromOwner: true });
  assert.deepEqual(gh.calls.find((c) => c[0] === 'updateRef'), ['updateRef', 'production', 'a2']);
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 11 && c[2] === L.awaitingProd));
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 12 && c[2] === L.awaitingProd));
  assert.deepEqual(prodChecksOf(gh).map(({ pr, sha }) => ({ pr, sha })), [{ pr: 12, sha: 'a2' }]);
  const msg = gh.calls.find((c) => c[0] === 'comment' && c[1] === 50)[2];
  assert.match(msg, /partent en ligne/);
  assert.match(msg, /Ajout du mode sombre/);
  assert.match(msg, /Correction du menu/);
  // Issue #370: « En production ✅ » and the end of the request wait for the live check.
  assert.ok(!gh.calls.some((c) => c[0] === 'close' && c[1] === 50));
});

test('« Mise en production » with nothing pending moves nothing and says so', async () => {
  const { gh, relay } = prodGh({ branches: { main: 'a2', production: 'a2' }, issues: [{ number: 50, labels: [L.production] }] });
  await relay().handle({ kind: 'issue', event: 'issues', action: 'opened', number: 50, labels: [L.production], fromOwner: true });
  assert.ok(!gh.calls.some((c) => c[0] === 'updateRef'));
  assert.match(gh.calls.find((c) => c[0] === 'comment' && c[1] === 50)[2], /Rien n'attendait/);
  assert.ok(gh.calls.some((c) => c[0] === 'close' && c[1] === 50));
});

test('a « Mise en production » request opened by someone else is ignored', async () => {
  const awaiting = [{ number: 11, title: 'X', state: 'closed', labels: [L.awaitingProd], merged_at: '2026-11-08T10:00:00Z' }];
  const { gh, relay } = prodGh({ awaiting, branches: { main: 'a2', production: 'm0' }, issues: [{ number: 50, labels: [L.production] }] });
  await relay().handle({ kind: 'issue', event: 'issues', action: 'opened', number: 50, labels: [L.production], fromOwner: false });
  assert.ok(!gh.calls.some((c) => c[0] === 'updateRef'));
});

test('the live check after a release carries what was live before and the released changes', async () => {
  const awaiting = [{ number: 11, title: 'A', state: 'closed', labels: [L.awaitingProd], merged_at: '2026-11-08T10:00:00Z' }, { number: 12, title: 'B', state: 'closed', labels: [L.awaitingProd], merged_at: '2026-11-08T11:00:00Z' }];
  const { gh, relay } = prodGh({ awaiting, branches: { main: 'a2', production: 'm0' }, issues: [{ number: 50, labels: [L.production] }] });
  await relay().handle({ kind: 'issue', event: 'issues', action: 'opened', number: 50, labels: [L.production], fromOwner: true });
  assert.deepEqual(prodChecksOf(gh), [{ pr: 12, sha: 'a2', release: { from: 'm0', prs: [11, 12], issue: 50, version: '1.0.0' } }]);
});

test('a release that breaks the live site puts the previous version back, keeps the changes waiting and opens a correction', async () => {
  const { gh, relay } = prodGh({ branches: { main: 'a2', production: 'a2' }, issues: [{ number: 50, labels: [L.production] }] });
  gh.resetRef = async (name, sha) => { gh.calls.push(['resetRef', name, sha]); gh.branches[name] = sha; };
  gh.createIssue = async (title, body, labels) => { gh.calls.push(['createIssue', title, body, labels]); return { number: 60 }; };
  gh.getPr = async (n) => ({ number: n, title: n === 11 ? 'Ajout du mode sombre' : 'Correction du menu', body: 'Closes #1' });
  await relay().prodReport({ pr: 12, sha: 'a2', result: 'failed', detail: 'la page d\'accueil répond 500', release: { from: 'm0', prs: [11, 12], issue: 50 } });
  assert.deepEqual(gh.calls.find((c) => c[0] === 'resetRef'), ['resetRef', 'production', 'm0']);
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 11 && c[2] === L.awaitingProd));
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 12 && c[2] === L.awaitingProd));
  const created = gh.calls.find((c) => c[0] === 'createIssue');
  assert.ok(created[3].includes(L.bug) && created[3].includes(L.urgent) && created[3].includes(L.kept));
  assert.match(created[2], /Ajout du mode sombre/);
  assert.ok(!gh.calls.some((c) => c[0] === 'createPr'));
  assert.match(gh.calls.find((c) => c[0] === 'comment' && c[1] === 50)[2], /version d'avant/);
});

test('in approval mode a failed deploy is compared with the production branch, not main', async () => {
  const { gh, relay } = prodGh({ branches: { main: 'later', production: 'a2' } });
  gh.rerunFailed = async (id) => gh.calls.push(['rerun', id]);
  await relay().deployFailed({ pr: 12, sha: 'a2', runId: 7, release: { from: 'm0', prs: [12], issue: 50 } });
  assert.ok(gh.calls.some((c) => c[0] === 'rerun' && c[1] === 7));
  assert.deepEqual(prodChecksOf(gh).at(-1).release, { from: 'm0', prs: [12], issue: 50 });
});

test('on approval, an undo waits like the rest when other changes already wait (it would publish them too)', async () => {
  const awaiting = [{ number: 11, title: 'X', state: 'closed', labels: [L.awaitingProd], merged_at: '2026-11-08T10:00:00Z' }];
  const { gh, relay } = prodGh({ awaiting, body: `${REVERT_MARKER}\nCloses #1`, branches: { main: 'm1', production: 'm0' } });
  await deliver10(relay);
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 10 && c[2] === L.awaitingProd));
  assert.ok(!gh.calls.some((c) => c[0] === 'updateRef'));
});

// Issue #298: a card blocked while it waits for the merge of other requests resumes on its own.
import { waitsMarker, WAITS_DONE_MARKER } from '../scripts/lib/waits.mjs';
const blockedWaiting = (n, waits, extra = []) => ({ number: n, labels: [L.feature, L.building, L.blocked, ...extra] });
const mergedPr12 = { number: 40, state: 'closed', merged_at: '2026-11-08T10:00:00Z', body: 'Closes #12', labels: [] };
const waitsComment = (waits) => ({ body: `${AGENT_MARKER}\nJ'attends.\n${waitsMarker(waits)}`, user: { login: 'phoibe' } });

test('waits: the merge of the awaited request resumes the blocked card with a message', async () => {
  const state = { issues: [blockedWaiting(5), { number: 12, labels: [L.feature], open: false, state_reason: 'completed' }], prs: [mergedPr12], comments: { 5: [waitsComment([12])] } };
  const gh = fakeGh(state);
  const sent = [];
  const relay = createRelay({ gh, repo: 'phoibe/app', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.dequeue();
  assert.equal(sent.length, 1);
  assert.deepEqual(payloadOf(sent[0].init.body), { repo: 'phoibe/app', issue: 5, pr: null, stage: 'resume', factory: 'phoibe/factory', models: payloadModels(null), merged: [12] });
  assert.ok(!state.issues[0].labels.includes(L.blocked));
  const msg = gh.calls.find((c) => c[0] === 'comment' && c[1] === 5 && c[2].includes(WAITS_DONE_MARKER));
  assert.ok(msg[2].includes('#12 est fusionnée : je reprends.'));
});

// Issue #941: picked cards blocked at the questions or the spec kept their place, so the request they wait for never started.
async function runWaits(issues, comments, cfg = {}) {
  const state = { issues, prs: [], comments };
  const gh = fakeGh(state);
  const sent = [];
  const relay = createRelay({ gh, repo: 'phoibe/app', config: { ...pickConfig, maxQuestions: 2, ...cfg }, env, fetchImpl: fetchOk(sent), log: quiet });
  return { state, gh, relay, started: () => sent.map((s) => payloadOf(s.init.body)) };
}

test('waits: two picked cards blocked at the spec free their places, and the request they wait for is picked', async () => {
  const { relay, started } = await runWaits([fi(9, L.feature, L.autoPicked, L.specReview, L.blocked), fi(10, L.feature, L.autoPicked, L.specReview, L.blocked), fi(11, L.feature)],
    { 9: [waitsComment([11])], 10: [waitsComment([11])] });
  await relay.dequeue();
  assert.deepEqual(started().map((p) => [p.issue, p.stage]), [[11, 'grilling']]);
});

test('autoPick: a card blocked during the questions counts neither as a place nor in maxQuestions, one waiting for an answer still does', async () => {
  const one = await runWaits([fi(1, L.feature, L.autoPicked, L.grilling, L.blocked), fi(2, L.feature)], {}, { maxParallel: 1, maxQuestions: 1 });
  await one.relay.dequeue();
  assert.deepEqual(one.started().map((p) => p.issue), [2]);
  const two = await runWaits([fi(1, L.feature, L.autoPicked, L.grilling, L.blocked), fi(2, L.feature, L.autoPicked, L.specReview), fi(3, L.feature)], {}, { maxParallel: 3, maxQuestions: 1 });
  await two.relay.dequeue();
  assert.deepEqual(two.started(), []);
});

test('autoPick: a request a blocked card waits for goes before an urgent bug', async () => {
  const { relay, started } = await runWaits([fi(1, L.bug, L.urgent), fi(2, L.feature), fi(3, L.feature), blockedWaiting(5)], { 5: [waitsComment([3])] }, { maxParallel: 1 });
  await relay.dequeue();
  assert.deepEqual(started().map((p) => p.issue), [3]);
});

test('autoPick: an awaited request that may not be picked (never pick, idea to sort, stranger) stays where it is', async () => {
  const idea = { ...fi(3, L.feature), body: `${AGENT_MARKER}\nune idée` };
  const { relay, started } = await runWaits([fi(1, L.bug), fi(2, L.feature, L.noPick), idea, by(fi(4, L.feature), 'stranger', 'NONE'), blockedWaiting(5)], { 5: [waitsComment([2, 3, 4])] }, { maxParallel: 5 });
  await relay.dequeue();
  assert.deepEqual(started().map((p) => p.issue), [1]);
});

test('waits: a card blocked at the spec resumes by itself once the awaited request is merged, and counts again', async () => {
  const { state, gh, relay, started } = await runWaits([fi(9, L.feature, L.autoPicked, L.specReview, L.blocked), { number: 12, labels: [L.feature], open: false, state_reason: 'completed' }, fi(13, L.feature)],
    { 9: [waitsComment([12])] }, { maxParallel: 1 });
  state.prs.push(mergedPr12);
  // GitHub's list lags: it still shows the resumed card blocked.
  const list = gh.listIssues;
  gh.listIssues = async (q) => (await list(q)).map((i) => (i.number === 9 ? { ...i, labels: [L.feature, L.autoPicked, L.specReview, L.blocked].map((name) => ({ name })) } : i));
  await relay.dequeue();
  assert.deepEqual(started().map((p) => [p.issue, p.stage]), [[9, 'resume']]);
  assert.ok(!state.issues[0].labels.includes(L.blocked));
});

test('autoPick: a blocked card the owner just answered counts at once, even when GitHub still lists it blocked', async () => {
  for (const step of [[L.autoPicked, L.specReview], [L.building]]) {
    const labels = [L.feature, ...step, L.blocked];
    const { gh, relay, started } = await runWaits([fi(9, ...labels), fi(13, L.feature)], {}, { maxParallel: 1 });
    const list = gh.listIssues;
    gh.listIssues = async (q) => (await list(q)).map((i) => (i.number === 9 ? { ...i, labels: labels.map((name) => ({ name })) } : i));
    await relay.handle({ kind: 'issue', event: 'issue_comment', action: 'created', number: 9, labels, text: 'voici ma réponse', fromOwner: true });
    assert.deepEqual(started().map((p) => [p.issue, p.stage]), [[9, 'resume']], step.join());
  }
});

test('waits: a card waiting for two requests stays blocked until the second is merged', async () => {
  const state = { issues: [blockedWaiting(5), { number: 12, labels: [], open: false, state_reason: 'completed' }, { number: 15, labels: [L.feature, L.building] }], prs: [mergedPr12], comments: { 5: [waitsComment([12, 15])] } };
  const gh = fakeGh(state);
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.dequeue();
  assert.equal(sent.length, 0);
  assert.ok(state.issues[0].labels.includes(L.blocked));
  assert.ok(!gh.calls.some((c) => c[0] === 'comment' && c[1] === 5));
});

test('waits: factory full, the card goes to the queue and resumes once a place is free', async () => {
  const busy = [{ number: 7, labels: [L.feature, L.building] }, { number: 8, labels: [L.feature, L.building] }];
  const state = { issues: [blockedWaiting(5), ...busy, { number: 12, labels: [], open: false, state_reason: 'completed' }], prs: [mergedPr12], comments: { 5: [waitsComment([12])] } };
  const gh = fakeGh(state);
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.dequeue();
  assert.equal(sent.length, 0);
  const labels = state.issues[0].labels;
  assert.ok(labels.includes(L.queued) && labels.includes(L.resumeQueued) && !labels.includes(L.blocked) && !labels.includes(L.building));
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 5 && c[2].includes('#12 est fusionnée') && c[2].includes(WAITS_DONE_MARKER)));
});

test('waits: an abandoned awaited request leaves the card blocked and tells the owner', async () => {
  const state = { issues: [blockedWaiting(5), { number: 12, labels: [], open: false, state_reason: 'not_planned' }], prs: [], comments: { 5: [waitsComment([12])] } };
  const gh = fakeGh(state);
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.dequeue();
  assert.equal(sent.length, 0);
  assert.ok(state.issues[0].labels.includes(L.blocked));
  const msg = gh.calls.find((c) => c[0] === 'comment' && c[1] === 5);
  assert.ok(msg[2].includes('#12 a été abandonnée : que voulez-vous faire ?') && msg[2].includes(WAITS_DONE_MARKER));
});

test('waits: an owner message after the block forgets the link', async () => {
  const comments = [waitsComment([12]), { body: 'vas-y sans attendre', user: { login: 'phoibe' } }];
  const state = { issues: [blockedWaiting(5), { number: 12, labels: [], open: false, state_reason: 'completed' }], prs: [mergedPr12], comments: { 5: comments } };
  const gh = fakeGh(state);
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.dequeue();
  assert.equal(sent.length, 0);
});

test('waits: a card the agent is still working on is left alone', async () => {
  const state = { issues: [blockedWaiting(5, null, [L.running]), { number: 12, labels: [], open: false, state_reason: 'completed' }], prs: [mergedPr12], comments: { 5: [waitsComment([12])] } };
  const gh = fakeGh(state);
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.dequeue();
  assert.equal(sent.length, 0);
});

test('waits: a merged PR number counts as the merged request', async () => {
  const state = { issues: [blockedWaiting(5)], prs: [{ number: 20, state: 'closed', merged_at: '2026-11-08T10:00:00Z', labels: [], body: 'Closes #12' }], comments: { 5: [waitsComment([20])] } };
  const gh = fakeGh(state);
  gh.getIssue = async (n) => (n === 20 ? { number: 20, state: 'closed', pull_request: { merged_at: '2026-11-08T10:00:00Z' }, labels: [] } : { number: n, state: 'open', labels: state.issues.find((i) => i.number === n).labels.map((name) => ({ name })) });
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.dequeue();
  assert.equal(sent.length, 1);
});

test('waits: a request already merged when the agent blocks resumes the card as soon as its run ends', async () => {
  const state = { issues: [blockedWaiting(5), { number: 12, labels: [], open: false, state_reason: 'completed' }], prs: [mergedPr12], comments: { 5: [waitsComment([12])] } };
  const gh = fakeGh(state);
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.handle({ kind: 'issue', event: 'issues', action: 'unlabeled', removedLabel: L.running, number: 5, labels: state.issues[0].labels, fromOwner: true });
  assert.equal(sent.length, 1);
  assert.equal(payloadOf(sent[0].init.body).stage, 'resume');
  assert.ok(!state.issues[0].labels.includes(L.blocked));
});

test('waits: the owner is not told of a card that only waits for another merge', async () => {
  const state = { issues: [{ ...blockedWaiting(5), html_url: 'u', title: 't' }, { number: 15, labels: [L.feature, L.building] }], prs: [], comments: { 5: [waitsComment([15])] } };
  const gh = fakeGh(state);
  gh.updateComment = async () => {};
  const sent = [];
  const relay = createRelay({ gh, repo: 'o/r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.handle({ kind: 'tick', event: 'schedule', number: null, labels: [] });
  assert.ok(!gh.calls.some((c) => c[0] === 'comment' && c[2].includes(NOTIFIED_MARKER)));
});

test('waits: a GitHub error while reading the awaited request is not an abandon', async () => {
  const state = { issues: [blockedWaiting(5)], prs: [], comments: { 5: [waitsComment([12])] } };
  const gh = fakeGh(state);
  const get = gh.getIssue;
  gh.getIssue = async (n) => { if (n === 12) throw new Error('502 Bad Gateway'); return get(n); };
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet });
  await relay.dequeue();
  assert.ok(!gh.calls.some((c) => c[0] === 'comment' && c[1] === 5));
});

test('waits: a card queued after the merge resumes later with the merged requests and a neutral message', async () => {
  const busy = [{ number: 7, labels: [L.feature, L.building] }, { number: 8, labels: [L.feature, L.building] }];
  const state = { issues: [blockedWaiting(5), ...busy, { number: 12, labels: [], open: false, state_reason: 'completed' }], prs: [mergedPr12], comments: { 5: [waitsComment([12])] } };
  const gh = fakeGh(state);
  gh.comment = async (n, body) => { gh.calls.push(['comment', n, body]); (state.comments[n] ||= []).push({ body, user: { login: 'github-actions[bot]' } }); };
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.dequeue();
  state.issues[1].open = false; // a place frees up
  await relay.dequeue();
  assert.equal(sent.length, 1);
  assert.deepEqual(payloadOf(sent[0].init.body).merged, [12]);
  const last = gh.calls.filter((c) => c[0] === 'comment' && c[1] === 5).pop()[2];
  assert.ok(last.includes("Une place s'est libérée : je reprends.") && !last.includes('votre réponse'));
});

test('waits: one free place, two waiting cards whose requests are merged: only one resumes', async () => {
  const state = { issues: [blockedWaiting(5), blockedWaiting(6), { number: 7, labels: [L.feature, L.building] }, { number: 12, labels: [], open: false, state_reason: 'completed' }], prs: [mergedPr12], comments: { 5: [waitsComment([12])], 6: [waitsComment([12])] } };
  const gh = fakeGh(state);
  const list = gh.listIssues;
  let stale = null; // GitHub's list lags: the first answer for building cards is served again
  gh.listIssues = async (q) => { if (q.labels !== L.building) return list(q); stale ||= await list(q); return stale; };
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.dequeue();
  assert.equal(sent.length, 1);
  assert.ok(state.issues[1].labels.includes(L.queued));
});

test('waits: the comments of an unchanged blocked card are read once per relay run', async () => {
  const state = { issues: [{ ...blockedWaiting(5), updated_at: '2026-11-08T10:00:00Z' }, { number: 15, labels: [L.feature, L.building] }], prs: [], comments: { 5: [waitsComment([15])] } };
  const gh = fakeGh(state);
  let reads = 0;
  const lc = gh.listComments;
  gh.listComments = async (n) => { if (n === 5) reads += 1; return lc(n); };
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet });
  await relay.dequeue();
  await relay.dequeue();
  assert.equal(reads, 1);
});

test('waits: a request the owner closed by hand (no merged PR) is an abandon, not a merge', async () => {
  const state = { issues: [blockedWaiting(5), { number: 12, labels: [], open: false, state_reason: 'completed' }], prs: [], comments: { 5: [waitsComment([12])] } };
  const gh = fakeGh(state);
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.dequeue();
  assert.equal(sent.length, 0);
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 5 && c[2].includes('#12 a été abandonnée')));
});

test('waits: the abandon message is posted once even when the queue is checked twice in a run', async () => {
  const state = { issues: [{ ...blockedWaiting(5), updated_at: '2026-11-08T10:00:00Z' }, { number: 12, labels: [], open: false, state_reason: 'not_planned' }], prs: [], comments: { 5: [waitsComment([12])] } };
  const gh = fakeGh(state);
  gh.comment = async (n, body) => { gh.calls.push(['comment', n, body]); (state.comments[n] ||= []).push({ body, user: { login: 'github-actions[bot]' } }); };
  gh.listComments = async (n) => [...(state.comments[n] || [])];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet });
  await relay.dequeue();
  await relay.dequeue();
  assert.equal(gh.calls.filter((c) => c[0] === 'comment' && c[1] === 5 && c[2].includes('abandonnée')).length, 1);
});

test('waits: the place freed by the merge itself is counted, the card resumes at once', async () => {
  // #12 just merged: GitHub's list still shows it building for a few seconds.
  const state = { issues: [blockedWaiting(5), { number: 7, labels: [L.feature, L.building] }, { number: 12, labels: [L.feature, L.building], open: false, state_reason: 'completed' }], prs: [mergedPr12], comments: { 5: [waitsComment([12])] } };
  const gh = fakeGh(state);
  const list = gh.listIssues;
  gh.listIssues = async (q) => (q.labels === L.building ? [...(await list(q)), { number: 12, labels: [{ name: L.building }] }] : list(q));
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.dequeue({ freed: 12 });
  assert.equal(sent.length, 1);
  assert.ok(!gh.calls.some((c) => c[0] === 'comment' && c[1] === 5 && c[2].includes('factory est pleine')));
});

test('waits: a failed launch tells the owner once and leaves a normal block', async () => {
  const state = { issues: [blockedWaiting(5), { number: 12, labels: [], open: false, state_reason: 'completed' }], prs: [mergedPr12], comments: { 5: [waitsComment([12])] } };
  const gh = fakeGh(state);
  const failing = async () => ({ ok: false, status: 401, text: async () => 'bad token' });
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: failing, log: quiet });
  await relay.dequeue();
  assert.ok(state.issues[0].labels.includes(L.blocked));
  const msg = gh.calls.find((c) => c[0] === 'comment' && c[1] === 5 && c[2].includes(WAITS_DONE_MARKER));
  assert.ok(msg && msg[2].includes('réessaie'));
});

test('green checks that end while the branch is being updated do not merge or block the card', async () => {
  // atlasnord #382, 2026-11-08: the checks of « ok » finished 20 s after a conflict had sent the agent to update
  // the branch. The report merged on the old code, GitHub refused (conflict) and the card was blocked for nothing.
  // (A bug here, so that green checks alone would merge.)
  const gh = fakeGh({
    issues: [{ number: 368, labels: [L.bug, L.building] }, { number: 382, labels: [L.fixing, L.running], pull_request: {} }],
    prs: [{ number: 382, state: 'open', mergeable_state: 'dirty', body: 'Closes #368', head: { sha: 'old' }, labels: [L.fixing, L.running] }],
    comments: { 382: [{ user: { login: 'phoibe' }, body: `${VISUAL_OK_MARKER}\nCaptures validées` }] },
  });
  const sent = [];
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet }).report({ result: 'success', pr: 382, sha: 'old' });
  assert.ok(!gh.calls.some((c) => c[0] === 'merge'));
  assert.ok(!gh.calls.some((c) => c[0] === 'add' && c[2] === L.blocked));
  assert.ok(!gh.calls.some((c) => c[0] === 'remove' && c[1] === 382 && c[2] === L.fixing));
  assert.equal(sent.length, 0);
});

test('a PR whose earlier conflicts were all fixed is updated again at its next conflict', async () => {
  // Two other features merged one after the other: two successful updates must not use up the tries of the third.
  const earlier = [
    { user: { login: 'phoibe' }, body: `${UPDATE_BRANCH_MARKER}\nLes contrôles ne pouvaient pas démarrer` },
    { user: { login: 'phoibe' }, body: `${UPDATE_BRANCH_MARKER}\n<!-- factory-update-sha:aaa -->\nLes contrôles ne pouvaient pas démarrer` },
  ];
  const gh = fakeGh({
    issues: [{ number: 52, labels: [L.feature, L.building] }, { number: 61, labels: [L.checks], pull_request: {} }],
    prs: [{ number: 61, state: 'open', mergeable_state: 'dirty', body: 'Closes #52', head: { sha: 'bbb' }, labels: [L.checks] }],
    comments: { 61: earlier },
  });
  const sent = [];
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet }).handle({ kind: 'tick', event: 'schedule', labels: [], fromOwner: false });
  assert.equal(payloadOf(sent[0].init.body).stage, 'update-branch');
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 61 && c[2].includes('<!-- factory-update-sha:bbb -->')));
});

test('an agent that could not update the branch twice on the same code gives the card back to the owner', async () => {
  const tries = [1, 2].map(() => ({ user: { login: 'phoibe' }, body: `${UPDATE_BRANCH_MARKER}\n<!-- factory-update-sha:bbb -->\nconflit` }));
  const gh = fakeGh({
    issues: [{ number: 52, labels: [L.feature, L.building] }, { number: 61, labels: [L.checks], pull_request: {} }],
    prs: [{ number: 61, state: 'open', mergeable_state: 'dirty', body: 'Closes #52', head: { sha: 'bbb' }, labels: [L.checks] }],
    comments: { 61: tries },
  });
  const sent = [];
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet }).handle({ kind: 'tick', event: 'schedule', labels: [], fromOwner: false });
  assert.equal(sent.length, 0);
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 52 && c[2] === L.blocked));
});

test('waits: a request merged long ago (its PR beyond the latest closed ones) is still a merge', async () => {
  const state = { issues: [blockedWaiting(5), { number: 12, labels: [], open: false, state_reason: 'completed', closed_at: '2026-11-01T10:00:00Z' }], prs: [], comments: { 5: [waitsComment([12])] } };
  const gh = fakeGh(state);
  const recent = Array.from({ length: 100 }, (_, i) => ({ number: 100 + i, merged_at: null, updated_at: '2026-11-08T10:00:00Z', body: '' }));
  gh.listClosedPullsPage = async (page) => (page === 1 ? recent : page === 2 ? [{ ...mergedPr12, updated_at: '2026-11-01T10:00:00Z' }] : []);
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.dequeue();
  assert.equal(sent.length, 1);
  assert.ok(!gh.calls.some((c) => c[0] === 'comment' && c[2].includes('abandonnée')));
});

test('waits: a deleted awaited request (410) is an abandon', async () => {
  const state = { issues: [blockedWaiting(5)], prs: [], comments: { 5: [waitsComment([12])] } };
  const gh = fakeGh(state);
  const get = gh.getIssue;
  gh.getIssue = async (n) => { if (n === 12) throw new Error('GET /repos/r/issues/12 -> 410 Gone'); return get(n); };
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet });
  await relay.dequeue();
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 5 && c[2].includes('#12 a été abandonnée')));
});

test('waits: the wake message uses up the link even if removing the label fails', async () => {
  const state = { issues: [blockedWaiting(5), { number: 12, labels: [], open: false, state_reason: 'completed' }], prs: [mergedPr12], comments: { 5: [waitsComment([12])] } };
  const gh = fakeGh(state);
  const remove = gh.removeLabel;
  gh.removeLabel = async (n, l) => { if (n === 5 && l === L.blocked) throw new Error('500'); return remove(n, l); };
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet });
  await relay.dequeue();
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 5 && c[2].includes(WAITS_DONE_MARKER)));
});

// ---- Production read in the stack sheet: a merge that deploys nothing stops the factory at the merge ----
const b64 = (text) => ({ content: Buffer.from(text).toString('base64') });
const sheetWith = (first) => `# Stack technique\n\n## Services nécessaires\n- x\n\n## Mise en production\n- ${first}\n`;
const MANUAL = sheetWith('**Manuelle** — `git push prod main vX.Y.Z` depuis votre poste, après la publication d\'une version');

// Issue #790: « Externe » is gone; a sheet saying « Manuelle », or the former « Externe », now waits for the owner's approval.
const waitsForApproval = (gh) => {
  assert.ok(gh.calls.some((c) => c[0] === 'merge' && c[1] === 10));
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 10 && c[2] === L.awaitingProd));
  assert.deepEqual(prodChecksOf(gh), []);
};

test('no mode chosen and a sheet saying « Manuelle »: the change waits for « Mise en production »', async () => {
  const { gh, relay } = prodGh({ mode: 'unset', branches: { main: 'm1', production: 'm0' } });
  gh.getContent = async (path) => (path === 'STACK.md' ? b64(MANUAL) : null);
  await deliver10(relay);
  waitsForApproval(gh);
});

test('the former « Externe » setting reads as « Sur mon accord »', async () => {
  const { gh, relay } = prodGh({ mode: 'external', branches: { main: 'm1', production: 'm0' } });
  gh.getContent = async (path) => (path === 'STACK.md' ? b64(sheetWith('**Automatique** — Vercel')) : null);
  await deliver10(relay);
  waitsForApproval(gh);
});

test('a mode chosen in the settings wins over a sheet saying « Manuelle »', async () => {
  const auto = prodGh({ mode: 'auto' });
  auto.gh.getContent = async (path) => (path === 'STACK.md' ? b64(MANUAL) : null);
  await deliver10(auto.relay);
  assert.ok(auto.gh.calls.some((c) => c[0] === 'comment' && c[1] === 10 && /se met à jour automatiquement/.test(c[2])));
  const approval = prodGh({ mode: 'approval', branches: { main: 'm1', production: 'm0' } });
  approval.gh.getContent = async (path) => (path === 'STACK.md' ? b64(MANUAL) : null);
  await deliver10(approval.relay);
  assert.ok(approval.gh.calls.some((c) => c[0] === 'add' && c[1] === 10 && c[2] === L.awaitingProd));
});

test('a sheet saying « Automatique », or none at all, keeps the usual message and live check', async () => {
  for (const content of [b64(sheetWith('**Automatique** — Vercel publie chaque merge')), null]) {
    const { gh, relay } = prodGh({ mode: 'unset' });
    gh.getContent = async (path) => (path === 'STACK.md' ? content : null);
    await deliver10(relay);
    const said = gh.calls.filter((c) => c[0] === 'comment' && c[1] === 10).map((c) => c[2]).join('\n');
    assert.match(said, /se met à jour automatiquement/);
    assert.equal(prodChecksOf(gh).length, 1);
  }
});

test('a sheet that cannot be read keeps the usual way', async () => {
  const { gh, relay } = prodGh({ mode: 'auto' });
  gh.getContent = async () => { throw new Error('502 Bad Gateway'); };
  await deliver10(relay);
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 10 && /se met à jour automatiquement/.test(c[2])));
});

// An older sheet without the section gets one card that completes it, once the synced instructions know the section.
const STAGE_NEW = b64('# Étape\n\n## Mise en production\n');
function deliveryWorld({ sheet = '# Stack technique\n\n## Données\n- x\n', stage = STAGE_NEW, issues = [], closed = [] } = {}) {
  const { gh, state } = stackWorld({ issues, closed });
  gh.getContent = async (path) => ({ 'STACK.md': sheet === null ? null : b64(sheet), '.factory/stages/stack.md': stage, 'PRODUCT.md': b64(''), '.factory/AGENT.md': b64('') })[path] ?? null;
  return { gh, state };
}

test('a sheet without « Mise en production » gets its « Compléter la fiche » card once, started at once', async () => {
  const { gh } = deliveryWorld({ closed: [{ number: 3, open: false, labels: [L.stack], body: 'the first sheet' }] });
  const sent = [];
  await guardTick(gh, sent);
  const created = gh.calls.find((c) => c[0] === 'create');
  assert.ok(created, 'card created');
  assert.equal(created[1], 'Compléter la fiche stack : la mise en production');
  assert.ok(created[2].includes(DELIVERY_MARKER));
  assert.ok(created[3].includes(L.stack) && created[3].includes(L.kept));
  assert.equal(payloadOf(sent.at(-1).init.body).stage, 'stack');
});

test('no « Compléter la fiche » card when the sheet says it, the card was opened before, or the instructions lag', async () => {
  const cases = {
    'sheet says manual': deliveryWorld({ sheet: MANUAL }),
    'sheet says automatic': deliveryWorld({ sheet: sheetWith('**Automatique** — Vercel') }),
    'card opened before': deliveryWorld({ closed: [{ number: 3, open: false, labels: [L.stack], body: `x\n${DELIVERY_MARKER}` }] }),
    'instructions not synced yet': deliveryWorld({ stage: b64('# Étape sans la partie\n') }),
    'framing under way': deliveryWorld({ issues: [{ number: 2, labels: [L.project, L.grilling] }] }),
  };
  for (const [name, { gh }] of Object.entries(cases)) {
    await guardTick(gh, []);
    assert.ok(!gh.calls.some((c) => c[0] === 'create'), name);
  }
});

test('a project whose factory is not installed gets no agent: the sync is started and the card says so', async () => {
  const gh = fakeGh({ issues: [{ number: 5, labels: [L.feature, L.grilling] }], prs: [] });
  gh.getContent = async () => null;
  const sent = [];
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet, sleep: async () => {} })
    .handle({ kind: 'issue', event: 'issue_comment', action: 'created', number: 5, labels: [L.feature, L.grilling], text: '1 oui', fromOwner: true, fromAgent: false }).catch(() => {});
  assert.equal(sent.length, 0, 'no agent fired');
  assert.ok(gh.calls.some((c) => c[0] === 'dispatch' && c[1] === 'factory-sync.yml'));
  const msg = gh.calls.find((c) => c[0] === 'comment')?.[2] || '';
  assert.match(msg, /pas encore installée/);
  assert.equal(gh.calls.filter((c) => c[1] === 5 && c[2] === L.running).at(-1)?.[0], 'remove', 'lock released');
});

test('a GitHub hiccup while checking the install does not stop the agent', async () => {
  const gh = fakeGh({ issues: [{ number: 5, labels: [L.feature, L.grilling] }], prs: [] });
  gh.getContent = async () => { throw new Error('502 Bad Gateway'); };
  const sent = [];
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet, sleep: async () => {} })
    .handle({ kind: 'issue', event: 'issue_comment', action: 'created', number: 5, labels: [L.feature, L.grilling], text: '1 oui', fromOwner: true, fromAgent: false }).catch(() => {});
  assert.equal(sent.length, 1);
});

test('writeOutputs: the multiline delimiter is random, so a value containing __EOF__ cannot inject an output', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'out-')), 'gh-output');
  writeFileSync(file, '');
  const old = process.env.GITHUB_OUTPUT;
  process.env.GITHUB_OUTPUT = file;
  try { writeOutputs({ payload: 'a\n__EOF__\nagent=true', pr: '7' }); } finally { if (old === undefined) delete process.env.GITHUB_OUTPUT; else process.env.GITHUB_OUTPUT = old; }
  const text = readFileSync(file, 'utf8');
  const [, d1] = /^payload<<(\S+)$/m.exec(text);
  const [, d2] = /^pr<<(\S+)$/m.exec(text);
  assert.notEqual(d1, '__EOF__');
  assert.notEqual(d1, d2);
  assert.ok(text.includes(`a\n__EOF__\nagent=true\n${d1}\n`));
});

// The version tag (issue #372): a site whose host tells GitHub nothing says itself which commit it runs; the tick
// points refs/factory/live at it (the panel reads that ref), and opens once a card that adds the tag when it is missing.
const TAG_SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
function tagWorld({ html = '', deployments = [], live = null, state = null, files = ['PRODUCT.md'], production = 'external', homepage = 'https://p.example', issues = [] } = {}) {
  const world = { issues: [...issues], prs: [] };
  const gh = fakeGh(world);
  gh.getRepo = async () => ({ default_branch: 'main', homepage });
  gh.getContent = async (path) => (files.includes(path) ? { content: '' } : null);
  gh.liveDeployments = async () => deployments;
  gh.resolveCommit = async (ref) => (TAG_SHA.startsWith(ref) ? { sha: TAG_SHA } : null);
  gh.getLiveRef = async () => live;
  gh.setLiveRef = async (sha) => { gh.calls.push(['liveRef', sha]); };
  gh.getState = async (name) => (name === 'version-tag' ? state : null);
  gh.setState = async (name, value) => { gh.calls.push(['state', name, value]); };
  gh.createIssue = async (title, body, labels) => { world.issues.push({ number: 60, title, body, labels: [...labels] }); gh.calls.push(['create', title, body, labels]); return { number: 60 }; };
  const fetchImpl = async (url, init) => (/^https?:\/\/p\.example/.test(String(url)) ? { ok: true, text: async () => html } : fetchOk([])(url, init));
  const tick = () => createRelay({ gh, repo: 'r', config: { ...config, production }, env, fetchImpl, log: quiet }).handle({ kind: 'tick', event: 'schedule', labels: [], fromOwner: false });
  return { gh, tick };
}

test('the tag on the live site moves refs/factory/live to that commit', async () => {
  const { gh, tick } = tagWorld({ html: '<meta name="factory-version" content="a1b2c3d">' });
  await tick();
  assert.ok(gh.calls.some((c) => c[0] === 'liveRef' && c[1] === TAG_SHA));
  assert.ok(!gh.calls.some((c) => c[0] === 'create'));
});

test('an unchanged tag writes nothing', async () => {
  const { gh, tick } = tagWorld({ html: `<meta name="factory-version" content="${TAG_SHA}">`, live: TAG_SHA });
  await tick();
  assert.ok(!gh.calls.some((c) => c[0] === 'liveRef'));
});

test('a tag naming a commit the repository does not know removes the ref', async () => {
  const { gh, tick } = tagWorld({ html: '<meta name="factory-version" content="fffffff">', live: TAG_SHA, state: { card: 3 } });
  await tick();
  assert.ok(gh.calls.some((c) => c[0] === 'liveRef' && c[1] === null));
});

test('a silent host (no live deployment) is read too; a host that reports is not', async () => {
  const silent = tagWorld({ production: 'auto', deployments: [{ id: 1, environment: 'Preview' }], html: `<meta name="factory-version" content="${TAG_SHA}">` });
  await silent.tick();
  assert.ok(silent.gh.calls.some((c) => c[0] === 'liveRef' && c[1] === TAG_SHA));
  const reported = tagWorld({ production: 'auto', deployments: [{ id: 2, environment: 'Production' }], html: `<meta name="factory-version" content="${TAG_SHA}">` });
  await reported.tick();
  assert.ok(!reported.gh.calls.some((c) => c[0] === 'liveRef' || c[0] === 'create'));
});

test('a project without a site is left alone', async () => {
  const { gh, tick } = tagWorld({ homepage: '' });
  await tick();
  assert.ok(!gh.calls.some((c) => c[0] === 'liveRef' || c[0] === 'create'));
});

test('no tag: one card « Ajouter l\'étiquette de version », remembered so it is never opened twice', async () => {
  const { gh, tick } = tagWorld({ html: '<html></html>' });
  await tick();
  const created = gh.calls.find((c) => c[0] === 'create');
  assert.ok(created, 'card created');
  assert.ok(created[3].includes(L.feature) && created[3].includes(L.kept));
  assert.match(created[2], /factory-version/);
  assert.ok(created[2].startsWith(AGENT_MARKER));
  assert.ok(gh.calls.some((c) => c[0] === 'state' && c[1] === 'version-tag' && c[2]?.card === 60));
  const again = tagWorld({ html: '<html></html>', state: { card: 60 } });
  await again.tick();
  assert.ok(!again.gh.calls.some((c) => c[0] === 'create'));
});

test('no tag card before the project is framed, nor while its framing is under way', async () => {
  for (const world of [tagWorld({ files: [] }), tagWorld({ issues: [{ number: 2, labels: [L.project, L.grilling] }] })]) {
    await world.tick();
    assert.ok(!world.gh.calls.some((c) => c[0] === 'create'));
  }
});

test('the tag card is remembered before it is opened: a failure after opening it never opens a second one', async () => {
  const { gh, tick } = tagWorld({ html: '<html></html>' });
  await tick();
  const order = gh.calls.filter((c) => (c[0] === 'state' && c[1] === 'version-tag') || c[0] === 'create').map((c) => c[0]);
  assert.equal(order[0], 'state');
  assert.ok(order.includes('create'));
});

test('a site address the panel accepts (http, spaces around it) is read by the tick too', async () => {
  const { gh, tick } = tagWorld({ homepage: ' http://p.example ', html: `<meta name="factory-version" content="${TAG_SHA}">` });
  await tick();
  assert.ok(gh.calls.some((c) => c[0] === 'liveRef' && c[1] === TAG_SHA));
});

test('a tag card GitHub failed to open is tried again at the next tick, unless it was opened after all', async () => {
  const world = tagWorld({ html: '<html></html>' });
  const states = {};
  world.gh.getState = async (name) => states[name] ?? null;
  world.gh.setState = async (name, value) => { states[name] = value; };
  world.gh.createIssue = async () => { throw new Error('POST /issues -> 502'); };
  await world.tick();
  assert.equal(states['version-tag'] ?? null, null, 'nothing remembered: the next tick tries again');
  const lost = tagWorld({ html: '<html></html>' });
  const kept = {};
  lost.gh.getState = async (name) => kept[name] ?? null;
  lost.gh.setState = async (name, value) => { kept[name] = value; };
  lost.gh.listIssues = async (q) => (q.labels !== L.feature ? [] : [{ number: 61, body: `${AGENT_MARKER}\n<!-- factory-version-tag -->`, labels: [{ name: L.feature }] }]);
  lost.gh.createIssue = async () => { throw new Error('POST /issues -> 502'); };
  await lost.tick();
  assert.deepEqual(kept['version-tag'], { card: 61 });
});

// ---- Issue #370: the « Mise en production » card follows the release until the live site is checked ----
import { releaseNote } from '../scripts/lib/labels.mjs';
const noteOf = (text) => JSON.parse(/<!-- factory-release (\{.*?\}) -->/.exec(text || '')?.[1] || 'null');
const said50 = (gh) => gh.calls.filter((c) => c[0] === 'comment' && c[1] === 50).map((c) => c[2]);
const pending11 = () => [{ number: 11, title: 'Ajout du mode sombre', state: 'closed', labels: [L.awaitingProd], merged_at: '2026-11-08T10:00:00Z' }];

test('releaseNote hides the release state in an HTML comment', () => {
  assert.equal(releaseNote({ state: 'live' }), '<!-- factory-release {"state":"live"} -->');
  assert.deepEqual(noteOf(`x\n${releaseNote({ state: 'failed', reason: 'a -- b' })}`), { state: 'failed', reason: 'a -- b' });
});

test('« Mise en production »: the request stays open while the site goes live, with the released changes in its note', async () => {
  const { gh, relay } = prodGh({ awaiting: pending11(), branches: { main: 'a2', production: 'm0' }, issues: [{ number: 50, labels: [L.production] }] });
  await askRelease(relay);
  const msg = said50(gh).at(-1);
  assert.doesNotMatch(msg, /En production ✅/);
  assert.deepEqual(noteOf(msg), { state: 'deploying', prs: [{ number: 11, title: 'Ajout du mode sombre' }], version: '1.0.0' });
  assert.ok(!gh.calls.some((c) => c[0] === 'close' && c[1] === 50), 'still open');
});

test('the live site checked after a release: « En production ✅ », the list and the site, then the request is closed', async () => {
  const { gh, relay } = prodGh({ branches: { main: 'a2', production: 'a2' }, issues: [{ number: 50, labels: [L.production] }] });
  gh.getPr = async (n) => ({ number: n, title: n === 11 ? 'Ajout du mode sombre' : 'Correction du menu', body: 'Closes #1' });
  await relay().prodReport({ pr: 12, sha: 'a2', url: 'https://site.example', result: 'passed', detail: 'ok', release: { from: 'm0', prs: [11, 12], issue: 50, version: '1.2.0' } });
  const msg = said50(gh).at(-1);
  assert.match(msg, /En production ✅/);
  assert.match(msg, /Correction du menu/);
  assert.deepEqual(noteOf(msg), { state: 'live', prs: [{ number: 11, title: 'Ajout du mode sombre' }, { number: 12, title: 'Correction du menu' }], version: '1.2.0', site: 'https://site.example' });
  assert.ok(gh.calls.some((c) => c[0] === 'close' && c[1] === 50));
});

test('a release whose live site cannot be checked (no deployment, no address) still ends, as live but unchecked', async () => {
  const { gh, relay } = prodGh({ awaiting: pending11(), branches: { main: 'a2', production: 'm0' }, issues: [{ number: 50, labels: [L.production] }] });
  gh.recentDeployments = async () => [];
  await askRelease(relay);
  const msg = said50(gh).at(-1);
  assert.doesNotMatch(msg, /En production ✅/, 'issue #440: the ✅ only once the site was checked');
  assert.equal(noteOf(msg).state, 'live');
  assert.equal(noteOf(msg).unchecked, true);
  assert.ok(gh.calls.some((c) => c[0] === 'close' && c[1] === 50));
});

test('nothing pending: the request ends with a « nothing » note', async () => {
  const { gh, relay } = prodGh({ branches: { main: 'a2' }, issues: [{ number: 50, labels: [L.production] }] });
  await askRelease(relay);
  assert.deepEqual(noteOf(said50(gh).at(-1)), { state: 'nothing' });
});

test('a release refused by GitHub is closed with a « failed » note saying why and what to do', async () => {
  const { gh, relay } = prodGh({ awaiting: pending11(), branches: { main: 'm1', production: 'm0' }, issues: [{ number: 50, labels: [L.production] }] });
  gh.updateRef = async () => { throw new Error('GitHub 502: Bad gateway'); };
  await assert.rejects(askRelease(relay));
  const note = noteOf(said50(gh).at(-1));
  assert.equal(note.state, 'failed');
  assert.match(note.reason, /GitHub/);
  assert.match(note.todo, /Recliquez sur « Mise en production » dans quelques minutes/);
  assert.ok(gh.calls.some((c) => c[0] === 'close' && c[1] === 50));
});

test('a refused version number ends the request with a « failed » note', async () => {
  const { gh, relay } = versionGh({ body: 'Version : 0.16.0' });
  await askRelease(relay);
  const note = noteOf(said50(gh).at(-1));
  assert.equal(note.state, 'failed');
  assert.match(note.todo, /autre numéro/);
});

test('a release undone because the live site broke ends with an « undone » note linking the urgent fix', async () => {
  const { gh, relay } = prodGh({ branches: { main: 'a2', production: 'a2' }, issues: [{ number: 50, labels: [L.production] }] });
  gh.resetRef = async (name, sha) => { gh.branches[name] = sha; };
  gh.createIssue = async () => ({ number: 60 });
  gh.getPr = async (n) => ({ number: n, title: 'Ajout du mode sombre', body: 'Closes #1' });
  await relay().prodReport({ pr: 11, sha: 'a2', result: 'failed', detail: 'la page répond 500', release: { from: 'm0', prs: [11], issue: 50 } });
  assert.deepEqual(noteOf(said50(gh).at(-1)), { state: 'undone', fix: 60, reason: 'la page répond 500' });
  assert.ok(gh.calls.some((c) => c[0] === 'close' && c[1] === 50));

  const moved = prodGh({ branches: { main: 'm3' }, issues: [{ number: 50, labels: [L.production] }] });
  moved.gh.createIssue = async () => ({ number: 61 });
  await moved.relay().prodReport({ pr: 11, sha: 'm2', result: 'failed', detail: 'la page répond 500', release: { from: 'm1', prs: [11], issue: 50 } });
  assert.deepEqual(noteOf(said50(moved.gh).at(-1)), { state: 'broken', fix: 61, reason: 'la page répond 500' });
});

test('the host refusing to publish a release, even after a retry, ends the request with an « unpublished » note', async () => {
  const { gh, relay } = prodGh({ branches: { main: 'a2' }, issues: [{ number: 50, labels: [L.production] }] });
  await relay().deployFailed({ pr: 12, sha: 'a2', detail: 'build failed', retried: true, release: { from: 'm0', prs: [12], issue: 50 } });
  assert.equal(noteOf(said50(gh).at(-1)).state, 'unpublished');
  assert.ok(gh.calls.some((c) => c[0] === 'close' && c[1] === 50));
});

// Issue #792: no label for this second step any more: the request's watch note says the version is online.
test('once the new version is online, the release request moves to « Vérification du site en ligne »', async () => {
  const { gh, relay } = prodGh({ issues: [{ number: 50, labels: [L.production], body: 'Mise en production' }] });
  const bodies = {};
  gh.updateIssue = async (n, { body }) => { bodies[n] = body; };
  await relay().releaseChecking({ pr: 12, sha: 'a2', release: { from: 'm0', prs: [12], issue: 50 } });
  assert.ok(!gh.calls.some((c) => c[0] === 'add'), 'no label');
  assert.equal(readWatch(bodies[50])?.online, true);
  const none = prodGh({});
  await none.relay().releaseChecking({ pr: 12, sha: 'a2' });
  assert.ok(!none.gh.calls.some((c) => c[0] === 'add'));
});

test('a release that reached production with no deployment observed is ended as live-but-unchecked', async () => {
  const { gh, relay } = prodGh({ branches: { main: 'a2' }, issues: [{ number: 50, labels: [L.production] }] });
  gh.getPr = async (n) => ({ number: n, title: 'Ajout du mode sombre', body: 'Closes #1' });
  await relay().prodReport({ pr: 11, sha: 'a2', result: 'skipped', detail: "l'hébergeur n'a pas signalé la nouvelle version", release: { from: 'm0', prs: [11], issue: 50 } });
  const note = noteOf(said50(gh).at(-1));
  assert.equal(note.state, 'live');
  assert.equal(note.unchecked, true);
  assert.ok(gh.calls.some((c) => c[0] === 'close' && c[1] === 50));
});

// ---- Issue #378: the factory posts the captures table itself, from the images on the assets branch ----
function shotsGh({ labels = [L.visualReview, L.checks], dirs = ['2026-11-13T13-48-46-520Z', '2026-11-13T14-18-33-759Z'], images = ['ecran--desktop.png', 'ecran--desktop--sombre.png'], meta = { unchanged: ['autre--mobile.png'] }, comments = [] } = {}) {
  const gh = fakeGh({ issues: [], prs: [{ number: 7, labels, state: 'open', head: { sha: 's1' } }], comments: { 7: comments } });
  gh.getContent = async (path, ref) => {
    gh.calls.push(['getContent', path, ref]);
    if (ref !== 'claude/factory-assets') return null;
    if (path === 'pr-7') return dirs.map((name) => ({ name, type: 'dir' }));
    if (path === `pr-7/${dirs.at(-1)}/compare`) return images.map((name) => ({ name, type: 'file' }));
    if (path === `pr-7/${dirs.at(-1)}/shots.json` && meta) return { content: Buffer.from(JSON.stringify(meta)).toString('base64') };
    return null;
  };
  return gh;
}
const labeledChecks = { kind: 'pr', event: 'pull_request', action: 'labeled', addedLabel: L.checks, number: 7, labels: [L.visualReview, L.checks], fromOwner: true };

test('captures to validate: the factory posts the table of the latest captures, dark rows as images too (#378)', async () => {
  const gh = shotsGh();
  await createRelay({ gh, repo: 'phoibe/factory', config: { ...config, stages: { ...config.stages, checks: true } }, env, log: quiet }).handle(labeledChecks);
  const posted = gh.calls.filter((c) => c[0] === 'comment' && c[1] === 7 && c[2].includes('<!-- shots: claude/factory-assets -->'));
  assert.equal(posted.length, 1);
  const body = posted[0][2];
  const url = (f) => `https://github.com/phoibe/factory/blob/claude/factory-assets/pr-7/2026-11-13T14-18-33-759Z/compare/${f}?raw=true`;
  assert.ok(body.includes(`| ecran · desktop | ![avant · après](${url('ecran--desktop.png')}) |`), body);
  assert.ok(body.includes(`| ecran · desktop · sombre | ![avant · après](${url('ecran--desktop--sombre.png')}) |`), body);
  assert.ok(body.indexOf('ecran · desktop |') < body.indexOf('ecran · desktop · sombre'), 'light rows first');
  assert.match(body, /non montrés : autre · mobile/);
  assert.ok(body.startsWith(AGENT_MARKER));
});

test('the screens the agent set aside are named with their reason under the captures the factory posts (#422)', async () => {
  const gh = shotsGh({ meta: { unchanged: [], setAside: [{ file: 'screener--mobile.png', reason: "seule l'heure diffère" }] } });
  await createRelay({ gh, repo: 'phoibe/factory', config: { ...config, stages: { ...config.stages, checks: true } }, env, log: quiet }).handle(labeledChecks);
  const body = gh.calls.find((c) => c[0] === 'comment' && c[1] === 7)[2];
  assert.match(body, /Écrans sans changement visible, non montrés : screener · mobile \(seule l'heure diffère\)/);
});

test('the other screens sharing the changed element are named under the captures the factory posts (#679)', async () => {
  const relayFor = (gh) => createRelay({ gh, repo: 'phoibe/factory', config: { ...config, stages: { ...config.stages, checks: true } }, env, log: quiet });
  const withAlso = shotsGh({ meta: { files: ['ecran--desktop.png'], unchanged: [], also: 'Réglages' } });
  await relayFor(withAlso).handle(labeledChecks);
  assert.match(withAlso.calls.find((c) => c[0] === 'comment' && c[1] === 7)[2], /_Même élément aussi présent sur : Réglages\._/);
  const without = shotsGh({ meta: { files: ['ecran--desktop.png'], unchanged: [] } });
  await relayFor(without).handle(labeledChecks);
  assert.doesNotMatch(without.calls.find((c) => c[0] === 'comment' && c[1] === 7)[2], /Même élément/);
});

test('the captures message explains the red frames when a published image has some (#578)', async () => {
  const gh = shotsGh({ meta: { unchanged: [], framed: ['ecran--desktop.png'] } });
  await createRelay({ gh, repo: 'phoibe/factory', config: { ...config, stages: { ...config.stages, checks: true } }, env, log: quiet }).handle(labeledChecks);
  const body = gh.calls.find((c) => c[0] === 'comment' && c[1] === 7)[2];
  assert.ok(body.includes("en clair puis en sombre :\n\nLes cadres rouges entourent ce qui a changé.\n\n<!-- shots: claude/factory-assets -->"), body);
});

test('no word about red frames when no published image has any (#578)', async () => {
  for (const meta of [{ unchanged: [] }, null, { unchanged: [], framed: ['autre--mobile.png'] }, { unchanged: [], framed: 'oui' }]) {
    const gh = shotsGh({ meta });
    await createRelay({ gh, repo: 'phoibe/factory', config: { ...config, stages: { ...config.stages, checks: true } }, env, log: quiet }).handle(labeledChecks);
    const body = gh.calls.find((c) => c[0] === 'comment' && c[1] === 7)[2];
    assert.doesNotMatch(body, /cadres rouges/, JSON.stringify(meta));
    assert.ok(body.includes('| ecran · desktop |'), body);
  }
});

test('the same captures are never posted twice, and nothing is posted outside the captures step (#378)', async () => {
  const relayFor = (gh) => createRelay({ gh, repo: 'phoibe/factory', config: { ...config, stages: { ...config.stages, checks: true } }, env, log: quiet });
  const first = shotsGh();
  await relayFor(first).handle(labeledChecks);
  const body = first.calls.find((c) => c[0] === 'comment' && c[1] === 7)[2];
  const again = shotsGh({ comments: [{ body, user: { login: 'github-actions[bot]' } }] });
  await relayFor(again).handle(labeledChecks);
  assert.ok(!again.calls.some((c) => c[0] === 'comment' && c[1] === 7 && c[2].includes('shots:')), 'already posted');
  const noLabel = shotsGh({ labels: [] });
  await relayFor(noLabel).handle({ ...labeledChecks, action: 'opened', labels: [] });
  assert.ok(!noLabel.calls.some((c) => c[0] === 'comment' && c[1] === 7 && c[2].includes('shots:')), 'not handed over yet');
  const empty = shotsGh({ dirs: [] });
  await relayFor(empty).handle(labeledChecks);
  assert.ok(!empty.calls.some((c) => c[0] === 'comment' && c[1] === 7 && c[2].includes('shots:')), 'no captures pushed');
});

// Issue #455: the card enters « Captures à valider » only once its captures are visible in the PR, never before.
const handedOver = { ...labeledChecks, labels: [L.checks] };
const relayOf = (gh) => createRelay({ gh, repo: 'phoibe/factory', config: { ...config, stages: { ...config.stages, checks: true } }, env, log: quiet });

test('the factory puts the card in « Captures à valider » itself, right after posting its captures (#455)', async () => {
  const gh = shotsGh({ labels: [L.checks] });
  await relayOf(gh).handle(handedOver);
  const post = gh.calls.findIndex((c) => c[0] === 'comment' && c[1] === 7 && c[2].includes('factory-shots-posted'));
  const label = gh.calls.findIndex((c) => c[0] === 'add' && c[1] === 7 && c.includes(L.visualReview));
  assert.ok(post >= 0, 'captures posted');
  assert.ok(label > post, 'labelled after the table is there');
});

test('no captures pushed: the card stays in « Contrôles », never in « Captures à valider » (#455)', async () => {
  const gh = shotsGh({ labels: [L.checks], dirs: [] });
  await relayOf(gh).handle(handedOver);
  assert.ok(!gh.calls.some((c) => c[0] === 'add' && c.includes(L.visualReview)));
});

test('an agent that still sets « Captures à valider » before any capture is shown is put back in « Contrôles » at once (#455)', async () => {
  const gh = shotsGh({ dirs: [] });
  await relayOf(gh).handle({ ...labeledChecks, addedLabel: L.visualReview });
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 7 && c[2] === L.visualReview));
});

test('captures already shown and validated are not asked again when the checks are handed over once more (#455)', async () => {
  const first = shotsGh({ labels: [L.checks] });
  await relayOf(first).handle(handedOver);
  const body = first.calls.find((c) => c[0] === 'comment' && c[1] === 7)[2];
  const ok = { body: `${VISUAL_OK_MARKER}\n${AGENT_MARKER}\nCaptures validées ✅`, user: { login: 'github-actions[bot]' } };
  const again = shotsGh({ labels: [L.checks], comments: [{ body, user: { login: 'github-actions[bot]' } }, ok] });
  await relayOf(again).handle(handedOver);
  assert.ok(!again.calls.some((c) => c[0] === 'add' && c.includes(L.visualReview)));
  assert.ok(!again.calls.some((c) => c[0] === 'remove' && c[2] === L.visualReview));
});

test('captures shown but never validated keep the card in « Captures à valider », even posted by an earlier event (#455)', async () => {
  const first = shotsGh({ labels: [L.checks] });
  await relayOf(first).handle(handedOver);
  const body = first.calls.find((c) => c[0] === 'comment' && c[1] === 7)[2];
  // The table went out on an earlier event, then the label was lost (the agent took it off for a retouch, a failed call…).
  const later = shotsGh({ labels: [L.checks], comments: [{ body, user: { login: 'github-actions[bot]' } }] });
  await relayOf(later).handle(handedOver);
  assert.ok(later.calls.some((c) => c[0] === 'add' && c[1] === 7 && c.includes(L.visualReview)));
});

test('no screen changed since the captures shown: the card is not asked to validate them again (#455)', async () => {
  const first = shotsGh({ labels: [L.checks] });
  await relayOf(first).handle(handedOver);
  const table = { body: first.calls.find((c) => c[0] === 'comment' && c[1] === 7)[2], user: { login: 'github-actions[bot]' } };
  const unchanged = { body: `${AGENT_MARKER}\n<!-- shots: claude/factory-assets -->\n<!-- factory-shots-unchanged -->\nJ'ai comparé tous les écrans : aucun n'a changé d'apparence.`, user: { login: 'phoibe' } };
  const ok = { body: `${VISUAL_OK_MARKER}\n${AGENT_MARKER}\nCaptures validées ✅`, user: { login: 'github-actions[bot]' } };
  const remark = { body: 'Le bouton est trop gros', user: { login: 'phoibe' } };
  for (const comments of [[table, ok, unchanged], [table, remark, unchanged]]) {
    const gh = shotsGh({ labels: [L.checks], comments });
    await relayOf(gh).handle(handedOver);
    assert.ok(!gh.calls.some((c) => c[0] === 'add' && c.includes(L.visualReview)), JSON.stringify(comments.map((c) => c.body.slice(0, 20))));
  }
});

test('a GitHub error while setting « Captures à valider » does not stop the hand-over (#455)', async () => {
  const gh = shotsGh({ labels: [L.checks] });
  const add = gh.addLabels;
  gh.addLabels = async (n, ls) => { if (ls.includes(L.visualReview)) throw new Error('HTTP 502'); return add(n, ls); };
  await relayOf(gh).handle(handedOver);
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 7 && c[2].includes('factory-shots-posted')));
});

test('a passing read failure of the captures does not take the card out of « Captures à valider » (#455)', async () => {
  const gh = shotsGh();
  gh.getContent = async () => { throw new Error('HTTP 502'); };
  await relayOf(gh).handle({ ...labeledChecks, addedLabel: L.visualReview });
  assert.ok(!gh.calls.some((c) => c[0] === 'remove' && c[2] === L.visualReview));
});

test('a table the agent already posted for the same captures is not posted again by the factory (#378, transition)', async () => {
  const url = (f) => `https://github.com/phoibe/factory/blob/claude/factory-assets/pr-7/2026-11-13T14-18-33-759Z/compare/${f}?raw=true`;
  const body = `${AGENT_MARKER}\n<!-- shots: claude/factory-assets -->\n| ecran · desktop | ![avant · après](${url('ecran--desktop.png')}) |\n| ecran · desktop · sombre | ![avant · après](${url('ecran--desktop--sombre.png')}) |`;
  const gh = shotsGh({ comments: [{ body, user: { login: 'phoibe' } }] });
  await createRelay({ gh, repo: 'phoibe/factory', config: { ...config, stages: { ...config.stages, checks: true } }, env, log: quiet }).handle(labeledChecks);
  assert.ok(!gh.calls.some((c) => c[0] === 'comment' && c[1] === 7 && c[2].includes('factory-shots-posted')));
});

test('a rate limit while posting the captures is not swallowed: the relay run is retried (#378)', async () => {
  const gh = shotsGh();
  gh.comment = async () => { throw new RateLimited(90_000); };
  await assert.rejects(createRelay({ gh, repo: 'phoibe/factory', config: { ...config, stages: { ...config.stages, checks: true } }, env, log: quiet }).handle(labeledChecks), RateLimited);
});

test('green checks with captures waiting on the assets branch post them, and count them as shown (#378)', async () => {
  const gh = prWithSkippedSteps();
  const state = { comments: [] };
  gh.listComments = async () => state.comments;
  gh.comment = async (n, body) => { gh.calls.push(['comment', n, body]); state.comments.push({ body, user: { login: 'github-actions[bot]' } }); };
  gh.getIssue = async (n) => ({ number: n, state: 'open', labels: (n === 10 ? [L.visualReview, L.checks] : [L.feature, L.building]).map((name) => ({ name })) });
  const journal = [{ t: '1', kind: 'run', stage: 'build' }, { t: '2', kind: 'skill', name: 'writing-plans' }, { t: '3', kind: 'skill', name: 'test-driven-development' },
    { t: '4', kind: 'skill', name: 'requesting-code-review' }, { t: '5', kind: 'skill', name: 'impeccable' }, { t: '6', kind: 'test', ok: false }, { t: '7', kind: 'test', ok: true }].map((e) => JSON.stringify(e)).join('\n');
  gh.getContent = async (path, ref) => {
    if (ref !== 'claude/factory-assets') return { content: Buffer.from(journal).toString('base64') };
    if (path === 'pr-10') return [{ name: '2026-11-13T14-18-33-759Z', type: 'dir' }];
    if (path === 'pr-10/2026-11-13T14-18-33-759Z/compare') return [{ name: 'ecran--desktop--sombre.png', type: 'file' }];
    return null;
  };
  const sent = [];
  await createRelay({ gh, repo: 'phoibe/factory', config: allStages, env: { ...env }, fetchImpl: fetchOk(sent), log: quiet, sleep: async () => {} }).report({ result: 'success', pr: 10 });
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 10 && c[2].includes('ecran--desktop--sombre.png')), 'captures posted');
  assert.ok(!sent.some((s) => /"stage":"skills-fix"/.test(JSON.parse(s.init.body).text)), 'no catch-up run');
  const fab = gh.calls.filter((c) => c[0] === 'comment' && c[1] === 10 && /## Fabrication/.test(c[2])).at(-1);
  assert.doesNotMatch(fab[2], /Alertes[\s\S]*[Cc]aptures/, 'the captures posted count as shown');
});

test('green checks with captures never posted put the card in « Captures à valider » before asking anything (#455)', async () => {
  const gh = prWithSkippedSteps();
  const state = { comments: [], labels: [L.checks] };
  gh.listComments = async () => state.comments;
  gh.comment = async (n, body) => { gh.calls.push(['comment', n, body]); state.comments.push({ body, user: { login: 'github-actions[bot]' } }); };
  gh.addLabels = async (n, ls) => { gh.calls.push(['add', n, ...ls]); if (n === 10) state.labels.push(...ls); };
  gh.getIssue = async (n) => ({ number: n, state: 'open', labels: (n === 10 ? state.labels : [L.feature, L.building]).map((name) => ({ name })) });
  const journal = [{ t: '1', kind: 'run', stage: 'build' }, { t: '2', kind: 'skill', name: 'writing-plans' }, { t: '3', kind: 'skill', name: 'test-driven-development' },
    { t: '4', kind: 'skill', name: 'requesting-code-review' }, { t: '5', kind: 'skill', name: 'impeccable' }, { t: '6', kind: 'test', ok: false }, { t: '7', kind: 'test', ok: true }].map((e) => JSON.stringify(e)).join('\n');
  gh.getContent = async (path, ref) => {
    if (ref !== 'claude/factory-assets') return { content: Buffer.from(journal).toString('base64') };
    if (path === 'pr-10') return [{ name: '2026-11-13T14-18-33-759Z', type: 'dir' }];
    if (path === 'pr-10/2026-11-13T14-18-33-759Z/compare') return [{ name: 'ecran--desktop.png', type: 'file' }];
    return null;
  };
  await createRelay({ gh, repo: 'phoibe/factory', config: allStages, env: { ...env }, fetchImpl: fetchOk([]), log: quiet, sleep: async () => {} }).report({ result: 'success', pr: 10 });
  const post = gh.calls.findIndex((c) => c[0] === 'comment' && c[1] === 10 && c[2].includes('factory-shots-posted'));
  const label = gh.calls.findIndex((c) => c[0] === 'add' && c[1] === 10 && c.includes(L.visualReview));
  assert.ok(post >= 0 && label > post, 'table, then « Captures à valider »');
  assert.ok(!gh.calls.some((c) => c[0] === 'merge'), 'not merged without the owner\'s « ok »');
  assert.ok(!gh.calls.some((c) => c[0] === 'add' && c.includes(L.acceptance)), 'no recette before the captures are validated');
});

test('an agent table whose dark rows arrived broken does not stop the factory from posting the right one (#378)', async () => {
  const at = (f) => `https://github.com/phoibe/factory/blob/claude/factory-assets/pr-7/2026-11-13T14-18-33-759Z/compare/${f}?raw=true`;
  const broken = [AGENT_MARKER, '<!-- shots: claude/factory-assets -->', '| Écran | Avant (gauche) · Après (droite) |', '| --- | --- |',
    `| ecran · desktop | ![avant · après](${at('ecran--desktop.png')}) |`,
    `| ecran · desktop · sombre | [avant · après](\` ${at('ecran--desktop--sombre.png')} \`) |`].join('\n');
  const gh = shotsGh({ comments: [{ body: broken, user: { login: 'phoibe' } }] });
  await createRelay({ gh, repo: 'phoibe/factory', config: { ...config, stages: { ...config.stages, checks: true } }, env, log: quiet }).handle(labeledChecks);
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 7 && c[2].includes('factory-shots-posted')));
});

test('a rate limit while reading the captures folder is not swallowed either (#378)', async () => {
  const gh = shotsGh();
  gh.getContent = async () => { throw new RateLimited(90_000); };
  await assert.rejects(createRelay({ gh, repo: 'phoibe/factory', config: { ...config, stages: { ...config.stages, checks: true } }, env, log: quiet }).handle(labeledChecks), RateLimited);
});

// Issue #384: every factory step that may free a place fills it at once, instead of waiting for the rare tick.
const startedBuild = (gh, n) => gh.calls.some((c) => c[0] === 'add' && c[1] === n && c[2] === L.building);

test('the factory blocking a card after red checks starts the queued card in the place it leaves', async () => {
  const state = { issues: [{ number: 1, labels: [L.feature, L.building] }, { number: 4, labels: [L.feature, L.queued] }],
    prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' } }], comments: { 10: [1, 2, 3].map(() => ({ body: CHECKS_FAILED_MARKER })) } };
  const gh = fakeGh(state);
  const sent = [];
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet }).report({ result: 'failure', pr: 10 });
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 1 && c[2] === L.blocked));
  assert.ok(startedBuild(gh, 4));
  assert.equal(payloadOf(sent.at(-1).init.body).issue, 4);
});

test('the end of an agent run that kept its lock starts the queued card', async () => {
  const gh = fakeGh({ issues: [{ number: 3, labels: [L.feature, L.building, L.blocked, L.running] }, { number: 5, labels: [L.feature, L.building] }, { number: 4, labels: [L.feature, L.queued] }], prs: [] });
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.release({ issue: 3, pr: null });
  await relay.refill();
  assert.ok(startedBuild(gh, 4));
});

test('a refill after a factory step never starts a queued card while the factory is still full', async () => {
  const state = { issues: [{ number: 1, labels: [L.feature, L.building] }, { number: 2, labels: [L.feature, L.building] }, { number: 3, labels: [L.feature, L.building, L.running] }, { number: 4, labels: [L.feature, L.queued] }],
    prs: [{ number: 10, body: 'Closes #3', head: { sha: 'abc' } }], comments: { 10: [1, 2, 3].map(() => ({ body: CHECKS_FAILED_MARKER })) } };
  const gh = fakeGh(state);
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet });
  await relay.report({ result: 'failure', pr: 10 });
  await relay.release({ issue: 3, pr: null });
  await relay.refill();
  assert.ok(!startedBuild(gh, 4));
  assert.ok(state.issues[3].labels.includes(L.queued));
});

test('a merge at the end of the checks looks at the queue only once', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.feature, L.building] }, { number: 2, labels: [L.feature, L.building] }, { number: 4, labels: [L.feature, L.queued] }, { number: 6, labels: [L.feature, L.queued] }],
    prs: [{ number: 10, body: `Closes #1\n${NOTHING_TO_TEST_MARKER}`, head: { sha: 'abc' }, labels: [L.checks] }] });
  const sent = [];
  let queueReads = 0;
  const list = gh.listIssues;
  gh.listIssues = async (q) => { if (q.labels === L.queued) queueReads += 1; return list(q); };
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet }).report({ result: 'success', pr: 10 });
  assert.ok(gh.calls.some((c) => c[0] === 'merge' && c[1] === 10));
  assert.ok(startedBuild(gh, 4));
  assert.ok(!startedBuild(gh, 6));
  assert.equal(queueReads, 1);
});

test('a live check that ends a delivery fills a free place', async () => {
  const { gh, relay } = prodGh({ branches: { main: 'm1' }, issues: [{ number: 4, labels: [L.feature, L.queued] }] });
  await relay().prodReport({ pr: 10, sha: 'm1', url: 'https://site', result: 'passed' });
  assert.ok(startedBuild(gh, 4));
});

test('a failed deploy report fills a free place', async () => {
  const { gh, relay } = prodGh({ branches: { main: 'm1' }, issues: [{ number: 4, labels: [L.feature, L.queued] }] });
  await relay().deployFailed({ pr: 10, sha: 'm1', retried: true });
  assert.ok(startedBuild(gh, 4));
});

// ---- E4: a stranger's fork PR is never the card's PR ----
const forkPr = { number: 50, state: 'open', body: 'Closes #7', head: { sha: 'f', ref: 'claude/issue-7-x', repo: { full_name: 'stranger/x' } }, labels: [] };

test('a fork PR naming a building card does not make it look done: the queued card is not started (maxParallel 1)', async () => {
  const gh = fakeGh({ issues: [{ number: 7, labels: [L.feature, L.building] }, { number: 8, labels: [L.feature, L.queued] }], prs: [forkPr] });
  const sent = [];
  const relay = createRelay({ gh, repo: 'phoibe/app', config: { ...config, maxParallel: 1 }, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.handle({ kind: 'tick', event: 'schedule', number: null, labels: [], fromOwner: false });
  assert.equal(sent.length, 0);
});

test('a stranger fork PR naming the card is not closed when the card is dropped', async () => {
  const gh = fakeGh({ issues: [{ number: 7, labels: [L.feature, L.grilling, L.close] }], prs: [forkPr] });
  gh.closePr = async (n) => gh.calls.push(['closePr', n]);
  gh.closeIssue = async (n, reason) => gh.calls.push(['close', n, reason]);
  await createRelay({ gh, repo: 'phoibe/app', config, env, fetchImpl: fetchOk([]), log: quiet }).handle({ kind: 'issue', event: 'issues', action: 'unlabeled', removedLabel: L.running, number: 7, labels: [L.feature, L.grilling, L.close], fromOwner: true });
  assert.ok(gh.calls.some((c) => c[0] === 'close' && c[1] === 7));
  assert.ok(!gh.calls.some((c) => c[0] === 'closePr' && c[1] === 50));
});

// ---- E5: a merge applied behind a 5xx is a merge ----
test('a merge error whose PR is in fact merged is a success: no block, no failure comment, the issue is handled as merged', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.acceptance], mergeable_state: 'blocked' }] });
  gh.merge = async () => { throw new Error('PUT merge -> 405'); };
  const getPr = gh.getPr;
  gh.getPr = async (n) => (n === 10 ? { ...(await getPr(n)), merged: true } : getPr(n));
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet })
    .handle({ kind: 'pr', event: 'issue_comment', action: 'created', number: 10, labels: [], text: 'ok', fromOwner: true });
  assert.ok(!gh.calls.some((c) => c[0] === 'add' && c[2] === L.blocked));
  assert.ok(!gh.calls.some((c) => c[0] === 'comment' && /arrive pas à fusionner/.test(c[2])));
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 1 && c[2] === L.building));
});

// ---- E1: a rate limit is never a reason to block ----
test('a rate limit when a failed-checks fix cannot start is re-thrown: no blocked label, the PR keeps its labels', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.feature, L.building] }], prs: [{ number: 10, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.checks] }], comments: { 10: [] } });
  gh.dispatch = async () => { throw new RateLimited(90_000); };
  const relay = createRelay({ gh, repo: 'r', config: { ...config, runner: 'github-actions' }, env: {}, log: quiet });
  await assert.rejects(relay.report({ result: 'failure', pr: 10 }), (e) => e.rateLimited === true);
  assert.ok(!gh.calls.some((c) => c[0] === 'add' && c[2] === L.blocked));
  assert.ok(!gh.calls.some((c) => c[0] === 'remove' && c[1] === 10 && c[2] === L.checks));
  assert.ok(!gh.calls.some((c) => c[0] === 'comment'));
});

// ---- Issue #396: a preview or live-site check that never reported is started again by the tick ----
const watchOf = (body) => { const m = /<!-- factory-watch (\{.*?\}) -->/s.exec(String(body || '')); return m ? JSON.parse(m[1]) : null; };
// The Actions API as the guard reads it (issue #754): nothing running for the card unless `runs` says so.
const actions = (gh, runs = []) => {
  gh.commitJobs = async () => [];
  gh.openRuns = async () => runs.map(({ id }) => ({ id, status: 'queued' }));
  gh.runJobs = async (id) => runs.find((r) => r.id === id)?.jobs || [];
  gh.runsSince = async () => [];
  return gh;
};
const watchedPr = (watch, labels = [L.checks], { runs = [] } = {}) => {
  const pr = { number: 10, state: 'open', body: `Closes #1\n\n<!-- factory-watch ${JSON.stringify(watch)} -->`, head: { sha: 'abc' }, labels, updated_at: new Date(Number(watch.at) || 0).toISOString() };
  const gh = actions(fakeGh({ issues: [{ number: 1, labels: [L.feature, L.building] }], prs: [pr] }), runs);
  gh.updateIssue = async (n, fields) => { gh.calls.push(['update', n, fields]); if (n === 10) Object.assign(pr, fields); };
  return { gh, pr, relay: () => createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), now: () => NOW, log: quiet, sleep: async () => {} }) };
};
const previewChecks = (gh) => gh.calls.filter((c) => c[0] === 'dispatch' && /previewCheck/.test(c[3]?.payload || '')).map((c) => JSON.parse(c[3].payload).previewCheck);

test('#396: starting the preview check notes it on the PR, and its report clears the note', async () => {
  const pr = { number: 10, state: 'open', body: 'Closes #1', head: { sha: 'abc' }, labels: [L.checks] };
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.feature, L.building] }], prs: [pr] });
  gh.updateIssue = async (n, fields) => { gh.calls.push(['update', n, fields]); Object.assign(pr, fields); };
  const relay = createRelay({ gh, repo: 'r', config, env, now: () => NOW, log: quiet, sleep: async () => {} });
  await relay.report({ result: 'success', pr: 10 });
  assert.deepEqual(watchOf(pr.body), { kind: 'preview', sha: 'abc', at: NOW, tries: 0 });
  assert.match(pr.body, /^Closes #1/);
  await relay.report({ result: 'success', pr: 10, sha: 'abc', preview: { result: 'passed', url: 'https://preview.example' } });
  assert.equal(watchOf(pr.body), null);
  assert.equal(pr.body, 'Closes #1');
});

test('#396: a preview check still in its time, on older code, or while an agent works is left alone', async () => {
  for (const [watch, labels] of [
    [{ kind: 'preview', sha: 'abc', at: NOW - 9 * 60_000, tries: 0 }, [L.checks]],
    [{ kind: 'preview', sha: 'old', at: NOW - 100 * 60_000, tries: 0 }, [L.checks]],
    [{ kind: 'preview', sha: 'abc', at: NOW - 100 * 60_000, tries: 0 }, [L.checks, L.running]],
    [{ kind: 'preview', sha: 'abc', at: NOW - 100 * 60_000, tries: 0 }, [L.acceptance]],
    [{ kind: 'preview', sha: 'abc', at: NOW - 100 * 60_000, tries: 0 }, [L.blocked]],
    [{ kind: 'preview', sha: 'abc', at: NOW - 100 * 60_000, tries: 0 }, [L.fixing]],
  ]) {
    const { gh, relay } = watchedPr(watch, labels);
    await relay().handle(tick);
    assert.deepEqual(previewChecks(gh), [], JSON.stringify([watch, labels]));
  }
});

test('a preview check whose preview-open job is queued for a runner is not started again', async () => {
  const runs = [{ id: 7, jobs: [{ id: 70, name: 'preview-open', status: 'queued', steps: [] }] }];
  const { gh, pr, relay } = watchedPr({ kind: 'preview', sha: 'abc', at: NOW - 60 * 60_000, tries: 0 }, [L.checks], { runs });
  await relay().handle(tick);
  assert.deepEqual(previewChecks(gh), []);
  assert.equal(watchOf(pr.body).tries, 0);
});

test('#396: a « Mise en production » notes its live check on the request', async () => {
  const { gh, relay } = prodGh({ awaiting: pending11(), branches: { main: 'a2', production: 'm0' }, issues: [{ number: 50, labels: [L.production], body: 'Demandé depuis le tableau de bord.\n\nVersion : 1.0.0' }] });
  gh.updateIssue = async (n, fields) => gh.calls.push(['update', n, fields]);
  await askRelease(relay);
  const up = gh.calls.find((c) => c[0] === 'update' && c[1] === 50);
  const watch = watchOf(up[2].body);
  assert.equal(watch.kind, 'production');
  assert.equal(watch.tries, 0);
  assert.deepEqual(watch.check, prodChecksOf(gh)[0]);
  assert.match(up[2].body, /^Demandé depuis le tableau de bord\./);
});

const watchedRelease = (watch) => {
  const issue = { number: 50, labels: [L.production], body: `Demandé.\n\n<!-- factory-watch ${JSON.stringify(watch)} -->` };
  const { gh } = prodGh({ branches: { main: 'a2', production: 'a2' }, issues: [issue] });
  gh.updateIssue = async (n, fields) => { gh.calls.push(['update', n, fields]); if (n === 50) Object.assign(issue, fields); };
  gh.getPr = async (n) => ({ number: n, title: 'Mode sombre', body: 'Closes #1', state: 'closed' });
  return { gh, issue, relay: () => createRelay({ gh, repo: 'r', config: { ...config, production: 'approval' }, env, fetchImpl: fetchOk([]), now: () => NOW, log: quiet, sleep: async () => {} }) };
};
const releaseCheck = { pr: 11, sha: 'a2', release: { from: 'm0', prs: [11], issue: 50 } };

test('#396: a release check still in its time is left alone', async () => {
  const waiting = watchedRelease({ kind: 'production', check: releaseCheck, at: NOW - 9 * 60_000, tries: 0 });
  actions(waiting.gh);
  await waiting.relay().handle(tick);
  assert.deepEqual(prodChecksOf(waiting.gh), []);
});

// Scope check of #754 (B1): before #754 a release request never carried factory:blocked and a message on it was left
// alone. Its blocked live-site check must not turn any other answer into an agent on a request with no code.
test('an answer other than « réessaie » on a release whose live-site check is blocked starts no agent and no check', async () => {
  for (const text of ["c'est réglé, vas-y", 'ok', 'le serveur est rallumé']) {
    const blocked = { kind: 'production', check: releaseCheck, sha: 'a2', at: NOW - 60 * 60_000, tries: 3, blocked: true, told: true, cause: 'server', blockedAt: NOW - 50 * 60_000 };
    const { gh, issue, relay } = watchedRelease(blocked);
    actions(gh);
    issue.labels.push(L.blocked);
    const { action } = await relay().handle({ kind: 'issue', event: 'issue_comment', action: 'created', number: 50, labels: [L.production, L.blocked], text, fromOwner: true });
    assert.equal(action.type, 'ignore', text);
    assert.deepEqual(gh.calls.filter((c) => c[0] === 'dispatch'), [], `${text}: nothing dispatched`);
    assert.ok(!gh.calls.some((c) => c[0] === 'add' && c[1] === 50 && c[2] === L.running), `${text}: no agent lock`);
    assert.ok(issue.labels.includes(L.blocked), `${text}: still blocked, waiting for « réessaie »`);
  }
});

test('#396: a release whose publication is re-run: its note follows the new attempt', async () => {
  const { gh, issue, relay } = watchedRelease({ kind: 'production', check: releaseCheck, at: NOW - 40 * 60_000, tries: 0 });
  gh.rerunFailed = async (id) => gh.calls.push(['rerun', id]);
  await relay().deployFailed({ pr: 11, sha: 'a2', runId: 77, release: releaseCheck.release });
  const watch = watchOf(issue.body);
  assert.equal(watch.at, NOW);
  assert.equal(watch.check.deployRetried, true);
  assert.deepEqual(watch.check, prodChecksOf(gh)[0]);
});

test('#396: a late preview report (the PR already left its checks) moves nothing', async () => {
  const { gh, relay } = watchedPr({ kind: 'preview', sha: 'abc', at: NOW, tries: 1 }, [L.checks]);
  const sent = [];
  const r = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), now: () => NOW, log: quiet, sleep: async () => {} });
  await r.report({ result: 'success', pr: 10, sha: 'abc', preview: { result: 'passed', url: 'https://preview.example' } });
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 10 && c[2] === L.acceptance), 'the first report opens the recette');
  const before = gh.calls.length;
  await r.report({ result: 'success', pr: 10, sha: 'abc', preview: { result: 'failed', detail: 'flaky', url: 'https://preview.example' } });
  assert.equal(gh.calls.length, before, 'the late one changes nothing');
  assert.equal(sent.length, 0, 'no agent sent');
  void relay;
});

test('#396: a late live-check report for a release already ended moves nothing', async () => {
  const { gh, issue, relay } = watchedRelease({ kind: 'production', check: releaseCheck, at: NOW, tries: 1 });
  // The factory ended it: closed, its note cleared. The live branch is still at the released commit.
  issue.open = false;
  issue.body = 'Demandé.';
  gh.resetRef = async (name, sha) => gh.calls.push(['resetRef', name, sha]);
  gh.createIssue = async (...a) => { gh.calls.push(['createIssue', ...a]); return { number: 60 }; };
  gh.rerunFailed = async (id) => gh.calls.push(['rerun', id]);
  await relay().prodReport({ ...releaseCheck, result: 'failed', detail: 'boom' });
  await relay().deployFailed({ ...releaseCheck, detail: 'refused', runId: 9 });
  assert.ok(!gh.calls.some((c) => ['comment', 'resetRef', 'createIssue', 'rerun', 'close', 'dispatch'].includes(c[0])), JSON.stringify(gh.calls));
});

test('#396: two live checks of one release, passed then failed: the second never rolls back what was declared live', async () => {
  const { gh, issue, relay } = watchedRelease({ kind: 'production', check: releaseCheck, at: NOW, tries: 1 });
  gh.getIssue = async (n) => (n === 50 ? { ...issue, state: issue.open === false ? 'closed' : 'open', labels: issue.labels.map((name) => ({ name })) } : null);
  gh.closeIssue = async (n) => { gh.calls.push(['close', n]); if (n === 50) issue.open = false; };
  gh.resetRef = async (name, sha) => gh.calls.push(['resetRef', name, sha]);
  gh.createIssue = async (...a) => { gh.calls.push(['createIssue', ...a]); return { number: 60 }; };
  await relay().prodReport({ ...releaseCheck, url: 'https://site.example', result: 'passed' });
  assert.ok(gh.calls.some((c) => c[0] === 'close' && c[1] === 50));
  assert.equal(watchOf(issue.body), null, 'the note goes with the end of the release');
  const before = gh.calls.length;
  await relay().prodReport({ ...releaseCheck, result: 'failed', detail: 'boom' });
  assert.equal(gh.calls.length, before);
});

test('#396: a release request closed by hand while its check runs: a broken live site is still put back', async () => {
  const { gh, issue, relay } = watchedRelease({ kind: 'production', check: releaseCheck, at: NOW, tries: 0 });
  issue.open = false; // closed by the owner, the note still there
  gh.resetRef = async (name, sha) => { gh.calls.push(['resetRef', name, sha]); gh.branches[name] = sha; };
  gh.createIssue = async () => ({ number: 60 });
  await relay().prodReport({ ...releaseCheck, result: 'failed', detail: 'la page répond 500' });
  assert.ok(gh.calls.some((c) => c[0] === 'resetRef' && c[2] === 'm0'));
});

// ---- Issue #440: an honest release message, each change once, in French ----
function honestRelease({ body = 'Version : 0.18.0', deployments = [] } = {}) {
  const made = versionGh({ body });
  made.gh.awaitingExtra = [
    { number: 12, title: 'feat: TBIL reserve orders on the market side', body: 'Some PR text', state: 'closed', labels: [L.awaitingProd], merged_at: '2026-11-08T11:00:00Z' },
    { number: 13, title: 'Réserve : plus d\'ordres (#482)', body: 'Résumé\n\nCloses #60', state: 'closed', labels: [L.awaitingProd], merged_at: '2026-11-08T12:00:00Z' },
  ];
  const getIssue = made.gh.getIssue;
  made.gh.getIssue = async (n) => (n === 60 ? { number: 60, title: 'Tolérance sur les ordres de réserve', labels: [] } : getIssue(n));
  made.gh.recentDeployments = async () => deployments;
  return made;
}

test('#440: a release whose site cannot be checked says « Version … envoyée », no ✅, no tag jargon, and how to check', async () => {
  const { gh, relay } = honestRelease();
  await askRelease(relay);
  const msg = said50(gh).at(-1);
  assert.match(msg, /^Version 0\.18\.0 envoyée : ces 3 modifications partent en ligne\.$/m);
  assert.doesNotMatch(msg, /En production ✅/);
  assert.doesNotMatch(msg, /\btag\b/);
  assert.match(msg, /Je ne peux pas vérifier le site moi-même\. Pour vous en assurer, ouvrez-le dans quelques minutes : vous devriez y voir ces changements\./);
  assert.equal(noteOf(msg).unchecked, true);
});

test('#440: each change appears once, as one link, titled by its request or by its cleaned title', async () => {
  const { gh, relay } = honestRelease();
  await askRelease(relay);
  const msg = said50(gh).at(-1);
  assert.match(msg, /^Version 0\.18\.0 envoyée : ces 3 modifications partent en ligne\.$/m);
  const lines = msg.split('\n').filter((l) => l.startsWith('- '));
  assert.deepEqual(lines, [
    '- [Ajout du mode sombre](https://github.com/r/pull/11)',
    '- [TBIL reserve orders on the market side](https://github.com/r/pull/12)',
    '- [Tolérance sur les ordres de réserve](https://github.com/r/pull/13)',
  ]);
  assert.doesNotMatch(msg.replace(/<!--[\s\S]*?-->/g, ''), /#\d/, 'no number left in the visible text');
});

test('#440: the tag that could not be set is still told; the « site checked ✅ » message shows the same clean list', async () => {
  const failed = honestRelease();
  failed.gh.createTagObject = async () => { throw new Error('boom'); };
  await askRelease(failed.relay);
  assert.match(said50(failed.gh).at(-1), /n'a pas pu être posé/);
  const { gh, relay } = prodGh({ branches: { main: 'a2', production: 'a2' }, issues: [{ number: 50, labels: [L.production] }, { number: 60, title: 'Tolérance sur les ordres de réserve' }] });
  gh.getPr = async (n) => ({ number: n, title: n === 11 ? 'fix(menu): menu' : 'Réserve (#482)', body: n === 11 ? '' : 'Closes #60' });
  await relay().prodReport({ pr: 12, sha: 'a2', url: 'https://site.example', result: 'passed', detail: 'ok', release: { from: 'm0', prs: [11, 12], issue: 50, version: '1.2.0' } });
  const msg = said50(gh).at(-1);
  assert.match(msg, /En production ✅/);
  assert.deepEqual(msg.split('\n').filter((l) => l.startsWith('- ')), ['- [menu](https://github.com/r/pull/11)', '- [Tolérance sur les ordres de réserve](https://github.com/r/pull/12)']);
  const skipped = prodGh({ branches: { main: 'a2' }, issues: [{ number: 50, labels: [L.production] }] });
  skipped.gh.getPr = async (n) => ({ number: n, title: 'Ajout du mode sombre', body: '' });
  await skipped.relay().prodReport({ pr: 11, sha: 'a2', result: 'skipped', detail: "l'hébergeur n'a pas signalé la nouvelle version", release: { from: 'm0', prs: [11], issue: 50, version: '1.2.0' } });
  const unchecked = said50(skipped.gh).at(-1);
  assert.doesNotMatch(unchecked, /En production ✅/);
  assert.match(unchecked, /^Version 1\.2\.0 envoyée : cette modification part en ligne\.$/m);
  assert.match(unchecked, /Pour vous en assurer, ouvrez-le dans quelques minutes/);
});

test('#440 review: while the site goes live, the message has the same first line and clean list, titled by the branch request too', async () => {
  const { gh, relay } = honestRelease({ deployments: [{ id: 1, environment: 'Production' }] });
  gh.getPr = async (n) => ({ number: n, title: 'feat: TBIL reserve orders on the market side', body: '', head: { ref: n === 12 ? 'claude/issue-61-tbil' : 'x' } });
  const getIssue = gh.getIssue;
  gh.getIssue = async (n) => (n === 61 ? { number: 61, title: 'Ordres de réserve TBIL côté marché', labels: [] } : getIssue(n));
  await askRelease(relay);
  const msg = said50(gh).at(-1);
  assert.match(msg, /^Version 0\.18\.0 envoyée : ces 3 modifications partent en ligne\.$/m);
  assert.match(msg, /Le site se met à jour dans quelques minutes/);
  assert.ok(msg.split('\n').includes('- [Ordres de réserve TBIL côté marché](https://github.com/r/pull/12)'), msg);
});

test('#440 review: link text is escaped and French-spaced or bracketed prefixes are cleaned', async () => {
  const { plainTitle } = await import('../scripts/relay/shared.mjs');
  assert.equal(plainTitle('feat : réserve'), 'réserve');
  assert.equal(plainTitle('[WIP] fix(menu) : menu'), 'menu');
  const { gh, relay } = honestRelease();
  gh.awaitingExtra = [{ number: 14, title: 'a <!-- b `c` d\\', body: '', head: { ref: 'x' }, state: 'closed', labels: [L.awaitingProd], merged_at: '2026-11-08T13:00:00Z' }];
  await askRelease(relay);
  const line = said50(gh).at(-1).split('\n').find((l) => l.endsWith('/pull/14)'));
  assert.equal(line, '- [a \\<!-- b \\`c\\` d\\\\](https://github.com/r/pull/14)');
});

test('#440 review: the « site checked ✅ » message names the version', async () => {
  const { gh, relay } = prodGh({ branches: { main: 'a2', production: 'a2' }, issues: [{ number: 50, labels: [L.production] }] });
  gh.getPr = async (n) => ({ number: n, title: 'Ajout du mode sombre', body: '' });
  await relay().prodReport({ pr: 11, sha: 'a2', url: 'https://site.example', result: 'passed', detail: 'ok', release: { from: 'm0', prs: [11], issue: 50, version: '1.2.0' } });
  assert.match(said50(gh).at(-1), /^En production ✅ : version 1\.2\.0, cette modification est en ligne\.$/m);
});

test('#440 review: a French title that merely starts with an ordinary word keeps it', async () => {
  const { plainTitle } = await import('../scripts/relay/shared.mjs');
  assert.equal(plainTitle('Style : nouvelles couleurs'), 'Style : nouvelles couleurs');
  assert.equal(plainTitle('docs(readme): x'), 'x');
});

// The checks' duration is measured up to the end of the checks job itself, not to the start of its report (which may
// have waited minutes for a busy dev-server runner).
test('checksEndedAt reads the end of the run\'s checks job', async () => {
  const { checksEndedAt } = await import('../scripts/relay/shared.mjs');
  const jobs = [{ name: 'decide', completed_at: '2026-11-18T10:00:00Z' }, { name: 'checks', completed_at: '2026-11-18T10:06:00Z' }, { name: 'report', completed_at: null }];
  assert.equal(checksEndedAt(jobs), Date.parse('2026-11-18T10:06:00Z'));
  assert.equal(checksEndedAt([{ name: 'checks', completed_at: null }]), null);
  assert.equal(checksEndedAt([]), null);
});

// Issue #490: the owner's answer (« go », « ok ») came while GitHub was down: the run failed for good and the answer
// was never seen. An outage now ends the run like the rate limit, on the step the tick re-runs, so the event is replayed.
test('a GitHub outage ends a decision on the « retried at the next tick » step instead of losing the event', async () => {
  const { retriedLater } = await import('../scripts/relay.mjs');
  const { RateLimited } = await import('../scripts/lib/ratelimit.mjs');
  const down = Object.assign(new Error('GET /repos/o/r/issues/1 -> 502 Bad Gateway'), { githubDown: true });
  for (const cmd of ['decide', 'release', 'report']) {
    assert.equal(retriedLater(cmd, down), true, cmd);
    assert.equal(retriedLater(cmd, new RateLimited(120_000)), true, cmd);
    assert.equal(retriedLater(cmd, new Error('TypeError: x is not a function')), false, cmd); // a code bug still fails
  }
  assert.equal(retriedLater('prod-report', down), false); // no step marks that run: it must fail visibly
});

// Issue #490, review: the replay of an « ok » whose merge went through just before GitHub went down finds the PR
// merged. The merge is not tried again and the owner is not told the PR is « fermée »: the end of the delivery
// (labels, « C'est fusionné ✅ », the issue closed) is done now, as if the merge had just succeeded.
test('the replay of an « ok » on a PR already merged finishes the delivery without merging again', async () => {
  // Merged an hour ago (never a fixed date: past 24 h the replay is no longer finished, and the test broke the next day).
  const at = new Date(Date.now() - 3600_000).toISOString();
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.building] }], prs: [{ number: 10, open: false, state: 'closed', merged: true, merged_at: at, pull_request: { merged_at: at }, base: { ref: 'main' }, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.acceptance] }] });
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.handle({ kind: 'pr', event: 'issue_comment', action: 'created', number: 10, labels: [], text: 'ok', fromOwner: true });
  assert.ok(!gh.calls.some((c) => c[0] === 'merge'), 'not merged twice');
  assert.equal(sent.length, 0);
  assert.ok(!gh.calls.some((c) => c[0] === 'comment' && /fermée/.test(c[2])), 'no « PR fermée » message for a merged PR');
  assert.ok(gh.calls.some((c) => c[0] === 'remove' && c[1] === 10 && c[2] === L.acceptance));
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 10 && /fusionné ✅/.test(c[2])));
  assert.ok(gh.calls.some((c) => c[0] === 'close' && c[1] === 1));
});

test('a change asked on a merged PR still gets the « PR fermée » answer (only the « ok » is finished quietly)', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.building] }], prs: [{ number: 10, open: false, state: 'closed', merged: true, pull_request: { merged_at: '2026-11-18T10:00:00Z' }, base: { ref: 'main' }, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.awaitingProd] }] });
  const sent = [];
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk(sent), log: quiet });
  await relay.handle({ kind: 'pr', event: 'issue_comment', action: 'created', number: 10, labels: [], text: 'change la couleur du bouton', fromOwner: true });
  assert.equal(sent.length, 0);
  assert.ok(gh.calls.some((c) => c[0] === 'comment' && c[1] === 10 && /fermée/.test(c[2])));
});

// Issue #490, review: an outage often stops a decision before the relay script even runs (checkout, setup-node), and
// a re-run must never start an agent job again (a second agent, without the queue lock nor factory:running).
test('the tick re-runs a decision stopped by GitHub before the relay ran, never a run whose agent job failed', async () => {
  const { RATE_LIMIT_STEP } = await import('../scripts/relay.mjs');
  const gh = fakeGh({ issues: [], prs: [] });
  const recent = new Date().toISOString();
  const runs = [6, 7, 8, 9, 10].map((id) => ({ id, run_attempt: 1, created_at: recent }));
  const relayStep = 'Run node .factory-src/scripts/relay.mjs decide';
  const jobs = {
    6: [{ name: 'factory / decide', conclusion: 'failure', steps: [{ name: 'Set up job', conclusion: 'success' }, { name: 'Run actions/checkout@v4', conclusion: 'failure' }, { name: relayStep, conclusion: 'skipped' }] },
      { name: 'factory / agent', conclusion: 'skipped', steps: [] }],
    7: [{ name: 'factory / decide', conclusion: 'failure', steps: [{ name: 'Run actions/setup-node@v4', conclusion: 'failure' }, { name: relayStep, conclusion: 'skipped' }] }],
    8: [{ name: 'factory / decide', conclusion: 'failure', steps: [{ name: 'Run actions/checkout@v4', conclusion: 'success' }, { name: relayStep, conclusion: 'failure' }, { name: RATE_LIMIT_STEP, conclusion: 'skipped' }] }],
    10: [{ name: 'factory / agent', conclusion: 'cancelled', steps: [] },
      { name: 'factory / release', conclusion: 'failure', steps: [{ name: RATE_LIMIT_STEP, conclusion: 'failure' }] }],
    9: [{ name: 'factory / decide', conclusion: 'success', steps: [] },
      { name: 'factory / agent', conclusion: 'failure', steps: [{ name: 'Run anthropics/claude-code-action@v1', conclusion: 'failure' }] },
      { name: 'factory / release', conclusion: 'failure', steps: [{ name: RATE_LIMIT_STEP, conclusion: 'failure' }] }],
  };
  Object.assign(gh, { failedRuns: async () => runs, runJobs: async (id) => jobs[id], rerunFailed: async (id) => gh.calls.push(['rerun', id]) });
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet }).handle({ kind: 'tick', event: 'schedule', labels: [], fromOwner: false });
  assert.deepEqual(gh.calls.filter((c) => c[0] === 'rerun'), [['rerun', 6], ['rerun', 7]]);
});

// Issue #735: the agent job is one of agent-answer, agent-prepare, agent-build. None of them is ever started twice; a
// documents save stopped by GitHub after a good agent run is re-run (the agent's job is not: it succeeded).
test('the tick never re-runs a run whose agent job of any rights level failed, but re-runs a stopped documents save', async () => {
  const { RATE_LIMIT_STEP } = await import('../scripts/relay.mjs');
  const gh = fakeGh({ issues: [], prs: [] });
  const recent = new Date().toISOString();
  const stopped = (name) => ({ name, conclusion: 'failure', steps: [{ name: RATE_LIMIT_STEP, conclusion: 'failure' }] });
  const failed = (name) => ({ name, conclusion: 'failure', steps: [{ name: 'Run anthropics/claude-code-action', conclusion: 'failure' }] });
  const jobs = {
    1: [failed('factory / agent-answer'), stopped('factory / release')],
    2: [failed('factory / agent-prepare'), stopped('factory / docs-save'), stopped('factory / release')],
    3: [{ name: 'factory / agent-build', conclusion: 'cancelled', steps: [] }, stopped('factory / release')],
    4: [{ name: 'factory / agent-prepare', conclusion: 'success', steps: [] }, stopped('factory / docs-save')],
  };
  const runs = Object.keys(jobs).map((id) => ({ id: Number(id), run_attempt: 1, created_at: recent }));
  Object.assign(gh, { failedRuns: async () => runs, runJobs: async (id) => jobs[id], rerunFailed: async (id) => gh.calls.push(['rerun', id]) });
  await createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet }).handle({ kind: 'tick', event: 'schedule', labels: [], fromOwner: false });
  assert.deepEqual(gh.calls.filter((c) => c[0] === 'rerun'), [['rerun', 4]]);
});

// Issue #490, review: a merge GitHub answered with an outage (and that did not go through) is replayed by the tick,
// not turned into a blocked card asking the owner to say « réessaie ».
test('a merge stopped by a GitHub outage is passed on to be replayed, the card is not blocked', async () => {
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.building] }], prs: [{ number: 10, state: 'open', base: { ref: 'main' }, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.acceptance] }] });
  gh.merge = async () => { throw Object.assign(new Error('PUT /repos/r/pulls/10/merge -> 502 Bad Gateway'), { githubDown: true }); };
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet });
  await assert.rejects(relay.handle({ kind: 'pr', event: 'issue_comment', action: 'created', number: 10, labels: [], text: 'ok', fromOwner: true }), /502/);
  assert.ok(!gh.calls.some((c) => c[0] === 'add' && c.includes(L.blocked)));
});

test('an « ok » on a PR merged days ago does not start its delivery again', async () => {
  const old = new Date(Date.now() - 3 * 24 * 3600_000).toISOString();
  const gh = fakeGh({ issues: [{ number: 1, labels: [L.building] }], prs: [{ number: 10, open: false, state: 'closed', merged: true, merged_at: old, pull_request: { merged_at: old }, base: { ref: 'main' }, body: 'Closes #1', head: { sha: 'abc' }, labels: [L.acceptance] }] });
  const relay = createRelay({ gh, repo: 'r', config, env, fetchImpl: fetchOk([]), log: quiet });
  await relay.handle({ kind: 'pr', event: 'issue_comment', action: 'created', number: 10, labels: [], text: 'ok', fromOwner: true });
  assert.ok(!gh.calls.some((c) => c[0] === 'comment' && /fusionné ✅/.test(c[2])));
  assert.ok(!gh.calls.some((c) => c[0] === 'close'));
});

// ---- Issue #615: the factory's own update must not land on main right after a numbered version ----
// atlasnord, 2026-11-25: v0.20.0 tagged at 10:13:07 UTC on « Mise en production : #549, #550 » (31db394), then
// « chore(factory): sync skills and agent instructions » (adde823) pushed on main at 10:13:54 by the sync the very
// same relay run had started. The project only puts online a version that is the tip of main: it refused.
const behind = { content: Buffer.from(JSON.stringify({ fingerprint: 'old' })).toString('base64') };
const syncStarted = (gh) => gh.calls.some((c) => c[0] === 'dispatch' && c[1] === 'factory-sync.yml');
function releasedGh(t0) {
  const made = versionGh();
  const { gh } = made;
  const content = gh.getContent;
  gh.getContent = async (path, ref) => (path === '.factory/synced.json' ? behind : content(path, ref));
  const merge = gh.mergeBranches;
  gh.mergeBranches = async (base, ...rest) => { const res = await merge(base, ...rest); gh.branches[base] = res.sha; return res; };
  // What GitHub answers once the factory has tagged and published the version.
  gh.createRelease = async (tag) => { gh.calls.push(['release', tag]); gh.released = { tag_name: tag, published_at: new Date(t0).toISOString() }; };
  gh.latestRelease = async () => gh.released || null;
  gh.resolveCommit = async (ref) => (ref === gh.released?.tag_name ? { sha: 'p2' } : null);
  const stored = { suite: { state: 'pass', sha: 'p1' } };
  gh.getState = async (name) => stored[name] || null;
  gh.setState = async (name, value) => { if (value) stored[name] = value; else delete stored[name]; };
  const at = (t) => createRelay({ gh, repo: 'r', config: { ...config, production: 'approval' }, env, fetchImpl: fetchOk([]), now: () => t, log: quiet, sleep: async () => {} });
  return { gh, at, stored };
}
const T615 = Date.parse('2026-11-25T10:13:00Z');
const tick615 = { kind: 'tick', event: 'schedule', labels: [], fromOwner: false };
const releaseAt = (at, t) => at(t).handle({ kind: 'issue', event: 'issues', action: 'opened', number: 50, labels: [L.production], fromOwner: true });

test('a numbered « Mise en production » on a project behind the factory does not start the sync: the version stays the tip of main (#615)', async () => {
  const { gh, at, stored } = releasedGh(T615);
  await releaseAt(at, T615);
  assert.deepEqual(gh.calls.find((c) => c[0] === 'tag'), ['tag', 'v0.18.0', 'p2']);
  assert.equal(syncStarted(gh), false, 'no commit of the factory on main right after the tag');
  assert.equal(stored.sync, undefined, 'a held update is not a failed one: no retry counted, no alert later');
});

test('the held sync starts once main has moved past the version, or after the hold, never before (#615)', async () => {
  const H = 3600_000;
  for (const [what, after, move, expected] of [['one hour later, the version still the tip of main', H, false, false], ['main moved on (a release, a setting saved from the panel)', H, true, true], ['the hold is over', 6 * H + 60_000, false, true]]) {
    const { gh, at } = releasedGh(T615);
    await releaseAt(at, T615);
    gh.calls.length = 0;
    if (move) gh.branches.main = 'm3';
    await at(T615 + after).handle(tick615);
    assert.equal(syncStarted(gh), expected, what);
  }
});

test('a « Mise en production » without a version number holds nothing: the sync starts as before (#615)', async () => {
  const made = versionGh({ body: 'Demandé depuis le tableau de bord.' });
  made.gh.getContent = async (path) => (path === '.factory/synced.json' ? behind : null);
  made.gh.latestRelease = async () => null;
  await askRelease(made.relay);
  assert.equal(syncStarted(made.gh), true);
});

// Issue #661: the panel's « Mise en production » known by the hidden marker at the start of its body, its label set by
// the relay (whose token starts no workflow): no second `labeled` event, no « skipped » Factory run.
const PROD_MARK = '<!-- factory-production -->';
const askByMarker = (relay, fromOwner = true) => relay().handle({ kind: 'issue', event: 'issues', action: 'opened', number: 50, labels: [], fromOwner });

test('a « Mise en production » opened with no label but the marker first is released, and gets its label', async () => {
  const awaiting = [{ number: 11, title: 'X', state: 'closed', labels: [L.awaitingProd], merged_at: '2026-11-08T10:00:00Z' }];
  const { gh, relay } = prodGh({ awaiting, branches: { main: 'a2', production: 'm0' }, issues: [{ number: 50, labels: [], body: `${PROD_MARK}\nDemandé depuis le tableau de bord.\n\nVersion : 1.0.0\n\n- X (#11)` }] });
  const { action } = await askByMarker(relay);
  assert.equal(action.type, 'release');
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 50 && c.includes(L.production)), 'label set by the relay');
  assert.deepEqual(gh.calls.find((c) => c[0] === 'updateRef'), ['updateRef', 'production', 'a2']);
});

test('the marker after leading spaces counts; the label already there is not added twice', async () => {
  const { gh, relay } = prodGh({ branches: { main: 'a2', production: 'a2' }, issues: [{ number: 50, labels: [L.production], body: `  \n${PROD_MARK}\nDemandé` }] });
  const { action } = await relay().handle({ kind: 'issue', event: 'issues', action: 'opened', number: 50, labels: [L.production], fromOwner: true });
  assert.equal(action.type, 'release');
  assert.ok(!gh.calls.some((c) => c[0] === 'add' && c[1] === 50 && c.includes(L.production)));
  const spaced = prodGh({ branches: { main: 'a2', production: 'a2' }, issues: [{ number: 50, labels: [], body: `  \n${PROD_MARK}\nDemandé` }] });
  assert.equal((await askByMarker(spaced.relay)).action.type, 'release');
});

test('the marker quoted in the middle of a request, or a request from someone else, starts no release', async () => {
  const awaiting = [{ number: 11, title: 'X', state: 'closed', labels: [L.awaitingProd], merged_at: '2026-11-08T10:00:00Z' }];
  const middle = prodGh({ awaiting, branches: { main: 'a2', production: 'm0' }, issues: [{ number: 50, labels: [], body: `Le bouton écrit ${PROD_MARK} dans la demande.` }] });
  const quoted = await askByMarker(middle.relay);
  assert.notEqual(quoted.action.type, 'release');
  assert.ok(!middle.gh.calls.some((c) => c[0] === 'updateRef' || (c[0] === 'add' && c.includes(L.production))));
  const other = prodGh({ awaiting, branches: { main: 'a2', production: 'm0' }, issues: [{ number: 50, labels: [], body: `${PROD_MARK}\nDemandé` }] });
  const stranger = await askByMarker(other.relay, false);
  assert.equal(stranger.action.type, 'ignore');
  assert.ok(!other.gh.calls.some((c) => c[0] === 'updateRef' || (c[0] === 'add' && c.includes(L.production))));
});

// Issue #732: the framing form puts its label for any author. Only the owner's (or the factory's) framing card holds
// the automatic cards back; an outsider's issue with that label changes nothing.
const outsiderFraming = { number: 2, labels: [L.project], user: { login: 'stranger' }, author_association: 'NONE' };
test('an outsider\'s issue labelled as framing does not hold back the stack, delivery and version tag cards', async () => {
  const worlds = {
    stack: stackWorld({ issues: [outsiderFraming] }).gh,
    delivery: deliveryWorld({ issues: [outsiderFraming] }).gh,
  };
  for (const [name, gh] of Object.entries(worlds)) {
    await guardTick(gh, []);
    assert.ok(gh.calls.some((c) => c[0] === 'create'), name);
  }
  const tag = tagWorld({ html: '<html></html>', issues: [outsiderFraming] });
  await tag.tick();
  assert.ok(tag.gh.calls.some((c) => c[0] === 'create'), 'version tag');
  // The owner's own framing card still holds them.
  const mine = { ...outsiderFraming, user: { login: 'r' }, author_association: 'OWNER' };
  const held = stackWorld({ issues: [mine] }).gh;
  await guardTick(held, []);
  assert.ok(!held.calls.some((c) => c[0] === 'create'), 'owner framing');
});

// Review #865: at the captures' « ok », green checks are the factory's own (its factory-checked note on this head),
// never any check run that happens to be called « checks » (a project's own CI job).
test('a project check run named checks is not the factory green checks at the captures « ok »', async () => {
  const gh = fakeGh({
    issues: [{ number: 50, labels: [L.visualReview], pull_request: {} }],
    prs: [{ number: 50, state: 'open', mergeable_state: 'clean', body: 'Closes #49', head: { sha: 'h1', ref: 'claude/issue-49-x' }, labels: [L.visualReview] }],
  });
  gh.checkRuns = async () => [{ name: 'checks', status: 'completed', conclusion: 'success', started_at: minutesAgo(2), completed_at: minutesAgo(1) }];
  const relay = createRelay({ gh, repo: 'o/r', config: { ...config, stages: { ...config.stages, checks: true } }, env, fetchImpl: fetchOk([]), now: () => NOW, log: quiet });
  await relay.handle({ kind: 'pr', event: 'issue_comment', action: 'created', number: 50, labels: [L.visualReview], text: 'ok', fromOwner: true });
  assert.ok(!gh.calls.some((c) => c[0] === 'merge'), 'merged without the factory checks');
  assert.ok(gh.calls.some((c) => c[0] === 'add' && c[1] === 50 && String(c[2]).includes(L.checks)), JSON.stringify(gh.calls));
});

// Issue #875: the release cuts the changelog in one commit just before deploying. That commit alone, on top of the
// commit where the full suite is green, does not make the deploy command replay its tests; any other change does.
test('a release whose only change since the green suite is the factory changelog cut does not replay the tests', async () => {
  const cut = [{ filename: 'CHANGELOG.md', status: 'modified' }, { filename: 'changelog.d/12.md', status: 'removed' }];
  const cases = [
    [cut, 'ahead', 'm2'],
    [[{ filename: 'docs/CHANGELOG.md', status: 'modified' }, { filename: 'docs/changelog.d/12.md', status: 'removed' }], 'ahead', 'm2'],
    [[...cut, { filename: 'src/app.js', status: 'modified' }], 'ahead', undefined],
    [[{ filename: 'CHANGELOG.md', status: 'modified' }, { filename: 'changelog.d/12.md', status: 'added' }], 'ahead', undefined],
    [[{ filename: 'changelog.d/run.mjs', status: 'removed' }], 'ahead', undefined],
    [[{ filename: 'changelog.d/x/12.md', status: 'removed' }], 'ahead', undefined],
    [cut, 'diverged', undefined],
    [[], 'ahead', undefined],
    [[{ filename: 'changelog.d/12.md', status: 'renamed' }], 'ahead', undefined],
    [Array.from({ length: 300 }, (_, i) => ({ filename: `changelog.d/${i}.md`, status: 'removed' })), 'ahead', undefined],
  ];
  for (const [files, status, tested] of cases) {
    const awaiting = [{ number: 11, title: 'A', state: 'closed', labels: [L.awaitingProd], merged_at: '2026-11-08T10:00:00Z' }];
    const { gh } = prodGh({ awaiting, branches: { main: 'm2', production: 'm0' }, issues: [{ number: 50, labels: [L.production] }] });
    gh.suite = { state: 'pass', sha: 'm1' };
    gh.compare = async (base, head) => (base === 'm1' && head === 'm2' ? { status, files } : null);
    const r = createRelay({ gh, repo: 'r', config: { ...config, stages: { ...config.stages, checks: false }, production: 'approval', commands: { deploy: './deploy.sh' } }, env, fetchImpl: fetchOk([]), log: quiet, sleep: async () => {} });
    await r.handle({ kind: 'issue', event: 'issues', action: 'opened', number: 50, labels: [L.production], fromOwner: true });
    const what = JSON.stringify({ files, status });
    assert.equal(JSON.parse(r.outputs.deploy).tested, tested, what);
    const said = gh.calls.filter((c) => c[0] === 'comment' && c[1] === 50).map((c) => c[2]).join('\n');
    if (tested) assert.match(said, /non rejoués/, what);
    else assert.match(said, /autre version/, what);
  }
});

test('a release whose changelog check fails at GitHub replays the tests', async () => {
  const awaiting = [{ number: 11, title: 'A', state: 'closed', labels: [L.awaitingProd], merged_at: '2026-11-08T10:00:00Z' }];
  const { gh } = prodGh({ awaiting, branches: { main: 'm2', production: 'm0' }, issues: [{ number: 50, labels: [L.production] }] });
  gh.suite = { state: 'pass', sha: 'm1' };
  gh.compare = async () => { throw new Error('GitHub 502'); };
  const r = createRelay({ gh, repo: 'r', config: { ...config, stages: { ...config.stages, checks: false }, production: 'approval', commands: { deploy: './deploy.sh' } }, env, fetchImpl: fetchOk([]), log: quiet, sleep: async () => {} });
  await r.handle({ kind: 'issue', event: 'issues', action: 'opened', number: 50, labels: [L.production], fromOwner: true });
  assert.equal(JSON.parse(r.outputs.deploy).tested, undefined);
});
