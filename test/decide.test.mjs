import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, isApproval, isDrop, afterChecks } from '../scripts/lib/decide.mjs';
import { L, closeReason } from '../scripts/lib/labels.mjs';

const config = { maxParallel: 2, stages: { grilling: true, acceptance: true, screenshots: true }, review: { maxLoops: 3 }, checks: { preview: true, liveCheck: true } };
const ctx = { inFlight: 0, lockFresh: false };
const ev = (o) => ({ kind: 'issue', event: 'issue_comment', action: 'created', number: 1, labels: [], text: '', fromOwner: true, fromAgent: false, ...o });

test('isApproval accepts short approvals', () => {
  for (const t of ['go', 'Go !', 'ok', 'OK.', 'oui', "Oui c'est bon", '👍', '✅', 'validé', 'on y va', 'LGTM', 'ça me va',
    'Parfait, merci !', "Oui c’est bon pour moi", 'ok 👍', 'vas-y', "d'accord", '👍🏻', 'ok 👍🏽', 'LGTM 🚀', 'Très bien']) {
    assert.equal(isApproval(t), true, t);
  }
});

test('isApproval rejects conditional or long answers', () => {
  for (const t of ['ok mais change la couleur', 'oui sauf le bouton', 'ok ?', 'non', '', 'go pour la partie 1 par contre la 2 non',
    'ok, le bouton en rouge', 'go, et ajoute un export', 'top, change juste le titre', 'merci', 'pas bien',
    'le bouton est trop gros, ok ?', 'ok je pense que ce serait mieux avec un autre titre en haut de page']) {
    assert.equal(isApproval(t), false, t);
  }
});

test('a new feature issue from the owner starts grilling', () => {
  const a = decide(ev({ event: 'issues', action: 'opened', labels: [L.feature] }), config, ctx);
  assert.deepEqual([a.type, a.stage, a.add], ['fire', 'grilling', [L.grilling]]);
});

test('a new feature goes straight to spec when grilling is off', () => {
  const a = decide(ev({ event: 'issues', action: 'opened', labels: [L.feature] }), { ...config, stages: { ...config.stages, grilling: false } }, ctx);
  assert.deepEqual([a.type, a.stage], ['fire', 'spec']);
});

test('labelling an existing issue as feature starts it', () => {
  const a = decide(ev({ event: 'issues', action: 'labeled', addedLabel: L.feature, labels: [L.feature] }), config, ctx);
  assert.equal(a.stage, 'grilling');
});

test('an issue already in a state is not restarted by labels', () => {
  assert.equal(decide(ev({ event: 'issues', action: 'labeled', addedLabel: L.feature, labels: [L.feature, L.building] }), config, ctx).type, 'ignore');
});

test('a new bug starts bugfix, or queues when the factory is full', () => {
  const opened = ev({ event: 'issues', action: 'opened', labels: [L.bug] });
  assert.deepEqual([decide(opened, config, ctx).stage, decide(opened, config, ctx).add], ['bugfix', [L.building]]);
  assert.equal(decide(opened, config, { ...ctx, inFlight: 2 }).type, 'queue');
});

test('issues opened by strangers are ignored', () => {
  assert.equal(decide(ev({ event: 'issues', action: 'opened', labels: [L.feature], fromOwner: false }), config, ctx).type, 'ignore');
});

test('grilling answers fire another grilling run', () => {
  assert.equal(decide(ev({ labels: [L.feature, L.grilling], text: '1 oui 2 non' }), config, ctx).stage, 'grilling');
});

test('spec approval starts the build or queues', () => {
  const e = ev({ labels: [L.feature, L.specReview], text: 'go' });
  const a = decide(e, config, ctx);
  assert.deepEqual([a.type, a.stage, a.add, a.remove], ['fire', 'build', [L.building], [L.specReview]]);
  const q = decide(e, config, { ...ctx, inFlight: 2 });
  assert.deepEqual([q.type, q.remove], ['queue', [L.specReview]]);
});

test('spec remarks fire a spec revision', () => {
  assert.equal(decide(ev({ labels: [L.feature, L.specReview], text: 'ajoute un mode sombre' }), config, ctx).stage, 'spec');
});

test('answer on a blocked issue resumes', () => {
  assert.equal(decide(ev({ labels: [L.feature, L.building, L.blocked], text: 'voici la clé' }), config, ctx).stage, 'resume');
});

test('comments by the agent, strangers, or during a live run are ignored', () => {
  const base = { labels: [L.feature, L.grilling], text: 'x' };
  assert.equal(decide(ev({ ...base, fromAgent: true }), config, ctx).type, 'ignore');
  assert.equal(decide(ev({ ...base, fromOwner: false }), config, ctx).type, 'ignore');
  const d = decide(ev(base), config, { ...ctx, lockFresh: true });
  assert.deepEqual([d.type, d.add], ['defer', [L.pending]]);
});

test('issues the agent files do not start on their own, a comment from the owner starts them', () => {
  assert.equal(decide(ev({ event: 'issues', action: 'opened', labels: [L.feature], fromAgent: true }), config, ctx).type, 'ignore');
  assert.equal(decide(ev({ labels: [L.feature], text: 'vas-y' }), config, ctx).stage, 'grilling');
});

test('a second start event on an issue already locked is ignored', () => {
  assert.equal(decide(ev({ event: 'issues', action: 'labeled', addedLabel: L.feature, labels: [L.feature, L.running] }), config, ctx).type, 'ignore');
});

test('removing the running label replays a deferred message', () => {
  const e = ev({ event: 'issues', action: 'unlabeled', removedLabel: L.running, labels: [L.grilling, L.pending] });
  assert.equal(decide(e, config, ctx).type, 'replay');
  assert.equal(decide({ ...e, labels: [L.grilling] }, config, ctx).type, 'ignore');
});

test('a dispatch with a payload starts the Actions agent', () => {
  assert.equal(decide({ kind: 'dispatch', payload: '{}' }, config, ctx).type, 'agent');
});

test('a push during acceptance sends the PR back to checks', () => {
  const a = decide(pr({ event: 'pull_request', action: 'synchronize', labels: [L.acceptance] }), config, ctx);
  assert.deepEqual([a.type, a.add, a.remove], ['checks', [L.checks], [L.acceptance]]);
});

test('comments on issues outside the factory are ignored', () => {
  assert.equal(decide(ev({ labels: ['question'], text: 'go' }), config, ctx).type, 'ignore');
});

test('queued issue comments are ignored', () => {
  assert.equal(decide(ev({ labels: [L.feature, L.queued], text: 'go' }), config, ctx).type, 'ignore');
});

const pr = (o) => ev({ kind: 'pr', number: 7, ...o });

test('visual approval is also the recette: it moves the PR on to going live', () => {
  const a = decide(pr({ labels: [L.visualReview], text: 'ok' }), config, ctx);
  assert.deepEqual([a.type, a.add, a.remove], ['visual-ok', [], [L.visualReview]]);
});

test('visual remarks fire a visual fix', () => {
  assert.equal(decide(pr({ labels: [L.visualReview], text: 'le titre est trop petit' }), config, ctx).stage, 'visual-fix');
});

test('acceptance approval merges and advances the queue', () => {
  const a = decide(pr({ labels: [L.acceptance], text: "c'est bon" }), config, ctx);
  assert.deepEqual([a.type, a.dequeue], ['merge', true]);
});

test('acceptance remarks fire an acceptance fix', () => {
  assert.equal(decide(pr({ labels: [L.acceptance], text: 'le bouton ne marche pas' }), config, ctx).stage, 'acceptance-fix');
});

test('a review submission counts like a comment', () => {
  assert.equal(decide(pr({ event: 'pull_request_review', action: 'submitted', labels: [L.acceptance], text: 'go' }), config, ctx).type, 'merge');
});

test('comments during checks are ignored', () => {
  assert.equal(decide(pr({ labels: [L.checks], text: 'alors ?' }), config, ctx).type, 'ignore');
});

test('a push or label on a PR in checks runs the checks', () => {
  assert.equal(decide(pr({ event: 'pull_request', action: 'synchronize', labels: [L.checks] }), config, ctx).type, 'checks');
  assert.equal(decide(pr({ event: 'pull_request', action: 'labeled', addedLabel: L.checks, labels: [L.checks] }), config, ctx).type, 'checks');
  assert.equal(decide(pr({ event: 'pull_request', action: 'opened', labels: [L.checks] }), config, ctx).type, 'checks');
  assert.equal(decide(pr({ event: 'pull_request', action: 'synchronize', labels: [L.visualReview] }), config, ctx).type, 'ignore');
});

test('pull_request events are trusted whoever the sender (the agent pushes as the owner)', () => {
  assert.equal(decide(pr({ event: 'pull_request', action: 'synchronize', labels: [L.checks], fromOwner: false }), config, ctx).type, 'ignore');
});

test('closing a PR or an issue advances the queue', () => {
  assert.equal(decide(pr({ event: 'pull_request', action: 'closed', labels: [] }), config, ctx).type, 'dequeue');
  assert.equal(decide(ev({ event: 'issues', action: 'closed', labels: [L.feature] }), config, ctx).type, 'dequeue');
});

test('a freed place advances the queue: building label removed, or the periodic tick', () => {
  assert.equal(decide(ev({ event: 'issues', action: 'unlabeled', removedLabel: L.building, labels: [L.feature] }), config, ctx).type, 'dequeue');
  assert.equal(decide({ kind: 'tick', event: 'schedule', labels: [] }, config, ctx).type, 'dequeue');
});

test('afterChecks routes green and red results', () => {
  const base = { acceptanceOn: true, isBug: false, failures: 0, maxLoops: 3 };
  assert.equal(afterChecks({ ...base, result: 'success' }), 'acceptance');
  assert.equal(afterChecks({ ...base, result: 'success', isBug: true }), 'merge');
  assert.equal(afterChecks({ ...base, result: 'success', acceptanceOn: false }), 'merge');
  // Issue #801: a PR that grows the engine waits for the owner's « ok », even a bug fix, even with the recette off.
  assert.equal(afterChecks({ ...base, result: 'success', isBug: true, grows: true }), 'acceptance');
  assert.equal(afterChecks({ ...base, result: 'success', acceptanceOn: false, grows: true }), 'acceptance');
  assert.equal(afterChecks({ ...base, result: 'failure', failures: 2 }), 'fix');
  assert.equal(afterChecks({ ...base, result: 'failure', failures: 3 }), 'blocked');
});

test('a new project issue starts framing, even when grilling is off', () => {
  for (const c of [config, { ...config, stages: { ...config.stages, grilling: false } }]) {
    const a = decide(ev({ event: 'issues', action: 'opened', labels: [L.project] }), c, ctx);
    assert.deepEqual([a.type, a.stage, a.add], ['fire', 'framing', [L.grilling]]);
  }
});

test('answers during project framing fire framing again', () => {
  const a = decide(ev({ labels: [L.project, L.grilling], text: '1 oui, 2 non' }), config, ctx);
  assert.equal(a.stage, 'framing');
});

test('brief approval lays the foundation without queueing, remarks revise the brief', () => {
  const go = decide(ev({ labels: [L.project, L.specReview], text: 'go' }), config, { ...ctx, inFlight: 5 });
  assert.deepEqual([go.type, go.stage, go.add, go.remove], ['fire', 'foundation', [L.building], [L.specReview]]);
  const remark = decide(ev({ labels: [L.project, L.specReview], text: 'ajoute un mode sombre' }), config, ctx);
  assert.equal(remark.stage, 'framing');
});

test('project issues from strangers or filed by the agent do not start', () => {
  assert.equal(decide(ev({ event: 'issues', action: 'opened', labels: [L.project], fromOwner: false }), config, ctx).type, 'ignore');
  assert.equal(decide(ev({ event: 'issues', action: 'opened', labels: [L.project], fromAgent: true }), config, ctx).type, 'ignore');
});

test('the labeled event sent with an issue form opening does not start the issue a second time', () => {
  const a = decide(ev({ event: 'issues', action: 'labeled', addedLabel: L.project, labels: [L.project], openedRecently: true }), config, ctx);
  assert.equal(a.type, 'ignore');
});

test('a question issue is answered right away, never queued, and each follow-up gets an answer', () => {
  const full = { ...ctx, inFlight: 9 };
  const open = decide(ev({ event: 'issues', action: 'opened', labels: [L.question] }), config, full);
  assert.deepEqual([open.type, open.stage, open.add], ['fire', 'question', []]);
  const follow = decide(ev({ labels: [L.question], text: 'et si je change de fuseau horaire ?' }), config, full);
  assert.equal(follow.stage, 'question');
  assert.equal(decide(ev({ event: 'issues', action: 'opened', labels: [L.question], fromOwner: false }), config, ctx).type, 'ignore');
});

test('a spec published with auto-go starts the build when the spec run ends', () => {
  const end = ev({ event: 'issues', action: 'unlabeled', removedLabel: L.running, labels: [L.feature, L.specReview, L.autoGo] });
  const a = decide(end, config, { inFlight: 0 });
  assert.equal(a.type, 'fire');
  assert.equal(a.stage, 'build');
  assert.deepEqual(a.remove, [L.specReview, L.autoGo]);
  assert.deepEqual(a.add, [L.building]);
  assert.equal(decide(end, config, { inFlight: 2 }).type, 'queue');
});

test('without auto-go, or with a pending owner message, the spec still waits', () => {
  assert.equal(decide(ev({ event: 'issues', action: 'unlabeled', removedLabel: L.running, labels: [L.feature, L.specReview] }), config, { inFlight: 0 }).type, 'ignore');
  assert.equal(decide(ev({ event: 'issues', action: 'unlabeled', removedLabel: L.running, labels: [L.feature, L.specReview, L.autoGo, L.pending] }), config, { inFlight: 0 }).type, 'replay');
  assert.equal(decide(ev({ event: 'issues', action: 'unlabeled', removedLabel: L.autoGo, labels: [L.feature, L.building] }), config, { inFlight: 0 }).type, 'ignore');
});

test('a general review issue from the panel is built right away, or queued when the factory is full', async () => {
  const { decide } = await import('../scripts/lib/decide.mjs');
  const ev = { kind: 'issue', event: 'issues', action: 'opened', number: 9, labels: ['factory:audit'], fromOwner: true, text: '' };
  const cfg = { maxParallel: 2, stages: { grilling: true } };
  const go = decide(ev, cfg, { inFlight: 0 });
  assert.equal(go.stage, 'audit');
  assert.deepEqual(go.add, ['factory:building']);
  assert.equal(decide(ev, cfg, { inFlight: 2 }).type, 'queue');
});

test('the owner answering a blocked item takes the label off as the agent starts', () => {
  const a = decide(ev({ labels: [L.feature, L.building, L.blocked], text: 'voici la clé' }), config, ctx);
  assert.deepEqual([a.stage, a.remove], ['resume', [L.blocked]]);
  const pr = decide(ev({ kind: 'pr', labels: [L.blocked, 'factory:skills-alert'], text: 'ok' }), config, ctx);
  assert.deepEqual([pr.type, pr.stage, pr.remove], ['fire', 'resume', [L.blocked]]);
});

test('an approval in recette merges even if the PR was also marked blocked', () => {
  assert.equal(decide(ev({ kind: 'pr', labels: [L.acceptance, L.blocked], text: 'ok' }), config, ctx).type, 'merge');
  const fix = decide(ev({ kind: 'pr', labels: [L.acceptance, L.blocked], text: 'le bouton ne marche pas' }), config, ctx);
  assert.deepEqual([fix.stage, fix.remove], ['acceptance-fix', [L.blocked]]);
});

test('an agent run that leaves an open PR at no step sends it back to the checks', () => {
  const end = (o) => ev({ kind: 'pr', event: 'pull_request', action: 'unlabeled', removedLabel: L.running, open: true, ...o });
  const a = decide(end({ labels: ['factory:skills-alert'] }), config, ctx);
  assert.deepEqual([a.type, a.add], ['checks', [L.checks]]);
  assert.equal(decide(end({ labels: [L.acceptance] }), config, ctx).type, 'ignore');
  assert.equal(decide(end({ labels: [L.blocked] }), config, ctx).type, 'ignore');
  assert.equal(decide(end({ labels: [], open: false }), config, ctx).type, 'ignore');
});

// Issue #606: a PR that waits for the owner's « ok » after an unproved scope check. These are the relay rules the
// wording of build.md, acceptance-fix.md and resume.md relies on: nothing sends such a PR to the checks by itself.
test('a PR waiting for the owner after an unproved scope check is not sent to the checks by itself', () => {
  const type = (e) => decide(e, config, ctx).type;
  assert.equal(type(pr({ event: 'pull_request', action: 'opened', labels: [] })), 'ignore'); // build, bugfix: opened without factory:checks
  assert.equal(type(pr({ event: 'pull_request', action: 'synchronize', labels: [L.running, L.blocked] })), 'ignore'); // recette: blocked before the push
  assert.equal(type(pr({ event: 'pull_request', action: 'synchronize', labels: [L.running, L.acceptance] })), 'checks'); // why factory:acceptance goes first
  // acceptance-fix is also reached from feedback at factory:checks or factory:visual-review: the step label must go too.
  assert.equal(type(pr({ event: 'pull_request', action: 'synchronize', labels: [L.checks, L.blocked] })), 'checks');
  assert.equal(type(pr({ event: 'pull_request', action: 'synchronize', labels: [L.blocked] })), 'ignore');
  assert.equal(type(pr({ event: 'pull_request', action: 'unlabeled', removedLabel: L.running, open: true, labels: [L.blocked] })), 'ignore');
  assert.equal(type(pr({ event: 'pull_request', action: 'unlabeled', removedLabel: L.running, open: true, labels: [] })), 'checks'); // why factory:blocked is put back before the run ends
  for (const e of [pr({ labels: [L.blocked], text: 'ok' }), ev({ labels: [L.feature, L.building, L.blocked], text: 'ok' }), ev({ labels: [L.bug, L.building, L.blocked], text: 'regardez aussi la tâche de nuit' })]) {
    assert.deepEqual([decide(e, config, ctx).type, decide(e, config, ctx).stage], ['fire', 'resume']);
  }
});

test('a blocked card coming back queues when the limit is reached, and resumes when a place is free', () => {
  const e = ev({ labels: [L.feature, L.building, L.blocked], text: 'voici la clé' });
  const full = decide(e, config, { ...ctx, inFlight: 2 });
  assert.deepEqual([full.type, full.add, full.remove], ['queue', [L.queued, L.resumeQueued], [L.blocked, L.building]]);
  const free = decide(e, config, { ...ctx, inFlight: 1 });
  assert.deepEqual([free.type, free.stage, free.remove], ['fire', 'resume', [L.blocked]]);
  const bug = decide(ev({ labels: [L.bug, L.building, L.blocked], text: 'réessaie' }), config, { ...ctx, inFlight: 2 });
  assert.equal(bug.type, 'queue');
});

test('only a return from a block is limited: other messages and blocks outside the build are not', () => {
  assert.equal(decide(ev({ labels: [L.feature, L.building], text: 'corrige ça' }), config, { ...ctx, inFlight: 2 }).stage, 'feedback');
  assert.equal(decide(ev({ labels: [L.feature, L.grilling, L.blocked], text: 'x' }), config, { ...ctx, inFlight: 2 }).stage, 'resume');
  assert.equal(decide(ev({ labels: [L.project, L.building, L.blocked], text: 'x' }), config, { ...ctx, inFlight: 2 }).stage, 'resume');
  assert.equal(decide(ev({ kind: 'pr', labels: [L.blocked], text: 'ok' }), config, { ...ctx, inFlight: 2 }).stage, 'resume');
});

test('a card getting blocked frees its place for the queue', () => {
  const blocked = ev({ event: 'issues', action: 'labeled', addedLabel: L.blocked, labels: [L.feature, L.building, L.blocked] });
  assert.equal(decide(blocked, config, ctx).type, 'dequeue');
  assert.equal(decide({ ...blocked, labels: [L.feature, L.grilling, L.blocked] }, config, ctx).type, 'ignore');
});

test('an empty review or comment on a PR waiting for the owner launches no agent', () => {
  for (const label of [L.acceptance, L.visualReview]) {
    const a = decide(ev({ kind: 'pr', event: 'pull_request_review', labels: [label], text: '' }), config, ctx);
    assert.equal(a.type, 'ignore', label);
  }
});

test('a documentation PR opened by the factory is merged on its own', () => {
  for (const action of ['opened', 'synchronize', 'reopened']) {
    const a = decide({ kind: 'pr', event: 'pull_request', action, number: 8, labels: [], fromOwner: true, headRef: 'claude/docs-155' }, config, ctx);
    assert.equal(a.type, 'docs-merge', action);
  }
});

test('only the factory\'s own documentation branches are merged on their own', () => {
  const base = { kind: 'pr', event: 'pull_request', action: 'opened', number: 8, labels: [], fromOwner: true };
  assert.equal(decide({ ...base, headRef: 'claude/issue-5-x' }, config, ctx).type, 'ignore');
  assert.equal(decide({ ...base, headRef: 'claude/docs-x.y' }, config, ctx).type, 'ignore');
  assert.equal(decide({ ...base, headRef: 'feature/claude/docs-1' }, config, ctx).type, 'ignore');
  assert.equal(decide({ ...base, fromOwner: false, headRef: 'claude/docs-155' }, config, ctx).type, 'ignore');
});

// yoldmewhen2 PR #22: the owner answered « fermer », the agent was refused the close, and the PR stayed open.
test('isDrop recognises a short request to drop the PR, nothing else', () => {
  for (const t of ['fermer', 'Fermer.', 'oui, ferme', 'on abandonne', 'laisse tomber', 'ferme la PR et l’issue']) assert.ok(isDrop(t), t);
  for (const t of ['ok', 'ferme le menu quand on clique', 'faut-il fermer ?', 'le bouton fermer est trop petit']) assert.ok(!isDrop(t), t);
});

test('« fermer » on a factory PR is a drop, whatever its step', () => {
  for (const label of [L.visualReview, L.acceptance, L.blocked, L.checks]) {
    assert.equal(decide(pr({ event: 'issue_comment', action: 'created', labels: [label], text: 'fermer' }), config, ctx).type, 'drop', label);
  }
});

test('« fermer » on a factory issue is a drop too', () => {
  assert.equal(decide(ev({ kind: 'issue', event: 'issue_comment', action: 'created', labels: [L.feature, L.grilling], text: 'ferme' }), config, ctx).type, 'drop');
  assert.notEqual(decide(ev({ kind: 'issue', event: 'issue_comment', action: 'created', labels: [L.feature, L.grilling], text: 'le bouton fermer est trop petit' }), config, ctx).type, 'drop');
});

test('an agent run that ends with factory:close is a drop', () => {
  assert.equal(decide(ev({ kind: 'issue', event: 'issues', action: 'unlabeled', removedLabel: L.running, labels: [L.feature, L.close] }), config, ctx).type, 'drop');
});

// Issue #203: a request the agent closed itself (already done, duplicate, obsolete) comes back when the owner writes in it.
test('an owner message on an agent-closed request reopens it', () => {
  for (const reason of [L.alreadyDone, L.duplicate, L.obsolete]) {
    const a = decide(ev({ labels: [L.feature, reason], closed: true, text: 'non, ce n\'est pas réglé' }), config, ctx);
    assert.equal(a.type, 'reopen', reason);
  }
});

test('a message on a request closed the usual way is not a reopen', () => {
  const a = decide(ev({ labels: [L.feature], closed: true, text: 'encore une chose' }), config, ctx);
  assert.notEqual(a.type, 'reopen');
});

test('the agent\'s own message on an agent-closed request reopens nothing', () => {
  const a = decide(ev({ labels: [L.bug, L.obsolete], closed: true, fromAgent: true }), config, ctx);
  assert.equal(a.type, 'ignore');
});

test('an open request keeping a reason label is not reopened again', () => {
  const a = decide(ev({ labels: [L.feature, L.obsolete, L.blocked], closed: false, text: 'oui' }), config, ctx);
  assert.notEqual(a.type, 'reopen');
});

test('closeReason names the reason label of an agent-closed request', () => {
  assert.equal(closeReason([L.feature, L.duplicate]), L.duplicate);
  assert.equal(closeReason([L.feature, L.close]), null);
});

test('an agent-closed request reopened with the GitHub button is a reopen', () => {
  const a = decide(ev({ event: 'issues', action: 'reopened', labels: [L.feature, L.obsolete] }), config, ctx);
  assert.equal(a.type, 'reopen');
});

test('the owner writing during the run comes before the agent closing by itself', () => {
  const a = decide(ev({ event: 'issues', action: 'unlabeled', removedLabel: L.running, labels: [L.feature, L.close, L.obsolete, L.pending] }), config, ctx);
  assert.equal(a.type, 'replay');
});

test('a stack sheet card from the panel is built right away, or queued when the factory is full', async () => {
  const { decide } = await import('../scripts/lib/decide.mjs');
  const ev = { kind: 'issue', event: 'issues', action: 'opened', number: 9, labels: ['factory:stack'], fromOwner: true, text: '' };
  const cfg = { maxParallel: 2, stages: { grilling: true } };
  const go = decide(ev, cfg, { inFlight: 0 });
  assert.equal(go.stage, 'stack');
  assert.deepEqual(go.add, ['factory:building']);
  assert.equal(decide(ev, cfg, { inFlight: 2 }).type, 'queue');
});

test('every label the factory reacts to when it is added gets through the workflow filter (issue #406)', async () => {
  // `kept` needs no decision of its own: every event that gets through fills the free places (relay handle()).
  const { readFileSync } = await import('node:fs');
  const yml = readFileSync(new URL('../.github/workflows/factory.yml', import.meta.url), 'utf8');
  const issuesFilter = yml.split('\n').find((l) => l.includes("github.event_name != 'issues' || github.event.action != 'labeled'"));
  const allowed = new Set([...issuesFilter.matchAll(/github\.event\.label\.name == '([^']+)'/g)].map((m) => m[1]));
  const reacting = Object.values(L).filter((label) => {
    const a = decide(ev({ event: 'issues', action: 'labeled', addedLabel: label, labels: [L.feature, L.building, label] }), config, ctx);
    const b = decide(ev({ event: 'issues', action: 'labeled', addedLabel: label, labels: [label] }), config, ctx);
    return a.type !== 'ignore' || b.type !== 'ignore';
  });
  assert.ok(reacting.length > 0);
  for (const label of [...reacting, L.kept]) assert.ok(allowed.has(label), `${label} is ignored by .github/workflows/factory.yml`);
});

test('an « Amélioration UI » card is built right away with its own stage, or queued when the factory is full (issue #462)', () => {
  const opened = ev({ event: 'issues', action: 'opened', labels: [L.uiPolish] });
  const go = decide(opened, config, { inFlight: 0 });
  assert.equal(go.type, 'fire');
  assert.equal(go.stage, 'ui-polish');
  assert.deepEqual(go.add, [L.building]);
  assert.equal(decide(opened, config, { inFlight: 2 }).type, 'queue');
});

test('a « chasse aux erreurs répétées » card is built right away with its own stage, or queued, and takes feedback (issue #708)', () => {
  const opened = ev({ event: 'issues', action: 'opened', labels: [L.hunt] });
  const go = decide(opened, config, { inFlight: 0 });
  assert.equal(go.type, 'fire');
  assert.equal(go.stage, 'hunt');
  assert.deepEqual(go.add, [L.building]);
  assert.equal(decide(opened, config, { inFlight: 2 }).type, 'queue');
  assert.equal(decide(ev({ labels: [L.hunt, L.building], text: 'corrige ça' }), config, ctx).stage, 'feedback');
});
