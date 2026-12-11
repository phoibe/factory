import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLUMNS, doneItems, doneView, olderNote, doneAgo, columnFor, waitsForOwner, boardItems, toggleSkill, setPath, toBase64, fromBase64, tokenCreateUrl, sessionKeys, previewFrom, focusComment, projectCandidates, sessionFrom, aliveFrom, phaseFrom, issuesUrl, chatServerUrl, chatServerAddress, allPages, mergeConfig, openIssueCount, issuesLinkText, stableView, versioned } from '../panel/lib.mjs';

test('columnFor picks the most urgent state', () => {
  assert.equal(columnFor(['factory:feature', 'factory:grilling']), 'grilling');
  assert.equal(columnFor(['factory:building', 'factory:blocked']), 'blocked');
  assert.equal(columnFor(['factory:fixing']), 'checks');
  assert.equal(columnFor(['bug']), null);
});

// Issue #811: a PR left with an agent's stage (fixing, building…) but blocked waits for the owner.
test('a blocked card waits for the owner whatever agent stage is still noted on it', () => {
  for (const stage of ['factory:fixing', 'factory:building', 'factory:checks']) {
    assert.equal(columnFor(['factory:blocked', stage]), 'blocked');
    assert.equal(waitsForOwner(['factory:blocked', stage]), true);
  }
});

test('waitsForOwner is false while an agent runs', () => {
  assert.equal(waitsForOwner(['factory:spec-review']), true);
  assert.equal(waitsForOwner(['factory:spec-review', 'factory:running']), false);
  assert.equal(waitsForOwner(['factory:building']), false);
});

test('an issue with an open PR in a later state shows once', () => {
  const items = [
    { number: 1, labels: ['factory:feature', 'factory:building'] },
    { number: 9, labels: ['factory:acceptance'], pull_request: {}, body: 'Closes #1' },
    { number: 2, labels: ['factory:feature', 'factory:grilling'] },
  ];
  assert.deepEqual(boardItems(items).map((i) => [i.number, i.column]), [[9, 'acceptance'], [2, 'grilling']]);
});

test('toggleSkill and setPath do not mutate the input', () => {
  const cfg = { maxParallel: 2, stages: { grilling: true }, skills: { sp: { enabled: true, skills: { tdd: true } } } };
  assert.equal(toggleSkill(cfg, 'sp', 'tdd', false).skills.sp.skills.tdd, false);
  assert.equal(setPath(cfg, 'stages.grilling', false).stages.grilling, false);
  assert.equal(cfg.stages.grilling, true);
});

test('base64 round-trips accents', () => {
  assert.equal(fromBase64(toBase64('Règles é ✅')), 'Règles é ✅');
});

test('the token creation link: one year on a computer, 90 days and its own dated name on a phone', () => {
  const today = new Date('2026-12-09T10:00:00Z');
  const computer = new URL(tokenCreateUrl(false, today));
  const phone = new URL(tokenCreateUrl(true, today));
  for (const u of [computer, phone]) assert.equal(u.origin + u.pathname, 'https://github.com/settings/personal-access-tokens/new');
  assert.equal(computer.searchParams.get('name'), 'factory panneau');
  assert.equal(computer.searchParams.get('expires_in'), '365');
  assert.equal(phone.searchParams.get('expires_in'), '90');
  assert.match(phone.searchParams.get('name'), /téléphone/);
  assert.ok(phone.searchParams.get('name').endsWith('2026-12-09'), phone.searchParams.get('name'));
  const rights = (u) => Object.fromEntries([...u.searchParams].filter(([k]) => k !== 'name' && k !== 'expires_in'));
  assert.deepEqual(rights(phone), rights(computer));
  // Issue #737: the rights to read the chat server's key in the `github-pages` environment and write its secret.
  assert.deepEqual(rights(computer), { contents: 'write', issues: 'write', pull_requests: 'write', actions: 'write', workflows: 'write', environments: 'write', secrets: 'write' });
});

test('logging out keeps the phone mark', () => {
  assert.deepEqual(sessionKeys(['factory.token', 'factory.phone', 'factory.advanced', 'factory.project']), ['factory.token', 'factory.project']);
});

test('previewFrom finds the latest preview link of a PR', () => {
  const vercel = (url) => ({ user: { login: 'vercel[bot]' }, body: `| habitudes | ✅ Ready ([Inspect](https://vercel.com/x)) | [Visit Preview](${url}) |` });
  assert.equal(previewFrom([vercel('https://a.vercel.app'), vercel('https://b.vercel.app')]), 'https://b.vercel.app');
  assert.equal(previewFrom([{ user: { login: 'phoibe' }, author_association: 'OWNER', body: 'Tu peux tester la nouvelle version ici : https://c.vercel.app\n\nVérifie' }]), 'https://c.vercel.app');
  assert.equal(previewFrom([{ user: { login: 'phoibe' }, body: '[Preview](https://evil.example)' }]), null);
  assert.equal(previewFrom([]), null);
});

test('focusComment opens the card on the latest message from a person or the agent, not a bot', () => {
  const c = (login, id, type = 'User') => ({ user: { login, type }, html_url: `https://github.com/o/r/issues/1#issuecomment-${id}` });
  assert.equal(focusComment([c('phoibe', 1), c('phoibe', 2), c('vercel[bot]', 3, 'Bot'), c('github-actions[bot]', 4, 'Bot')]), 'https://github.com/o/r/issues/1#issuecomment-2');
  assert.equal(focusComment([c('vercel[bot]', 3, 'Bot')]), null);
  assert.equal(focusComment([]), null);
});

test('issuesUrl points to the full list of open issues of the project', () => {
  assert.equal(issuesUrl('https://github.com/phoibe/habitudes'), 'https://github.com/phoibe/habitudes/issues');
  assert.equal(issuesUrl('https://github.com/phoibe/habitudes/'), 'https://github.com/phoibe/habitudes/issues');
});

test('projectCandidates skips archived repositories and templates', () => {
  const repos = [{ name: 'habitudes' }, { name: 'factory-template', is_template: true }, { name: 'old', archived: true }, { name: 'factory' }];
  assert.deepEqual(projectCandidates(repos).map((r) => r.name), ['habitudes', 'factory']);
});

test('sessionFrom reads the link to the agent session from the factory comment', () => {
  const note = { user: { login: 'github-actions[bot]' }, body: "<!-- factory-session -->\n<!-- factory-agent -->\nDernier lancement de l'agent : **Construction**, à 14:05. [Voir ce qu'il fait](https://claude.ai/code/session_01ABC)" };
  assert.equal(sessionFrom([{ body: 'ok' }, note]), 'https://claude.ai/code/session_01ABC');
  assert.equal(sessionFrom([{ body: 'ok' }]), null);
});

const pr = (number, merged_at, body = `Closes #${number - 100}`, title = `T${number}`) => ({ number, merged_at, body, title, html_url: `https://github.com/o/r/pull/${number}` });

test('« Terminé » is the last column and needs nothing from the owner', () => {
  assert.deepEqual(COLUMNS.at(-1), { id: 'done', title: 'Terminé' });
  assert.equal(columnFor(['factory:feature']), null);
});

test('doneItems keeps merged requests only, newest first, and opens the original issue', () => {
  const out = doneItems([
    pr(110, '2026-11-01T10:00:00Z'),
    pr(111, null), // closed without a merge
    pr(112, '2026-11-03T10:00:00Z', 'no link to a request'),
    pr(113, '2026-11-02T10:00:00Z', 'Résumé\n\nFixes #7'),
  ]);
  assert.deepEqual(out.map((d) => d.number), [113, 110]);
  assert.equal(out[0].issue, 7);
  assert.equal(out[0].url, 'https://github.com/o/r/issues/7');
});

test('doneItems keeps every merged request, newest first', () => {
  const pulls = Array.from({ length: 14 }, (_, i) => pr(200 + i, new Date(Date.UTC(2025, 0, 1 + i)).toISOString()));
  const out = doneItems(pulls);
  assert.equal(out.length, 14);
  assert.equal(out[0].number, 213);
  assert.deepEqual(doneItems(null), []);
});

// Issue #203: a request the agent closed by itself shows in « Terminé » with its reason.
test('doneItems adds agent-closed requests with their reason, newest first with merged ones', () => {
  const closedIssue = (number, closedAt, label, extra = {}) => ({ number, title: `Demande ${number}`, closed_at: closedAt, html_url: `https://github.com/o/r/issues/${number}`, labels: [{ name: 'factory:feature' }, ...(label ? [{ name: label }] : [])], ...extra });
  const out = doneItems([pr(110, '2026-11-02T10:00:00Z')], [
    closedIssue(5, '2026-11-03T10:00:00Z', 'factory:already-done'),
    closedIssue(6, '2026-11-01T10:00:00Z', 'factory:duplicate'),
    closedIssue(7, '2026-11-04T10:00:00Z', 'factory:obsolete'),
    closedIssue(8, '2026-11-05T10:00:00Z', null), // abandoned by the owner: not shown
    closedIssue(9, '2026-11-05T10:00:00Z', 'factory:obsolete', { pull_request: {} }), // a PR, not a request
  ]);
  assert.deepEqual(out.map((d) => [d.issue, d.reason]), [[7, 'Obsolète'], [5, 'Déjà réglée'], [10, null], [6, 'En double']]);
  assert.equal(out[0].url, 'https://github.com/o/r/issues/7');
  assert.equal(out[0].mergedAt, '2026-11-04T10:00:00Z');
  assert.equal(out[0].title, 'Demande 7');
});

test('doneView shows at most 9 items and counts the hidden older ones', () => {
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ number: i }));
  assert.deepEqual([doneView(mk(14)).shown.length, doneView(mk(14)).hidden], [9, 5]);
  assert.deepEqual([doneView(mk(10)).shown.length, doneView(mk(10)).hidden], [9, 1]);
  assert.deepEqual([doneView(mk(9)).shown.length, doneView(mk(9)).hidden], [9, 0]);
  assert.deepEqual([doneView(mk(3)).shown.length, doneView(mk(3)).hidden], [3, 0]);
  assert.equal(doneView(mk(14)).shown[0].number, 0);
});

test('olderNote words the hidden count, singular and plural', () => {
  assert.equal(olderNote(0), '');
  assert.equal(olderNote(1), '+ 1 plus ancienne non affichée');
  assert.equal(olderNote(5), '+ 5 plus anciennes non affichées');
});

test('doneAgo speaks French', () => {
  const now = Date.parse('2026-11-04T15:00:00');
  assert.equal(doneAgo('2026-11-04T14:59:50', now), "à l'instant");
  assert.equal(doneAgo('2026-11-04T14:30:00', now), 'il y a 30 min');
  assert.equal(doneAgo('2026-11-04T12:30:00', now), 'il y a 2 h');
  assert.equal(doneAgo('2026-11-03T20:00:00', now), 'hier');
  assert.match(doneAgo('2026-11-03T08:00:00', Date.parse('2026-11-10T15:00:00')), /^le 3 nov/);
});

test('previewFrom and sessionFrom ignore links planted by a stranger on a public project', () => {
  const planted = { user: { login: 'stranger' }, author_association: 'NONE', body: 'Tu peux tester la nouvelle version ici : https://evil.example' };
  assert.equal(previewFrom([planted]), null);
  assert.equal(previewFrom([{ user: { login: 'github-actions[bot]' }, body: 'Tu peux tester la nouvelle version ici : https://ok.vercel.app' }, planted]), 'https://ok.vercel.app');
  const body = '<!-- factory-session -->\nVoir [ici](https://claude.ai/code/session_1)';
  assert.equal(sessionFrom([{ user: { login: 'stranger' }, body }]), null);
  assert.equal(sessionFrom([{ user: { login: 'github-actions[bot]' }, body }]), 'https://claude.ai/code/session_1');
});

test('chatServerUrl accepts a Modal address with or without its region, or localhost', () => {
  assert.equal(chatServerUrl('https://me--factory-chat-web.modal.run'), 'https://me--factory-chat-web.modal.run');
  assert.equal(chatServerUrl('https://phoibe--factory-chat-web.us-east.modal.run'), 'https://phoibe--factory-chat-web.us-east.modal.run');
  for (const bad of ['https://x.us-east.modal.run.evil.example', 'https://a.b.c.modal.run', 'https://x.us_east.modal.run', 'http://x.us-east.modal.run']) assert.equal(chatServerUrl(bad), null);
  assert.equal(chatServerUrl('http://localhost:8000'), 'http://localhost:8000');
  for (const bad of ['https://evil.example', 'https://x.modal.run.evil.example', 'https://evil.example/.modal.run', 'http://x.modal.run', '', null]) assert.equal(chatServerUrl(bad), null);
  const hex = '0123456789abcdef0123456789abcdef';
  assert.equal(chatServerUrl(`http://localhost:8000/${hex}`), `http://localhost:8000/${hex}`);
  assert.equal(chatServerUrl('http://localhost:8000/x'), null);
});

test('chatServerAddress builds the secret address from the published template', () => {
  const K = '0123456789abcdef0123456789abcdef';
  assert.equal(chatServerAddress('https://phoibe--chat-{key}.us-east.modal.run', K), `https://phoibe--chat-${K}.us-east.modal.run`);
  assert.equal(chatServerAddress('http://localhost:7777/{key}', K), `http://localhost:7777/${K}`);
  assert.equal(chatServerAddress(null, K), null);
  assert.equal(chatServerAddress('http://localhost:7777/{key}', null), null);
  assert.equal(chatServerAddress('http://localhost:7777/{key}', 'abc'), null);
  assert.equal(chatServerAddress('http://localhost:7777/{key}', K.toUpperCase()), null);
  assert.equal(chatServerAddress('https://phoibe--chat-web.us-east.modal.run', K), null);
  assert.equal(chatServerAddress('https://phoibe--chat-{key}.modal.run/{key}', K), null);
  assert.equal(chatServerAddress('https://evil.example/{key}', K), null);
  assert.equal(chatServerAddress('https://x.modal.run.evil.example/{key}', K), null);
});

test('allPages reads every page of a list', async () => {
  const pages = [Array(100).fill(1), Array(100).fill(2), Array(5).fill(3)];
  assert.equal((await allPages(async (p) => pages[p - 1] || [])).length, 205); // read until an empty page (review #813)
  assert.equal((await allPages(async () => Array(100).fill(1), 3)).length, 300);
});

test('mergeConfig keeps changes made elsewhere and applies only the local ones', () => {
  const base = { maxParallel: 2, stages: { tdd: true, plan: true }, siteUrl: '' };
  const mine = { ...base, stages: { tdd: false, plan: true } };
  const theirs = { ...base, maxParallel: 5, stages: { tdd: true, plan: false } };
  assert.deepEqual(mergeConfig(base, mine, theirs), { maxParallel: 5, stages: { tdd: false, plan: false }, siteUrl: '' });
  assert.deepEqual(mergeConfig(base, base, theirs), theirs);
});

test('tabTitle shows the number of waiting cards, and nothing at zero', async () => {
  const { tabTitle } = await import('../panel/lib.mjs');
  assert.equal(tabTitle(2), '(2) Factory');
  assert.equal(tabTitle(0), 'Factory');
});

test('toBase64 handles large content without overflowing the stack', () => {
  const big = 'é'.repeat(300000);
  assert.equal(fromBase64(toBase64(big)), big);
});

test('a pull request closing several issues hides and finishes all of them', () => {
  const items = [
    { number: 1, labels: ['factory:feature', 'factory:building'] },
    { number: 2, labels: ['factory:feature', 'factory:building'] },
    { number: 9, labels: ['factory:acceptance'], pull_request: {}, body: 'Closes #1, closes #2' },
  ];
  assert.deepEqual(boardItems(items).map((i) => i.number), [9]);
  const done = doneItems([{ number: 5, merged_at: '2026-01-01T00:00:00Z', body: 'Closes #1, closes #2', title: 'T', html_url: 'https://github.com/o/r/pull/5' }]);
  assert.deepEqual(done.map((d) => d.issue), [1, 2]);
});

test('openIssueCount counts issues, not pull requests', () => {
  assert.equal(openIssueCount([{ number: 1 }, { number: 2, pull_request: {} }, { number: 3 }]), 2);
  assert.equal(openIssueCount([]), 0);
  assert.equal(openIssueCount(null), null);
  assert.equal(issuesLinkText(7), 'Voir les demandes sur GitHub (7)');
  assert.equal(issuesLinkText(0), 'Voir les demandes sur GitHub (0)');
  assert.equal(issuesLinkText(null), 'Voir les demandes sur GitHub');
});

test('ideas to sort: what the agent proposed, not kept, not started; the owner\'s own requests never', async () => {
  const { ideaItems } = await import('../panel/lib.mjs');
  const A = '<!-- factory-agent -->\nRepéré pendant la review';
  const items = [
    { number: 1, body: A, labels: ['factory:feature'] },
    { number: 2, body: A, labels: ['factory:feature', 'factory:kept'] },
    { number: 3, body: A, labels: ['factory:feature', 'factory:grilling'] },
    { number: 4, body: 'Ma demande', labels: ['factory:feature'] },
    { number: 5, body: A, labels: ['factory:bug'] },
    { number: 6, body: A, labels: ['factory:feature'], pull_request: {} },
    { number: 7, body: A, labels: ['factory:question'] },
    { number: 8, body: A, labels: ['factory:feature', 'factory:running'] },
    // Issue #801: the repeated-error hunt is proposed like any idea, and leaves the list once kept.
    { number: 9, body: A, labels: ['factory:hunt'] },
    { number: 10, body: A, labels: ['factory:hunt', 'factory:kept'] },
  ];
  assert.deepEqual(ideaItems(items).map((i) => i.number), [1, 5, 9]);
});

test('an idea written by a stranger on a public project is not an idea to sort', async () => {
  const { ideaItems } = await import('../panel/lib.mjs');
  const idea = (number, author_association) => ({ number, body: '<!-- factory-agent -->\nIdée', labels: ['factory:feature'], author_association, user: { login: 'x' } });
  assert.deepEqual(ideaItems([idea(1, 'NONE'), idea(2, 'OWNER')]).map((i) => i.number), [2]);
});

test('ideasToShow hides the ideas being sorted and forgets those GitHub no longer lists', async () => {
  const { ideasToShow } = await import('../panel/lib.mjs');
  const ideas = [{ number: 5 }, { number: 6 }, { number: 7 }];
  // 6 and 8 are on their way to GitHub, 9 was sorted and GitHub already dropped it, 7 was sorted but GitHub still lists it.
  const sorting = new Map([[6, 'sending'], [8, 'sending'], [7, 'sent'], [9, 'sent']]);
  const { shown, settled } = ideasToShow(ideas, sorting);
  assert.deepEqual(shown.map((i) => i.number), [5]);
  assert.deepEqual(settled, [9]);
  assert.deepEqual(ideasToShow(ideas, new Map()).shown, ideas);
});

test('deliveredIssue reads the first « Closes #n » of a PR', async () => {
  const { deliveredIssue } = await import('../panel/lib.mjs');
  assert.equal(deliveredIssue({ body: 'Résumé\n\nCloses #12, closes #13' }), 12);
  assert.equal(deliveredIssue({ body: 'see #4' }), null);
});

test('the « Mise en production » button shows how many changes wait, and is greyed with « Rien en attente » when none (#294)', async () => {
  const { releaseButton } = await import('../panel/lib.mjs');
  assert.deepEqual(releaseButton([]), { text: 'Mise en production', disabled: true, hint: 'Rien en attente' });
  assert.deepEqual(releaseButton([{}, {}, {}]), { text: 'Mise en production (3)', disabled: false, hint: '3 modifications en attente' });
  assert.deepEqual(releaseButton([{}]), { text: 'Mise en production (1)', disabled: false, hint: '1 modification en attente' });
});

import { siteLink } from '../panel/lib.mjs';

test('siteLink only keeps http(s) addresses, a javascript: homepage counts as no site', () => {
  assert.equal(siteLink('javascript:alert(1)', ''), '');
  assert.equal(siteLink('', 'javascript:alert(1)'), '');
  assert.equal(siteLink('https://a.fr', 'http://b.fr'), 'https://a.fr');
  assert.equal(siteLink('javascript:alert(1)', 'https://b.fr'), 'https://b.fr');
  assert.equal(siteLink(undefined, null), '');
});

// ---- Issue #370: the « Mise en production » card follows a release and shows its outcome ----
import { releaseOutcome, releaseList, COLUMNS as COLS } from '../panel/lib.mjs';
const relComment = (body, login = 'github-actions[bot]') => ({ body, user: { login }, author_association: 'NONE' });

test('COLUMNS maps factory:production to a « Mise en production » column', () => {
  const col = COLS.find((c) => c.label === 'factory:production');
  assert.ok(col);
  assert.equal(columnFor(['factory:production']), col.id);
});

test('releaseOutcome reads the latest factory-release note from a trusted comment', () => {
  const comments = [
    relComment('x <!-- factory-release {"state":"deploying","prs":[{"number":11,"title":"A"}]} -->'),
    relComment('En production ✅ <!-- factory-release {"state":"live","site":"https://s"} -->'),
  ];
  assert.deepEqual(releaseOutcome(comments), { state: 'live', site: 'https://s' });
  assert.equal(releaseOutcome([]), null);
});

test('releaseOutcome ignores a note planted by an untrusted commenter', () => {
  assert.equal(releaseOutcome([relComment('<!-- factory-release {"state":"live"} -->', 'stranger')]), null);
});

test('releaseOutcome falls back to the old « En production ✅ » text when there is no note', () => {
  assert.deepEqual(releaseOutcome([relComment('En production ✅ : cette modification part en ligne.')]), { state: 'live', legacy: true });
});

test('releaseList reads the changes from the request body', () => {
  const body = 'Demandé depuis le tableau de bord.\n\n- Mode sombre (#11)\n- Menu (#12)';
  assert.deepEqual(releaseList(body), [{ number: 11, title: 'Mode sombre' }, { number: 12, title: 'Menu' }]);
  assert.deepEqual(releaseList(''), []);
});

test('the « Mise en production » button is greyed « en cours » while a release runs', async () => {
  const { releaseButton } = await import('../panel/lib.mjs');
  assert.deepEqual(releaseButton([{}, {}], true), { text: 'Mise en production', disabled: true, hint: 'Mise en production en cours' });
  assert.deepEqual(releaseButton([{}, {}], false), { text: 'Mise en production (2)', disabled: false, hint: '2 modifications en attente' });
});

test('doneItems lists a closed « Mise en production » request as a release item with its change list', () => {
  const closed = { number: 50, title: 'Mise en production', closed_at: '2026-11-09T10:00:00Z', html_url: 'https://github.com/o/r/issues/50', labels: [{ name: 'factory:production' }], body: '- Mode sombre (#11)' };
  const out = doneItems([], [closed]);
  const rel = out.find((d) => d.number === 50);
  assert.ok(rel.release);
  assert.deepEqual(rel.changes, [{ number: 11, title: 'Mode sombre' }]);
  assert.equal(rel.mergedAt, '2026-11-09T10:00:00Z');
});

test('releaseOutcome returns null for an old release with neither a note nor « En production ✅ »', () => {
  assert.equal(releaseOutcome([relComment("Je n'ai pas pu mettre en production (conflit).")]), null);
});

test('sessionKeys lists every stored key of the session, so a logout leaves no project name behind', async () => {
  const { sessionKeys } = await import('../panel/lib.mjs');
  const stored = ['factory.token', 'factory.chatToken', 'factory.project', 'factory.projects', 'factory.pending.o/secret',
    'factory.chat.seen.o/secret', 'factory.advanced', 'other.app'];
  assert.deepEqual(sessionKeys(stored).sort(), ['factory.chat.seen.o/secret', 'factory.chatToken', 'factory.pending.o/secret',
    'factory.project', 'factory.projects', 'factory.token']);
});

const commit = (message) => ({ commit: { message } });

test('stableView hides the button when main is ahead only by factory chores', () => {
  const cmp = { ahead_by: 1, commits: [commit('chore(factory): sync skills and agent instructions')] };
  assert.deepEqual(stableView(cmp), { changes: [], count: 0, hidden: true });
});

test('stableView counts only real changes', () => {
  const cmp = { ahead_by: 2, commits: [commit('fix(panel): real change\n\nbody'), commit('chore(factory): sync skills')] };
  assert.deepEqual(stableView(cmp), { changes: ['fix(panel): real change'], count: 1, hidden: false });
});

test('stableView tolerates a missing comparison', () => {
  assert.deepEqual(stableView(null), { changes: [], count: 0, hidden: true });
  assert.deepEqual(stableView({ ahead_by: 0 }), { changes: [], count: 0, hidden: true });
});

test('stableView keeps the button when the compare list is truncated', () => {
  const cmp = { ahead_by: 300, commits: [commit('chore(factory): sync skills')] };
  assert.equal(stableView(cmp).hidden, false);
  assert.equal(stableView(cmp).count, null); // a cut list has no reliable number: the label shows none
});

test('stableView only skips subjects that start with chore(factory)', () => {
  const cmp = { ahead_by: 2, commits: [commit('fix: undo chore(factory) noise'), commit('chore: bump deps')] };
  assert.deepEqual(stableView(cmp).changes, ['fix: undo chore(factory) noise', 'chore: bump deps']);
});

test('stableView ignores empty messages and null entries', () => {
  const cmp = { ahead_by: 4, commits: [null, {}, commit(''), commit('feat: real')] };
  assert.deepEqual(stableView(cmp), { changes: ['feat: real'], count: 1, hidden: false });
});

test('versioned stamps a run-time load on a deployed panel only', () => {
  assert.equal(versioned('catalog.json', 'a1b2c3d'), 'catalog.json?v=a1b2c3d');
  assert.equal(versioned('catalog.json', '__BUILD__'), 'catalog.json');
  assert.equal(versioned('catalog.json', ''), 'catalog.json');
});

test('versioned appends to a query the url already has', () => {
  assert.equal(versioned('catalog.json?lang=fr', 'a1b2c3d'), 'catalog.json?lang=fr&v=a1b2c3d');
});

// Issue #661: an issue created with its label already on sends `opened` then `labeled`; the second one is refused by the
// Factory workflow's job filter and shows as a « skipped » run. The panel's requests carry a hidden marker instead.
test('stableRequest opens « Déclarer stable » with no label and the release marker at the very start', async () => {
  const { stableRequest, RELEASE_MARKER } = await import('../panel/lib.mjs');
  assert.equal(RELEASE_MARKER, '<!-- factory-release -->');
  const req = stableRequest('• fix: a\n• feat: b');
  assert.equal(req.title, 'Déclarer stable');
  assert.ok(!('labels' in req) || req.labels.length === 0, 'no label at creation');
  assert.ok(req.body.startsWith(RELEASE_MARKER), req.body);
  assert.match(req.body, /Demandé depuis le tableau\.\n\n• fix: a\n• feat: b$/);
});

test('productionRequest puts the production marker first and keeps the label for now (relays on @stable)', async () => {
  const { productionRequest, PRODUCTION_MARKER, releaseList } = await import('../panel/lib.mjs');
  assert.equal(PRODUCTION_MARKER, '<!-- factory-production -->');
  const pending = [{ number: 11, title: 'Ajout du mode sombre' }, { number: 12, title: 'Correction du menu' }];
  const req = productionRequest(pending, '0.18.0');
  assert.equal(req.title, 'Mise en production : version 0.18.0');
  assert.deepEqual(req.labels, ['factory:production']);
  assert.ok(req.body.startsWith(PRODUCTION_MARKER), req.body);
  assert.match(req.body, /^Version : 0\.18\.0$/m);
  assert.deepEqual(releaseList(req.body), pending);
  const plain = productionRequest(pending.slice(0, 1), null);
  assert.equal(plain.title, 'Mise en production');
  assert.ok(plain.body.startsWith(PRODUCTION_MARKER));
  assert.doesNotMatch(plain.body, /Version :/);
});

test('the panel\'s markers are the ones the relay reads', async () => {
  const { PRODUCTION_MARKER, RELEASE_MARKER } = await import('../panel/lib.mjs');
  const labels = await import('../scripts/lib/labels.mjs');
  assert.equal(labels.PRODUCTION_MARKER, PRODUCTION_MARKER);
  assert.equal(labels.RELEASE_MARKER, RELEASE_MARKER);
});

// Issue #671: a card is titled by the request it delivers (in French), never by the PR's technical English title.
const pr561 = { number: 561, merged_at: '2026-12-01T18:54:28Z', title: 'fix(screener): fetch Finnhub earnings once per run, cache it daily, retry 429 once (#560)', body: '## Résumé pour Pierre\n\nCloses #560', html_url: 'https://github.com/o/r/pull/561' };
const issue560Title = 'Le screener écarte 20 à 30 % des titres à cause de refus Finnhub (HTTP 429)';

test('doneItems titles a finished card by the request it delivers', () => {
  const out = doneItems([pr561], [{ number: 560, title: issue560Title, closed_at: '2026-12-01T18:54:29Z', labels: [{ name: 'factory:bug' }], html_url: 'https://github.com/o/r/issues/560' }]);
  assert.equal(out.length, 1);
  assert.equal(out[0].title, issue560Title);
});

// A title written as a commit (« fix(scope): … ») is English: without its request, the card gets a neutral French label.
test('doneItems shows a neutral French label when the request is not in the list and the PR title is a commit', () => {
  const out = doneItems([pr561], []);
  assert.equal(out[0].title, 'Modification n° 561');
});

test('boardItems titles a PR card by its request', () => {
  const out = boardItems([
    { number: 560, title: issue560Title, labels: ['factory:bug', 'factory:building'] },
    { number: 561, title: pr561.title, body: pr561.body, labels: ['factory:checks'], pull_request: {} },
  ]);
  assert.deepEqual(out.map((i) => [i.number, i.title]), [[561, issue560Title]]);
});

test('boardItems shows a neutral French label for a commit-style PR card whose request is not on the board', () => {
  const out = boardItems([{ number: 561, title: pr561.title, body: pr561.body, labels: ['factory:checks'], pull_request: {} }]);
  assert.equal(out[0].title, 'Modification n° 561');
});

test('changeTitle: the request title first, else the PR title when it is not a commit, else a neutral label', async () => {
  const { changeTitle } = await import('../panel/lib.mjs');
  assert.equal(changeTitle(pr561, issue560Title), issue560Title);
  assert.equal(changeTitle(pr561), 'Modification n° 561');
  assert.equal(changeTitle({ number: 9, title: '[WIP] chore(deps)!: bump (#8)' }), 'Modification n° 9');
  assert.equal(changeTitle({ number: 9, title: 'Réparer le menu (#8)' }), 'Réparer le menu');
  assert.equal(changeTitle({ number: 9, title: 'Style : nouvelles couleurs' }), 'Style : nouvelles couleurs');
  assert.equal(changeTitle({ number: 9, title: '' }), 'Modification n° 9');
});

test('changeTitles names each pending change by the request it delivers, else by the neutral rule', async () => {
  const { changeTitles } = await import('../panel/lib.mjs');
  const pending = [{ number: 561, title: pr561.title, body: pr561.body }, { number: 562, title: 'fix(menu): close it', body: 'Closes #9' }, { number: 563, title: 'Réparer le menu', body: '' }];
  assert.deepEqual(changeTitles(pending, new Map([[560, issue560Title]])).map((p) => [p.number, p.title]), [[561, issue560Title], [562, 'Modification n° 562'], [563, 'Réparer le menu']]);
  assert.deepEqual(changeTitles(pending).map((p) => p.title), ['Modification n° 561', 'Modification n° 562', 'Réparer le menu']);
});

test('releaseList never shows a commit-style title read from an older request body', () => {
  assert.deepEqual(releaseList('- fix(menu): close it (#12)\n- Mode sombre (#13)'), [{ number: 12, title: 'Modification n° 12' }, { number: 13, title: 'Mode sombre' }]);
});

// The panel cannot import scripts/: its copy of plainTitle must keep reading titles as the relay does.
test('the panel cleans a change title with the same rule as the relay', async () => {
  const { plainTitle } = await import('../panel/lib.mjs');
  const relay = await import('../scripts/relay/shared.mjs');
  for (const t of ['feat : réserve', '[WIP] fix(menu) : menu', 'Style : nouvelles couleurs', 'docs(readme): x', 'fix(a)!: b (#3)', 'Réparer (#12)', 'fix(a):', '', null, 'Test: la page', 'refactor: x']) {
    assert.equal(plainTitle(t), relay.plainTitle(t), `${t}`);
  }
});

// Issue #674: the agent's last sign of life, from the factory's « Dernier lancement » comment: its factory-alive note or,
// when later, the comment's own last edit (the factory rewrites it at each launch).
test('aliveFrom reads the last sign of life of the agent from the factory comment', () => {
  const note = (alive, updated) => ({ user: { login: 'github-actions[bot]' }, updated_at: updated, body: `<!-- factory-session -->\nDernier lancement de l'agent${alive ? `\n<!-- factory-alive ${alive} -->` : ''}` });
  assert.equal(aliveFrom([{ body: 'ok' }, note('2026-12-02T10:08:00Z', '2026-12-02T10:08:05Z')]), Date.parse('2026-12-02T10:08:05Z'));
  assert.equal(aliveFrom([note('2026-12-02T10:30:00Z', '2026-12-02T09:40:00Z')]), Date.parse('2026-12-02T10:30:00Z'));
  assert.equal(aliveFrom([note(null, '2026-12-02T09:40:00Z')]), Date.parse('2026-12-02T09:40:00Z'));
  assert.equal(aliveFrom([{ ...note('2026-12-02T10:30:00Z', '2026-12-02T10:30:00Z'), user: { login: 'stranger' } }]), null);
  assert.equal(aliveFrom([]), null);
  assert.equal(aliveFrom(undefined), null);
});

test('the GitHub token only goes to https://api.github.com (security pass #732)', async () => {
  const { apiUrl } = await import('../panel/lib.mjs');
  assert.equal(apiUrl('/repos/o/r/issues'), 'https://api.github.com/repos/o/r/issues');
  assert.equal(apiUrl('https://api.github.com/repos/o/r/issues?page=2'), 'https://api.github.com/repos/o/r/issues?page=2');
  for (const bad of ['https://example.com/x', 'http://api.github.com/x', 'https://api.github.com.example.com/x', 'https://api.github.com@example.com/x', '@example.com/x', '//example.com/x', 'repos/o/r', '', null]) {
    assert.throws(() => apiUrl(bad), /GitHub/, String(bad));
  }
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../panel/github.mjs', import.meta.url), 'utf8');
  const api = src.match(/export async function api\([^]*?\n\}\n/)?.[0] || '';
  assert.match(api, /fetch\(apiUrl\(path\)/, 'panel/github.mjs api() must build its address with apiUrl(path) from panel/lib.mjs, so the token never leaves https://api.github.com');
});

// Issue #770: the agent's phase, from the factory's session comment only.
test('phaseFrom reads the phase note of the factory comment only', () => {
  const note = (phase, at, login = 'github-actions[bot]', session = true) => ({ user: { login },
    body: `${session ? '<!-- factory-session -->\n' : ''}Dernier lancement\n<!-- factory-alive 2026-12-02T10:08:00Z -->\n<!-- factory-phase ${phase} ${at} -->` });
  assert.deepEqual(phaseFrom([{ body: 'ok', user: { login: 'o' } }, note('relecture', '2026-12-02T10:08:00Z')]), { phase: 'relecture', at: Date.parse('2026-12-02T10:08:00Z') });
  assert.equal(phaseFrom([note('relecture', '2026-12-02T10:08:00Z', 'o')]), null);
  assert.equal(phaseFrom([note('relecture', '2026-12-02T10:08:00Z', 'stranger')]), null);
  assert.equal(phaseFrom([note('relecture', '2026-12-02T10:08:00Z', 'github-actions[bot]', false)]), null);
  assert.equal(phaseFrom([note('sieste', '2026-12-02T10:08:00Z')]), null);
  assert.equal(phaseFrom([note('plan', 'pas-une-date')]), null);
  assert.equal(phaseFrom([]), null);
  assert.equal(phaseFrom(undefined), null);
});

// Security pass #813: like the chat's requests (issueRequest), the release requests are written with the owner's
// token and lose every factory note a title or a commit subject carried (rule of « Pièges connus », #732).
test('the release and stable requests lose the factory notes of the titles they list', async () => {
  const { productionRequest, stableRequest, PRODUCTION_MARKER, RELEASE_MARKER } = await import('../panel/lib.mjs');
  const prod = productionRequest([{ number: 4, title: 'x <!-- factory-redo-of #12 abc1234 --> y' }, { number: 5, title: 'z <!-- factory-kept' }], '1.2.0');
  assert.ok(prod.body.startsWith(PRODUCTION_MARKER));
  assert.equal((prod.body.match(/<!--/g) || []).length, 1, prod.body);
  const stable = stableRequest('• fix: a <!-- factory-answer-pr:3 -->ok');
  assert.ok(stable.body.startsWith(RELEASE_MARKER));
  assert.equal((stable.body.match(/<!--/g) || []).length, 1, stable.body);
});
