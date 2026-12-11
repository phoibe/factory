// Issue #779: which changes on the target branch leave a PR's green checks valid, and what is said otherwise.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mixVerdict, mixReason, noEffectFile, requestsOf } from '../scripts/lib/mix.mjs';
import { rerunText, rerunCardText } from '../panel/checked.mjs';

const commit = (message, parents = 1) => ({ sha: Math.random().toString(16).slice(2), commit: { message }, parents: Array.from({ length: parents }, (_, i) => ({ sha: `p${i}` })) });
function cmp(files, { commits = ['chore(factory): sync skills and agent instructions'], status = 'ahead', total } = {}) {
  const list = commits.map((c) => (typeof c === 'string' ? commit(c) : c));
  return {
    status,
    total_commits: total ?? list.length,
    commits: list,
    files: files.map((f) => (typeof f === 'string' ? { filename: f, status: 'modified' } : f)),
  };
}

test('only .factory/ changed: merged directly', () => {
  assert.deepEqual(mixVerdict(cmp(['.factory/AGENT.md', '.claude/skills/tdd/SKILL.md', '.claude/settings.json']), {}), { merge: true });
});

test('one code file changed: rerun, naming the merged request', () => {
  assert.deepEqual(mixVerdict(cmp(['src/app.js'], { commits: ['Ajoute X (#12)'] }), {}), { merge: false, why: { kind: 'requests', prs: [12] } });
});

test('a factory update and code in the same interval: rerun', () => {
  const c = cmp(['.factory/AGENT.md', 'src/app.js'], { commits: ['chore(factory): sync skills and agent instructions', 'Y (#15)'] });
  assert.deepEqual(mixVerdict(c, {}), { merge: false, why: { kind: 'requests', prs: [15] } });
});

test('unreadable: rerun', () => {
  const unreadable = { merge: false, why: { kind: 'unreadable' } };
  assert.deepEqual(mixVerdict(null, {}), unreadable);
  assert.deepEqual(mixVerdict(cmp(['.factory/a'], { status: 'diverged' }), {}), unreadable);
  assert.deepEqual(mixVerdict(cmp(['.factory/a'], { status: 'behind' }), {}), unreadable);
  assert.deepEqual(mixVerdict(cmp(['.factory/a'], { commits: ['a', 'b'], total: 3 }), {}), unreadable);
  assert.deepEqual(mixVerdict({ ...cmp([]), files: undefined }, {}), unreadable);
  assert.deepEqual(mixVerdict(cmp([]), {}), { merge: true });
  const many = Array.from({ length: 300 }, (_, i) => `.factory/f${i}.md`);
  assert.deepEqual(mixVerdict(cmp(many), {}), unreadable);
  assert.deepEqual(mixVerdict(cmp(many.slice(0, 299)), {}), { merge: true });
});

test('a folder added in the project settings: merged directly', () => {
  assert.deepEqual(mixVerdict(cmp(['notes/a.md']), { paths: ['./notes/'] }), { merge: true });
  assert.equal(mixVerdict(cmp(['notes/a.md']), {}).merge, false);
  assert.equal(mixVerdict(cmp(['notesbis/a.md']), { paths: ['notes'] }).merge, false);
  assert.equal(noEffectFile('notes', { paths: ['notes'] }), true);
});

test('the factory settings file always reruns', () => {
  assert.deepEqual(mixVerdict(cmp(['factory.config.json']), { paths: ['factory.config.json'] }), { merge: false, why: { kind: 'settings' } });
  assert.deepEqual(mixVerdict(cmp(['factory.config.json', 'src/app.js'], { commits: ['X (#12)'] }), {}), { merge: false, why: { kind: 'settings' } });
});

test('the glossary reruns when the tests read it', () => {
  assert.deepEqual(mixVerdict(cmp(['GLOSSARY.md', 'docs/adr/0001-x.md']), {}), { merge: true });
  assert.equal(mixVerdict(cmp(['GLOSSARY.md']), { checksReadDocs: true }).merge, false);
  assert.equal(mixVerdict(cmp(['docs/guide.md']), {}).merge, false);
  assert.equal(mixVerdict(cmp(['CLAUDE.md']), {}).merge, false);
});

test('a renamed file counts by both names', () => {
  const c = cmp([{ filename: 'src/x.js', previous_filename: '.factory/x.js', status: 'renamed' }]);
  assert.equal(mixVerdict(c, {}).merge, false);
  const d = cmp([{ filename: 'docs/x.md', previous_filename: '.factory/x.md', status: 'renamed' }]);
  assert.equal(mixVerdict(d, {}).merge, false);
});

test('no request number: a change made outside the factory; merge commits do not count', () => {
  assert.deepEqual(mixVerdict(cmp(['src/a.js'], { commits: ['fix typo'] }), {}), { merge: false, why: { kind: 'outside' } });
  const c = cmp(['src/a.js'], { commits: [commit('Merge main into preprod (#99)', 2), 'Z (#18)'] });
  assert.deepEqual(mixVerdict(c, {}), { merge: false, why: { kind: 'requests', prs: [18] } });
  assert.deepEqual(requestsOf([commit('A (#15)\n\nbody (#3)'), commit('B (#12)'), commit('C (#15)')]), [12, 15]);
});

test('the reason alone, for a merge refused by a conflict', () => {
  assert.deepEqual(mixReason(cmp(['.factory/AGENT.md'], { commits: ['X (#12)'] })), { kind: 'requests', prs: [12] });
});

test('the texts said on the request and on the card', () => {
  const end = ' : je les relance sur le nouveau mélange avant d\'intégrer celle-ci. Rien à faire de votre côté.';
  assert.equal(rerunText({ kind: 'requests', prs: [12] }), `La n° 12 a été intégrée depuis les derniers contrôles${end}`);
  assert.equal(rerunText({ kind: 'requests', prs: [12, 15] }), `Les n° 12 et 15 ont été intégrées depuis les derniers contrôles${end}`);
  assert.equal(rerunText({ kind: 'requests', prs: [12, 15, 18] }), `Les n° 12, 15 et 18 ont été intégrées depuis les derniers contrôles${end}`);
  assert.equal(rerunText({ kind: 'settings' }), 'Les réglages du projet ont changé depuis les derniers contrôles : je les relance avant d\'intégrer celle-ci. Rien à faire de votre côté.');
  assert.equal(rerunText({ kind: 'outside' }), `Une modification faite hors de la factory est arrivée depuis les derniers contrôles${end}`);
  assert.equal(rerunText({ kind: 'unreadable' }), `Je n'ai pas pu lire en entier ce qui a changé depuis les derniers contrôles${end}`);
  assert.equal(rerunCardText({ kind: 'requests', prs: [12] }), 'Contrôles relancés : la n° 12 est passée');
  assert.equal(rerunCardText({ kind: 'requests', prs: [12, 15] }), 'Contrôles relancés : les n° 12 et 15 sont passées');
  assert.equal(rerunCardText({ kind: 'settings' }), 'Contrôles relancés : réglages du projet changés');
  assert.equal(rerunCardText({ kind: 'outside' }), 'Contrôles relancés : modification hors factory');
  assert.equal(rerunCardText({ kind: 'unreadable' }), 'Contrôles relancés : changements illisibles');
  assert.equal(rerunCardText({ kind: 'bogus' }), null);
  assert.equal(rerunCardText(undefined), null);
});

// Issue #788: the sync also installs the factory's feature form in the project; FACTORY_FILES lists everything it writes.
test('the feature form installed by the sync has no effect on the checks', () => {
  assert.equal(noEffectFile('.github/ISSUE_TEMPLATE/feature.yml'), true);
  assert.equal(noEffectFile('.github/ISSUE_TEMPLATE/bug.yml'), false, 'a form of the project itself still counts');
});

test('every path scripts/sync.mjs writes in a project is in FACTORY_FILES (or the factory settings file)', async () => {
  const { readFileSync } = await import('node:fs');
  const { FACTORY_FILES, CONFIG_FILE } = await import('../scripts/lib/mix.mjs');
  const src = readFileSync(new URL('../scripts/sync.mjs', import.meta.url), 'utf8');
  const written = [...src.matchAll(/join\(projectDir, '([^']+)'\)/g)].map((m) => m[1]);
  assert.ok(written.includes('.github/ISSUE_TEMPLATE/feature.yml'), JSON.stringify(written));
  for (const path of written) {
    const covered = path === CONFIG_FILE || FACTORY_FILES.some((p) => (p.endsWith('/') ? `${path}/`.startsWith(p) : path === p || p.startsWith(`${path}/`)));
    assert.ok(covered, path);
  }
});
