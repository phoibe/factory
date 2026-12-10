// Issue #738, task 4: the agent's scripts that look for a factory marker in comments (« Dernier lancement », the
// hand-back, the spec, the upstream proof) read the comments through the write permission check first. On an
// organisation's project, a member who can only read is an outsider: his markers never count.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beat, SESSION_MARKER } from '../agent/scripts/alive.mjs';
import { noteCard } from '../agent/scripts/plan-limit.mjs';
import { releaseRun } from '../agent/scripts/release.mjs';
import { READ_ONLY, saveSpec, writerCheck, DIR } from '../agent/scripts/specs.mjs';
import { trustedComments } from '../agent/scripts/journal-check.mjs';

const REPO = 'acme/app';
const ORG = { full_name: REPO, private: false, owner: { login: 'acme', type: 'Organization' } };
const PERMS = { reader: { permission: 'read', role_name: 'read' }, boss: { permission: 'admin', role_name: 'admin' } };
const permPath = (login) => `repos/${REPO}/collaborators/${login}/permission`;
const byPath = (path) => {
  if (path === `repos/${REPO}`) return ORG;
  const m = /^repos\/acme\/app\/collaborators\/([^/]+)\/permission$/.exec(path);
  if (m) { if (PERMS[m[1]]) return PERMS[m[1]]; throw new Error('HTTP 404'); }
  return undefined;
};
const by = (login, body, extra = {}) => ({ id: login === 'reader' ? 11 : 22, user: { login, type: 'User' }, author_association: 'MEMBER', body, ...extra });

// A fake `gh api …` (argument style, as alive, plan-limit and release call it): comments of each card, every call kept.
function argsGh({ comments = {}, events = {}, labels = {} }) {
  const calls = [];
  const gh = (args) => {
    calls.push(args);
    const path = args.find((a) => /^repos\//.test(a));
    if (args.includes('PATCH') || args.includes('POST') || args.includes('DELETE')) return '{}';
    const known = byPath(path);
    if (known !== undefined) return JSON.stringify(known);
    let m = /issues\/(\d+)\/(comments|events)(\?|$)/.exec(path);
    if (m) {
      const page = Number(/[?&]page=(\d+)/.exec(path)?.[1] || 1);
      return JSON.stringify(page === 1 ? ((m[2] === 'comments' ? comments : events)[m[1]] || []) : []);
    }
    m = /issues\/(\d+)$/.exec(path);
    if (m) return JSON.stringify({ number: Number(m[1]), labels: (labels[m[1]] || []).map((name) => ({ name })) });
    if (/\/pulls\?/.test(path)) return '[]';
    throw new Error(`unexpected ${args.join(' ')}`);
  };
  const patched = () => calls.filter((a) => a.includes('PATCH')).map((a) => Number(/comments\/(\d+)$/.exec(a.find((x) => /^repos\//.test(x)))[1]));
  const posted = () => calls.filter((a) => a.includes('POST')).length;
  return { gh, calls, patched, posted };
}

test("a read-only member's « Dernier lancement » comment is never updated", () => {
  const iso = '2026-12-10T10:00:00Z';
  const reader = argsGh({ comments: { 5: [by('reader', SESSION_MARKER)] } });
  beat({ repo: REPO, issue: 5, iso }, reader.gh);
  assert.deepEqual(reader.patched(), []);
  const boss = argsGh({ comments: { 5: [by('boss', SESSION_MARKER)] } });
  beat({ repo: REPO, issue: 5, iso }, boss.gh);
  assert.deepEqual(boss.patched(), [22]);

  const noteReader = argsGh({ comments: { 5: [by('reader', SESSION_MARKER)] } });
  noteCard(noteReader.gh, REPO, 5, '<!-- factory-plan-limit x -->');
  assert.deepEqual(noteReader.patched(), []);
  assert.equal(noteReader.posted(), 1, 'the agent posts its own comment instead');
  const noteBoss = argsGh({ comments: { 5: [by('boss', SESSION_MARKER)] } });
  noteCard(noteBoss.gh, REPO, 5, '<!-- factory-plan-limit x -->');
  assert.deepEqual(noteBoss.patched(), [22]);
  assert.equal(noteBoss.posted(), 0);
});

test("a read-only member's marker never ends the run", () => {
  const lock = { event: 'labeled', label: { name: 'factory:running' }, created_at: '2026-12-02T10:00:00Z' };
  const run = { repo: REPO, stage: 'build', issue: 5, pr: null };
  const card = (login) => argsGh({
    events: { 5: [lock] },
    labels: { 5: ['factory:feature', 'factory:blocked', 'factory:running'] },
    comments: { 5: [by(login, '<!-- factory-upstream stage=grilling -->', { created_at: '2026-12-02T10:05:00Z' })] },
  });
  const reader = card('reader');
  assert.deepEqual(releaseRun(run, reader.gh), [], 'the lock stays');
  const boss = card('boss');
  assert.deepEqual(releaseRun(run, boss.gh), [5]);
});

test("a read-only member's spec is never saved", async () => {
  const SPEC = '<!-- factory-spec -->\n## Spec (version 1)\nLe contenu.';
  const asyncGh = (login) => async (path) => (path.endsWith('/comments')
    ? [by(login, SPEC, { created_at: '2026-12-01T10:00:00Z' })]
    : { title: 'Une demande', labels: [] });
  const check = () => writerCheck(byPath, REPO);
  const dir = mkdtempSync(join(tmpdir(), 'writers-markers-'));
  await assert.rejects(saveSpec({ dir, repo: REPO, n: 5, gh: asyncGh('reader'), check: check() }), /aucune spec validée/);
  const file = await saveSpec({ dir, repo: REPO, n: 5, gh: asyncGh('boss'), check: check() });
  assert.ok(readdirSync(join(dir, DIR)).some((f) => file.endsWith(f) && f.startsWith('5-')));
});

test('the upstream proof reads comments through the permission check', () => {
  const calls = [];
  const gh = (path) => {
    calls.push(path);
    if (path === `repos/${REPO}/issues/5/comments`) return [by('reader', 'x'), by('boss', 'y'), by('acme', 'z', { author_association: 'OWNER' })];
    const known = byPath(path);
    if (known === undefined) throw new Error(`unexpected ${path}`);
    return known;
  };
  const list = trustedComments(REPO, 5, gh);
  assert.equal(list.find((c) => c.user.login === 'reader').author_association, READ_ONLY);
  assert.equal(list.find((c) => c.user.login === 'boss').author_association, 'MEMBER');
  assert.equal(list.find((c) => c.user.login === 'acme').author_association, 'OWNER');
  assert.ok(calls.includes(permPath('reader')));
});
