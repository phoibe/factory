// Issue #735: the agent's instructions for the rights levels of the « GitHub Actions » engine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { saveKind } from '../scripts/lib/docs-save.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
// The paragraph that starts with `mark`, up to the next numbered step or title.
const paragraph = (text, mark) => {
  const at = text.indexOf(mark);
  assert.ok(at >= 0, mark);
  const rest = text.slice(at);
  const end = rest.slice(1).search(/\n(?:\d+\. |#)/);
  return end < 0 ? rest : rest.slice(0, end + 1);
};

test('AGENT.md says what to do when GitHub refuses an action', () => {
  const agent = read('agent/AGENT.md');
  const section = paragraph(agent, '## Agent de secours : niveau de droits');
  assert.ok(agent.indexOf('## Agent de secours : niveau de droits') < agent.indexOf('## Interdits'));
  assert.match(section, /Répondre/);
  assert.match(section, /Préparer/);
  assert.match(section, /Construire/);
  assert.match(section, /(n'essaie|jamais)[^.]*autre chemin/);
  assert.match(section, /factory:blocked/);
  assert.match(section, /usage\.mjs/);
});

test('the documents and stack stages keep their commit local at the Préparer level, on a branch the factory saves', () => {
  for (const [file, kind] of [['agent/stages/docs.md', 'docs'], ['agent/stages/stack.md', 'stack']]) {
    const p = paragraph(read(file), '**Agent de secours au niveau Préparer**');
    assert.match(p, /ne pousse pas/, file);
    const branches = [...p.matchAll(/`(claude\/[^`]+)`/g)].map((m) => m[1]);
    assert.ok(branches.length > 0, file);
    for (const b of branches) assert.equal(saveKind(b.replace('<n>', '7'), 7), kind, `${file}: ${b}`);
  }
  assert.match(paragraph(read('agent/stages/stack.md'), '**Agent de secours au niveau Préparer**'), /Cloud Claude/);
});

test('a question says a refused action in its answer', () => {
  assert.match(read('agent/stages/question.md'), /refus[ée]+[^.]*dans ta réponse|dans ta réponse[^.]*refus/);
});

// Scope check of #735: the prototype variants of the questions are published with a push the Préparer level may not
// make. The agent commits them locally (publish --local) and posts the links the tool prints: the factory pushes the
// images to those very paths at the end of the run. The Cloud Claude text of the step is unchanged.
test('the questions publish their variants locally at the Préparer level, and post the links as printed', () => {
  const grilling = read('agent/stages/grilling.md');
  const p = paragraph(grilling, '**Agent de secours au niveau Préparer**');
  assert.ok(grilling.indexOf('3 bis.') < grilling.indexOf('**Agent de secours au niveau Préparer**'));
  assert.ok(grilling.indexOf('**Agent de secours au niveau Préparer**') < grilling.indexOf('3 ter.'));
  assert.match(p, /shots\.mjs publish --local/);
  assert.match(p, /fin du run/);
  assert.match(p, /tels? qu/);
  assert.match(grilling, /publiées avec `shots\.mjs publish --pr <numéro de l'issue>` \(sans `--before`\)/);
});

// Review of #735: at the Répondre level the agent writes nothing on GitHub. Its answer goes in the file its job hands over
// (relay.yml, agent-answer), and the factory posts it; the Cloud Claude text of the step is unchanged.
test('a question at the Répondre level writes its answer in the file the factory posts, and nothing on GitHub', async () => {
  const yml = read('.github/workflows/relay.yml');
  const file = /path: \$\{\{ runner\.temp \}\}\/(answer)\/\n/.exec(yml.slice(yml.indexOf('  agent-answer:'), yml.indexOf('  agent-prepare:')));
  assert.ok(file);
  const { ANSWER_FILE } = await import('../scripts/relay/answer-save.mjs');
  const where = `$RUNNER_TEMP/${file[1]}/${ANSWER_FILE}`;
  const question = read('agent/stages/question.md');
  const p = paragraph(question, '**Agent de secours au niveau Répondre**');
  assert.ok(p.includes(`\`${where}\``), p);
  assert.match(p, /mkdir -p/);
  assert.match(p, /n'écris rien sur GitHub/);
  assert.match(p, /factory:running/);
  assert.match(question, /Écris-le dans un fichier puis\n {3}`gh api repos\/<repo>\/issues\/<n>\/comments -F body=@fichier\.md`/);
  const section = paragraph(read('agent/AGENT.md'), '## Agent de secours : niveau de droits');
  assert.ok(section.includes(where), section);
});
