// Issue #738, panel side: on an organisation's project, a member or collaborator who can only read is shown as an
// external person. The answers of GitHub's permission question are kept five minutes, never across a logout.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writerMemo, WRITERS_TTL_MS } from '../panel/lib.mjs';
import { fromOwnerOrFactory, ideaItems } from '../panel/lib.mjs';
import { fromStranger } from '../panel/chat.mjs';
import { bugsOpened } from '../panel/quality.mjs';
import { slimRepo } from '../panel/projects.mjs';
import { files, fn, resets } from './panel-source.mjs';

const counter = (answer = true) => {
  const asked = [];
  const ask = async (repo, login) => { asked.push(`${repo} ${login}`); return typeof answer === 'function' ? answer(repo, login) : answer; };
  return { asked, ask };
};

test('writerMemo asks once per person and project within five minutes, again after', async () => {
  let t = 1_000;
  const { asked, ask } = counter(true);
  const memo = writerMemo({ ask, now: () => t });
  assert.equal(await memo.isWriter('acme/app', 'Bob', false), true);
  assert.equal(await memo.isWriter('acme/app', 'bob', false), true);
  assert.equal(asked.length, 1);
  await memo.isWriter('acme/other', 'bob', false);
  assert.equal(asked.length, 2, 'another project asks again');
  t += WRITERS_TTL_MS + 1;
  await memo.isWriter('acme/app', 'bob', false);
  assert.equal(asked.length, 3, 'an answer older than five minutes is asked again');
  assert.equal(WRITERS_TTL_MS, 5 * 60_000);
});

test('writerMemo shares one question between two reads at the same time', async () => {
  const { asked, ask } = counter(false);
  const memo = writerMemo({ ask });
  const [a, b] = await Promise.all([memo.isWriter('o/r', 'x', false), memo.isWriter('o/r', 'x', false)]);
  assert.deepEqual([a, b], [false, false]);
  assert.equal(asked.length, 1);
});

test('writerMemo never asks for a personal project', async () => {
  const { asked, ask } = counter(false);
  const memo = writerMemo({ ask });
  assert.equal(await memo.isWriter('o/r', 'bob', true), true);
  assert.equal(asked.length, 0);
});

test('writerMemo never trusts on a failure and does not keep it', async () => {
  let fail = true;
  const { asked, ask } = counter(() => { if (fail) { fail = false; throw new Error('down'); } return true; });
  const memo = writerMemo({ ask });
  assert.equal(await memo.isWriter('o/r', 'bob', false), false);
  assert.equal(await memo.isWriter('o/r', 'bob', false), true);
  assert.equal(asked.length, 2);
});

test('writerMemo.clear forgets every answer', async () => {
  const { asked, ask } = counter(true);
  const memo = writerMemo({ ask });
  await memo.isWriter('o/r', 'bob', false);
  memo.clear();
  await memo.isWriter('o/r', 'bob', false);
  assert.equal(asked.length, 2);
});

test("a read-only member's message is shown as an external person's and his bug is not counted", () => {
  const user = { login: 'reader', type: 'User' };
  const message = { user, author_association: 'READ_ONLY', body: 'Bonjour' };
  assert.equal(fromStranger(message), true);
  assert.equal(fromOwnerOrFactory(message), false);
  const bug = { number: 4, user, author_association: 'READ_ONLY', labels: ['factory:bug'], body: 'Panne', created_at: '2026-12-01T00:00:00Z' };
  assert.equal(bugsOpened([bug]).length, 0);
  assert.equal(bugsOpened([{ ...bug, author_association: 'MEMBER' }]).length, 1);
  const idea = { number: 5, user, author_association: 'READ_ONLY', labels: ['factory:feature'], body: 'Idée\n<!-- factory-agent -->' };
  assert.equal(ideaItems([idea]).length, 0);
});

test("every read of the panel asks GitHub who can write before trust is looked at", () => {
  const github = files['github.mjs'];
  const guard = github.match(/export async function guardRead\([^]*?\n\}\n/)?.[0] || '';
  assert.match(guard, /await writersOnly\(/);
  assert.match(fn('api'), /await guardRead\(path, /);
  const cached = fn('cachedGet');
  assert.match(cached, /await guardRead\(path, /);
  assert.match(cached, /status === 304[^]*?guardRead\(path, hit\.raw\)/, 'a 304 is checked again');
  const chat = fn('chatGet');
  assert.match(chat, /await guardRead\(path, /);
  assert.match(chat, /status === 304[^]*?guardRead\(path, hit\.raw\)/, 'a 304 is checked again');
  assert.ok(resets.some((r) => r.includes('writers.clear()') && github.includes(r)), 'the memo is cleared at logout');
  assert.match(fn('askWriter'), /fetch\(API \+ /, 'the token only goes to the API');
});

test('the remembered project list keeps who owns each project', () => {
  assert.deepEqual(slimRepo({ full_name: 'acme/app', owner: { login: 'acme', type: 'Organization', avatar_url: 'x' } }).owner, { login: 'acme', type: 'Organization' });
});
