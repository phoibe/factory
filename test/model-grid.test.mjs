import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../agent/${f}`, import.meta.url), 'utf8');
const agent = read('AGENT.md');
const grid = agent.slice(agent.indexOf('**Modèles.**'));
const line = (role) => grid.split('\n').find((l) => l.startsWith('|') && l.includes(`\`${role}\``)) || '';
// The files rewritten by tasks 4 and 5 of #788: every stage.
const TASK4 = ['build', 'bugfix', 'grilling', 'spec', 'code-review', 'sensitive', 'design-pass', 'screenshots', 'docs',
  'acceptance-fix', 'resume', 'fix-checks', 'visual-fix', 'update-branch', 'feedback', 'audit', 'hunt', 'framing', 'foundation',
  'question', 'stack', 'ui-polish'].map((f) => `stages/${f}.md`);

// Issue #788: two roles, « Réfléchir » (think) and « Exécuter » (execute).
test('AGENT.md holds the two-role table with its defaults', () => {
  assert.match(grid, /`models\.think`/);
  assert.match(grid, /`models\.execute`/);
  assert.match(line('think'), /Réfléchir[^\n]*`fable`[^\n]*`high`/);
  assert.match(line('execute'), /Exécuter[^\n]*`opus`[^\n]*`medium`/);
  assert.equal(grid.split('\n').filter((l) => /^\| `\w+`/.test(l) && !/`(think|execute)`/.test(l.split('|')[1])).length, 0, 'only two role rows');
  assert.match(grid.replace(/\s+/g, ' '), /Sans ce champ, ou si un rôle y manque, prends les valeurs par défaut du tableau/);
  assert.match(grid, /`xhigh` seulement quand le propriétaire l'a choisi/);
  assert.match(grid, /jamais `max`/);
  assert.match(grid, /\[role:think\|execute\] \[kind:<id>\]/);
  for (const k of ['plan', 'final-review', 'review-round', 'scope-check', 'security', 'audit']) assert.match(line('think'), new RegExp(`\`${k}\``), k);
  for (const k of ['build', 'design-critique', 'research', 'screenshots']) assert.match(line('execute'), new RegExp(`\`${k}\``), k);
  assert.match(grid, /Tu écris toi-même les questions, la spec et le code/);
  assert.match(grid, /Exécuter → Réfléchir|`execute` → `think`/);
  for (const s of ['plan-limit.mjs --model', 'Limite du forfait atteinte']) assert.ok(grid.includes(s), s);
});

test('no stage names role plan, code, review, audit or simple, nor [role:plan:amont], nor economy', () => {
  for (const f of ['AGENT.md', ...TASK4]) {
    const text = read(f);
    assert.doesNotMatch(text, /rôle `(plan|code|review|audit|simple)`|\[role:(plan|code|review|audit|simple)\b|models\.(plan|code|review|audit|simple)\b/, f);
    assert.ok(!text.includes('[role:plan:amont]') && !text.includes(':amont]'), f);
    assert.doesNotMatch(text, /economy/, f);
  }
});

test('each stage that dispatches a sub-agent names a role, not a fixed model', () => {
  const expected = {
    'stages/build.md': ['[role:think] [kind:plan]', '[role:think] [kind:final-review]'], 'stages/code-review.md': ['[role:think] [kind:final-review]'],
    'stages/sensitive.md': ['[role:think] [kind:scope-check]', '[role:think] [kind:security]', '[role:think] [kind:review-round]'],
    'stages/design-pass.md': ['[role:execute] [kind:design-critique]'], 'stages/bugfix.md': ['[kind:final-review]'],
  };
  for (const [file, tags] of Object.entries(expected)) {
    const text = read(file);
    for (const t of tags) assert.ok(text.includes(t), `${file} should name ${t}`);
  }
  for (const file of TASK4) for (const m of ['haiku', 'sonnet', 'opus']) assert.ok(!read(file).includes(`\`${m}\``), `${file} should not name \`${m}\``);
});

// Issue #570, then #788: the part-by-part reviewers of a general review are think sub-agents of kind `audit`; the pilot fixes.
test('the general review sends its part-by-part reviews to think sub-agents, and fixes them itself', () => {
  const step = read('stages/audit.md').replace(/\s+/g, ' ').match(/3\. \*\*Revue de code générale\*\*.*?(?= 3 bis\.)/)[0];
  assert.match(step, /sous-agents neufs `\[role:think\] \[kind:audit\] Relecture : <partie>` \(`model` et `effort` de `models\.think`\)/);
  assert.match(step, /un seul pour une petite appli/);
  assert.match(step, /`\[role:think\] \[kind:audit\] Synthèse`/);
  assert.match(step, /Corrige chaque point toi-même/);
  assert.match(step, /revue neuve des corrections, une seule, `\[role:think\] \[kind:final-review\]`/);
});

test('the documents branch never carries the journal', () => {
  const flat = (s) => s.replace(/\s+/g, ' ');
  assert.match(flat(read('stages/docs.md')), /Le journal \(`\.factory\/journal\/`\) ne va jamais sur la branche `claude\/docs-<n>`/);
  assert.ok(!read('stages/question.md').includes('[role:'), 'the chat stays with the pilot');
});
