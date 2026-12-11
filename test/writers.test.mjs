// Issue #738: on an organisation's project, a member or collaborator counts only when GitHub says they can write.
// The agent's side: the rule in agent/scripts/specs.mjs, and writers.mjs, the filter its issue lists are piped into.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canWrite, READ_ONLY, trusted, writerCheck, writersOnly } from '../agent/scripts/specs.mjs';
import { main } from '../agent/scripts/writers.mjs';

const ANSWERS = {
  reader: { permission: 'read', role_name: 'read' },
  triager: { permission: 'read', role_name: 'triage' },
  writer: { permission: 'write', role_name: 'write' },
  keeper: { permission: 'write', role_name: 'maintain' },
  boss: { permission: 'admin', role_name: 'admin' },
  custom: { permission: 'write', role_name: 'release-manager' },
};
const ORG = { full_name: 'acme/app', private: false, owner: { login: 'acme', type: 'Organization' } };
const perm = (login) => `repos/acme/app/collaborators/${login}/permission`;

// A fake `gh api <path>`: the answers by path, every call recorded; a missing path or an Error answer throws.
const fakeGh = (answers) => {
  const calls = [];
  const gh = (path) => {
    calls.push(path);
    if (!(path in answers) || answers[path] instanceof Error) throw answers[path] || new Error(`HTTP 404 for ${path}`);
    return answers[path];
  };
  return { gh, calls };
};
const orgAnswers = (repo = ORG) => ({ 'repos/acme/app': repo, ...Object.fromEntries(Object.entries(ANSWERS).map(([l, a]) => [perm(l), a])) });
const comment = (login, assoc, extra = {}) => ({ id: 1, user: { login, type: 'User' }, author_association: assoc, body: 'ok', ...extra });

test("the agent's rule says the same as the relay's", async (t) => {
  const expected = { reader: false, triager: false, writer: true, keeper: true, boss: true, custom: true };
  for (const [login, answer] of Object.entries(ANSWERS)) assert.equal(canWrite(answer), expected[login], login);
  for (const nothing of [null, undefined, {}, { permission: 'none' }, { role_name: 'triage' }]) assert.equal(canWrite(nothing), false);
  const relay = await import('../scripts/lib/trust.mjs');
  if (typeof relay.canWrite !== 'function') { t.skip('canWrite of scripts/lib/trust.mjs not there yet (task 1 of #738)'); return; }
  for (const answer of [...Object.values(ANSWERS), null, {}, { permission: 'none' }]) {
    assert.equal(canWrite(answer), relay.canWrite(answer), JSON.stringify(answer));
  }
});

test('writerCheck asks once per person, nothing on a personal project, and never trusts a failure', () => {
  const { gh, calls } = fakeGh(orgAnswers());
  const check = writerCheck(gh, 'acme/app');
  assert.equal(calls.length, 0, 'nothing is read before the first question');
  for (const login of ['reader', 'triager']) assert.equal(check(login), false, login);
  for (const login of ['writer', 'keeper', 'boss', 'custom']) assert.equal(check(login), true, login);
  assert.equal(check('Reader'), false);
  assert.equal(calls.filter((p) => p === 'repos/acme/app').length, 1);
  assert.equal(calls.filter((p) => p === perm('reader')).length, 1, 'one question per person');
  assert.equal(check('ghost'), false, 'not a collaborator (404)');

  const broken = fakeGh({ ...orgAnswers(), [perm('boss')]: new Error('HTTP 503') });
  assert.equal(writerCheck(broken.gh, 'acme/app')('boss'), false);

  const noRepo = fakeGh({ ...orgAnswers(), 'repos/acme/app': new Error('HTTP 404') });
  assert.equal(writerCheck(noRepo.gh, 'acme/app')('boss'), true, 'a failed repository read counts as an organisation');
  assert.ok(noRepo.calls.includes(perm('boss')));
  assert.equal(writerCheck(fakeGh({ 'repos/acme/app': new Error('HTTP 404') }).gh, 'acme/app')('boss'), false);

  const personal = fakeGh({ 'repos/acme/app': { ...ORG, owner: { login: 'acme', type: 'User' } } });
  const mine = writerCheck(personal.gh, 'acme/app');
  assert.equal(mine('carol'), true);
  assert.equal(mine('dave'), true);
  assert.deepEqual(personal.calls, ['repos/acme/app']);

  const given = fakeGh({});
  assert.equal(writerCheck(given.gh, 'acme/app', { project: { owner: { type: 'User' } } })('carol'), true);
  assert.deepEqual(given.calls, [], 'a project already read is not read again');
});

test('writersOnly turns a read-only member into an outsider for trusted()', () => {
  const { gh, calls } = fakeGh(orgAnswers());
  const check = writerCheck(gh, 'acme/app');
  const reader = comment('reader', 'MEMBER');
  const seen = writersOnly(reader, 'acme', check);
  assert.equal(seen.author_association, READ_ONLY);
  assert.equal(trusted(seen, 'acme'), false);
  assert.equal(reader.author_association, 'MEMBER', 'never mutated');
  const boss = comment('boss', 'COLLABORATOR');
  assert.equal(writersOnly(boss, 'acme', check), boss);
  const asked = calls.length;
  const same = [comment('Acme', 'MEMBER'), comment('github-actions[bot]', 'NONE'), comment('claude[bot]', 'MEMBER', { user: { login: 'claude[bot]', type: 'Bot' } }),
    comment('vercel', 'COLLABORATOR', { user: { login: 'vercel', type: 'Bot' } }), comment('someone', 'OWNER'), comment('mallory', 'NONE'), comment('', 'MEMBER', { user: null })];
  for (const c of same) assert.equal(writersOnly(c, 'acme', check), c, c.user?.login);
  assert.equal(writersOnly(same, 'acme', check), same, 'a list with nothing to change comes back as is');
  assert.equal(calls.length, asked, 'owner, bots, OWNER and outsiders are never asked about');
  const list = writersOnly([boss, reader], 'acme', check);
  assert.equal(list[0], boss);
  assert.equal(list[1].author_association, READ_ONLY);
});

test('writers.mjs keeps only the lines of people who can write', () => {
  const { gh } = fakeGh(orgAnswers());
  const res = main(['--repo', 'acme/app'], { stdin: 'acme #1 A\nreader #2 B\nboss #3 C\n\ngithub-actions[bot] #4 D\n', gh, remote: () => { throw new Error('no'); } });
  assert.equal(res.code, 0);
  assert.equal(res.out.replace(/\n$/, ''), '#1 A\n#3 C\n#4 D');

  const origin = fakeGh(orgAnswers());
  const fromRemote = main([], { stdin: 'triager #2 B\nkeeper #5 E\n', gh: origin.gh, remote: () => 'git@github.com:acme/app.git' });
  assert.equal(fromRemote.code, 0);
  assert.equal(fromRemote.out.replace(/\n$/, ''), '#5 E');

  const lost = main([], { stdin: 'acme #1 A\n', gh, remote: () => { throw new Error('not a git repository'); } });
  assert.equal(lost.code, 1);
  assert.equal(lost.out, '');
  assert.match(lost.err, /writers\.mjs/);
  for (const args of [['--repo'], ['--repo', 'nope'], ['extra']]) assert.equal(main(args, { stdin: '', gh }).code, 1, args.join(' '));
});

test('writers.mjs reads a login whatever its case, as GitHub does', () => {
  // GitHub logins are not case-sensitive: the permission question answers for « BOSS » as for « boss ».
  const { gh, calls } = fakeGh(orgAnswers());
  const insensitive = (path) => gh(path.replace(/collaborators\/([^/]+)\//, (m, l) => `collaborators/${l.toLowerCase()}/`));
  const res = main(['--repo', 'acme/app'], { stdin: 'ACME #1 A\nReader #2 B\nBOSS #3 C\nGitHub-Actions[bot] #4 D\nClaude[BOT] #5 E\nTRIAGER #6 F\n', gh: insensitive });
  assert.equal(res.code, 0);
  assert.equal(res.out.replace(/\n$/, ''), '#1 A\n#3 C\n#4 D\n#5 E');
  assert.ok(!calls.some((p) => /acme\/permission|bot/i.test(p)), 'the owner and the bots are never asked about');
});

test('writers.mjs never lets a kept line print a line break of its own', () => {
  // A title can hold a carriage return or a Unicode line or paragraph separator: printed as is, the reader would see a
  // second line, made to look like someone else's. Only « \n » separates lines; the others become spaces.
  const { gh } = fakeGh(orgAnswers());
  const res = main(['--repo', 'acme/app'], { stdin: 'boss #3 C\racme #9 forged\u2028#10 x\u2029#11 y\r\nreader #2 B\n', gh });
  assert.equal(res.code, 0);
  assert.equal(res.out.replace(/\n$/, ''), '#3 C acme #9 forged #10 x #11 y');
  assert.doesNotMatch(res.out, /[\r\u2028\u2029]/);
});
