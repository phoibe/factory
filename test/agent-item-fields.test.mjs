// Issue #732: the whole answer for one issue or PR carries its title and description as their author wrote them,
// hidden notes included (thread.mjs leaves out what an outsider wrote). Reading its state, labels or branch, the agent
// asks GitHub for these fields only (--jq), never the text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { agentDir, instructionCommands, oneItem, parseGhApi } from './gh-commands.mjs';

// A reading `gh api` on one issue or PR that may return its text: no --jq, the whole object, or a text field.
export const readsText = (cmd) => !cmd.writes && oneItem(cmd.endpoint)
  && (!cmd.jq.trim() || /^\.\s*$/.test(cmd.jq.trim()) || /\b(body|body_html|body_text|title)\b/.test(cmd.jq));

test('the checker spots a read of one issue or PR that returns its text, and accepts the field reads', () => {
  for (const c of ['gh api R/issues/<n>', 'gh api R/pulls/<n>', "gh api repos/<repo>/issues/<n> --jq '.'", "gh api R/pulls/<n> --jq '.title'",
    "gh api R/issues/<n> --jq '{state, body}'"]) {
    assert.ok(readsText(parseGhApi(c)), c);
  }
  for (const c of ["gh api R/issues/<n> --jq '{state, labels: [.labels[].name]}'", "gh api R/pulls/<n> --jq '{state, branch: .head.ref}'",
    'gh api R/issues/<n>/comments -F body=@c.md', "gh api -X PATCH R/issues/<n> -f state=closed"]) {
    assert.ok(!readsText(parseGhApi(c)), c);
  }
});

test("the agent's instructions read one issue or PR through its fields only, never its title or description", () => {
  const bad = instructionCommands().filter(readsText)
    .map((c) => `${c.where}: "${c.text}" returns the request's title and description as their author wrote them. Keep only the fields needed: --jq '{state, state_reason, labels: [.labels[].name]}' (issue) or --jq '{state, merged_at, branch: .head.ref, sha: .head.sha, base: .base.ref, mergeable_state}' (PR); the messages are read with thread.mjs.`);
  assert.deepEqual(bad, [], bad.join('\n'));
});

test("AGENT.md's table gives the read of an issue's and a PR's state with a --jq", () => {
  const row = readFileSync(join(agentDir, 'AGENT.md'), 'utf8').split('\n').find((l) => l.startsWith("| Lire l'issue ou la PR"));
  assert.ok(row, "the row « Lire l'issue ou la PR » of the GitHub API table");
  const cmds = [...row.matchAll(/`(gh api[^`]*)`/g)].map((m) => parseGhApi(m[1]));
  for (const kind of ['issues', 'pulls']) {
    const cmd = cmds.find((c) => c.endpoint === `R/${kind}/<n>`);
    assert.ok(cmd?.jq && !readsText(cmd), `R/${kind}/<n>: ${cmd ? 'reads the text' : 'missing'}`);
  }
});
