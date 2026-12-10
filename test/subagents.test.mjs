import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentEntry, entryFor } from '../agent/scripts/journal.mjs';
import { fromTranscript } from '../agent/scripts/transcript.mjs';
import { agentsLine, modelFamily, parseJournal, summarize } from '../scripts/lib/fabrication.mjs';
import { MODEL_ROLES } from '../scripts/lib/models.mjs';

const now = new Date('2026-11-09T10:00:00Z');

test('the journal records each sub-agent with its model, effort and task', () => {
  assert.deepEqual(entryFor({ hook_event_name: 'PostToolUse', tool_name: 'Agent', tool_input: { description: 'Relecture finale', model: 'opus', effort: 'high', prompt: 'long' } }, now),
    { t: now.toISOString(), kind: 'agent', model: 'opus', effort: 'high', role: null, label: 'Relecture finale' });
  // Older Claude Code calls the tool Task; a call without a model inherits the session's.
  assert.deepEqual(agentEntry({ tool_name: 'Task', tool_input: { description: 'Search' } }), { kind: 'agent', model: null, effort: null, role: null, label: 'Search' });
  assert.equal(agentEntry({ tool_name: 'Bash', tool_input: {} }), null);
});

test('the transcript fallback recovers the sub-agents too', () => {
  const lines = [
    { type: 'user', timestamp: '1', message: { content: '{"repo":"o/r","issue":1,"pr":null,"stage":"build"}' } },
    { type: 'assistant', timestamp: '2', message: { content: [{ type: 'tool_use', id: 'x', name: 'Agent', input: { description: 'Tâche 1', model: 'sonnet', effort: 'medium' } }] } },
  ].map((o) => JSON.stringify(o));
  assert.deepEqual(fromTranscript(lines)[1], { t: '2', kind: 'agent', model: 'sonnet', effort: 'medium', role: null, label: 'Tâche 1', id: 'x' });
});

test('model ids are grouped by family', () => {
  assert.equal(modelFamily('claude-sonnet-5-5'), 'Sonnet');
  assert.equal(modelFamily('opus[1m]'), 'Opus');
  assert.equal(modelFamily('haiku'), 'Haiku');
  assert.equal(modelFamily('fable'), 'Fable');
  assert.equal(modelFamily('gpt-x'), 'gpt-x');
  assert.equal(modelFamily(null), null);
});

const journal = (agents) => [JSON.stringify({ t: '2026-11-09T10:00', kind: 'run', stage: 'build' }), ...agents.map((a) => JSON.stringify({ t: '2026-11-09T10:01', kind: 'agent', ...a }))].join('\n');

test('the « Sous-agents » line counts the sub-agents per model, cheapest first', () => {
  const runs = parseJournal([journal([
    { model: 'opus', effort: 'high', label: 'Relecture finale' },
    { model: 'sonnet', label: 'Tâche 1' }, { model: 'claude-sonnet-5-5', label: 'Tâche 2' }, { model: 'sonnet', label: 'Revue tâche 1' }, { model: 'sonnet', label: 'Revue tâche 2' },
    { model: null, label: 'Recherche' },
  ])]);
  assert.equal(agentsLine(runs), '**Sous-agents** : 4 sur Sonnet (Tâche 1, Tâche 2, Revue tâche 1, …), 1 sur Opus (Relecture finale), 1 sur le modèle de la session (Recherche)');
  assert.equal(agentsLine(parseJournal([journal([])])), '**Sous-agents** : aucun');
});

test('the fabrication section shows the sub-agents line', () => {
  const { body, alerts } = summarize(parseJournal([journal([{ model: 'haiku', label: 'Captures' }])]), { stages: { plan: false, tdd: false, review: false } });
  assert.match(body, /\*\*Sous-agents\*\* : 1 sur Haiku \(Captures\)/);
  assert.deepEqual(alerts, []);
});

test('a sub-agent label cannot break the PR comment nor notify anyone', () => {
  assert.equal(agentEntry({ tool_name: 'Agent', tool_input: { description: 'Revue\n  de @someone *vite*' } }).label, 'Revue de @​someone *vite*');
});

test('no journal at all: the sub-agents line says it was not measured', () => {
  assert.equal(agentsLine([]), '**Sous-agents** : non mesuré');
});

// Review of #417: a sub-agent is stamped when it is launched (PreToolUse), not when a foreground one finishes.
// Issue #788: no more tasks built in their own copies: the copy is no longer noted.
test('the journal stamps a sub-agent at launch, before it runs', async () => {
  assert.deepEqual(entryFor({ hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { description: 'Tâche 1', model: 'sonnet', isolation: 'worktree' } }, now),
    { t: now.toISOString(), kind: 'agent', model: 'sonnet', effort: null, role: null, label: 'Tâche 1' });
  const { withJournalHook } = await import('../scripts/sync.mjs');
  const pre = withJournalHook({}).hooks.PreToolUse;
  assert.ok(pre.some((g) => /Agent/.test(g.matcher) && /journal\.mjs/.test(g.hooks[0].command)));
});

// Issue #628: the kind tag after the role is for the « Consommation » page, not for the label shown in the PR.
test('the journal label leaves out the kind tag after the role', () => {
  assert.equal(agentEntry({ tool_name: 'Agent', tool_input: { description: '[role:review] [kind:review-round] Tour 2' } }).label, 'Tour 2');
  assert.equal(agentEntry({ tool_name: 'Agent', tool_input: { description: '[role:think] [kind:plan] Analyse' } }).label, 'Analyse');
  assert.equal(agentEntry({ tool_name: 'Agent', tool_input: { description: 'Relecture [kind:x]' } }).label, 'Relecture [kind:x]');
});

// Issue #559: the pilot announces each sub-agent's role at launch, and the journal keeps it.
test('the journal records the role announced at the start of the description', () => {
  assert.deepEqual(agentEntry({ tool_name: 'Agent', tool_input: { description: '[role:think] Plan de la demande 12', model: 'fable' } }),
    { kind: 'agent', model: 'fable', effort: null, role: 'think', label: 'Plan de la demande 12' });
  const code = agentEntry({ tool_name: 'Agent', tool_input: { description: '[role:code] Tâche 2', isolation: 'worktree' } });
  assert.equal(code.role, 'code');
  assert.equal(code.label, 'Tâche 2');
  assert.equal(agentEntry({ tool_name: 'Agent', tool_input: { description: '[Role: Execute ] x' } }).role, 'execute');
  const chef = agentEntry({ tool_name: 'Agent', tool_input: { description: '[role:chef] x' } });
  assert.equal(chef.role, null);
  assert.equal(chef.label, '[role:chef] x');
  const later = agentEntry({ tool_name: 'Agent', tool_input: { description: 'Relire la fiche [role:think]', model: 'fable' } });
  assert.equal(later.role, null, 'a tag not at the start announces nothing');
  assert.equal(later.label, 'Relire la fiche [role:think]');
  assert.equal(agentEntry({ tool_name: 'Agent', tool_input: { description: '  [role:code] x' } }).role, 'code', 'leading spaces are fine');
  const none = agentEntry({ tool_name: 'Agent', tool_input: { description: 'Relecture' } });
  assert.equal(none.role, null);
  assert.equal(none.label, 'Relecture');
});

// Issue #570: the part-by-part reviewers of a general review announce their own role.
test('the journal records the general-review role, and the « Sous-agents » line still counts per engine', () => {
  assert.deepEqual(agentEntry({ tool_name: 'Agent', tool_input: { description: '[role:audit] Relecture : le panneau', model: 'opus', effort: 'high' } }),
    { kind: 'agent', model: 'opus', effort: 'high', role: 'audit', label: 'Relecture : le panneau' });
  assert.equal(agentEntry({ tool_name: 'Agent', tool_input: { description: ' [ Role : Audit ] x' } }).role, 'audit');
  assert.equal(agentEntry({ tool_name: 'Agent', tool_input: { description: '[role:auditor] x' } }).role, null);
  const agents = [{ model: 'opus', label: 'Partie 1', role: 'audit' }, { model: 'opus', label: 'Partie 2', role: 'audit' }, { model: 'fable', label: 'Synthèse', role: 'review' }];
  assert.equal(agentsLine(parseJournal([journal(agents)])), agentsLine(parseJournal([journal(agents.map(({ role, ...a }) => a))])));
});

// The journal script is copied alone into each project, so its role list is written by hand: it must name every role.
test('the journal recognizes every role of the models page', () => {
  for (const { id } of MODEL_ROLES) assert.equal(agentEntry({ tool_name: 'Agent', tool_input: { description: `[role:${id}] x` } }).role, id);
});

test('the transcript fallback recovers the announced role', () => {
  const lines = [
    { type: 'user', timestamp: '1', message: { content: '{"repo":"o/r","issue":1,"pr":null,"stage":"build"}' } },
    { type: 'assistant', timestamp: '2', message: { content: [{ type: 'tool_use', id: 'z', name: 'Agent', input: { description: '[role:think] Relais', model: 'fable' } }] } },
  ].map((o) => JSON.stringify(o));
  const a = fromTranscript(lines)[1];
  assert.equal(a.role, 'think');
  assert.equal(a.id, 'z');
  assert.equal(a.label, 'Relais');
});

test('the role tag does not change the « Sous-agents » line', () => {
  const tagged = agentsLine(parseJournal([journal([{ model: 'sonnet', label: 'Tâche 2', role: 'code' }])]));
  assert.equal(tagged, agentsLine(parseJournal([journal([{ model: 'sonnet', label: 'Tâche 2' }])])));
});
