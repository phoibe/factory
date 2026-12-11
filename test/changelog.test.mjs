import test from 'node:test';
import assert from 'node:assert/strict';
import { readChangelog, versionProblem, cutVersion, sectionOf, semverGreater, versionOf, versionLine, entriesDir, isEntryFile, sortEntryFiles, hasEntry, gatherEntries } from '../panel/changelog.mjs';

const LOG = ['# Changelog', '', '## [Non publié]', '', '- Ajout du mode sombre', '- Correction du menu', '', '## [0.9.0] - 2026-11-01', '', '- Première version', ''].join('\n');

test('a changelog with a « Non publié » section is read: latest version and number of entries', () => {
  assert.deepEqual(readChangelog(LOG), { header: '## [Non publié]', last: '0.9.0', entries: 2 });
  assert.equal(readChangelog(LOG.replace('Non publié', 'Unreleased')).last, '0.9.0');
  assert.equal(readChangelog('# Changelog\n\n## [0.9.0]\n'), null, 'not versioned this way');
  assert.equal(readChangelog(null), null);
});

test('versions compare field by field, not as text', () => {
  assert.equal(semverGreater('0.10.0', '0.9.0'), true);
  assert.equal(semverGreater('0.9.0', '0.10.0'), false);
  assert.equal(semverGreater('1.0.0', '1.0.0'), false);
});

test('a version number is refused when malformed, not above the latest, or with nothing to publish', () => {
  assert.equal(versionProblem(LOG, '0.10.0'), null);
  assert.match(versionProblem(LOG, 'v0.10.0'), /forme 1\.2\.3/);
  assert.match(versionProblem(LOG, '0.8.0'), /pas supérieur à la dernière version \(0\.9\.0\)/);
  assert.match(versionProblem(LOG.replace(/- Ajout.*\n- Correction.*\n/, ''), '0.10.0'), /vide/);
  assert.match(versionProblem('# rien', '1.0.0'), /Non publié/);
});

test('the latest version given again (an earlier attempt already cut it) is accepted and changes nothing', () => {
  const cut = cutVersion(LOG, '0.10.0', '2026-11-10');
  assert.equal(versionProblem(cut, '0.10.0'), null);
  assert.equal(cutVersion(cut, '0.10.0', '2026-11-11'), cut);
});

test('the cut keeps an empty « Non publié » on top and moves the entries under the new version', () => {
  const cut = cutVersion(LOG, '0.10.0', '2026-11-10');
  assert.match(cut, /## \[Non publié\]\n\n## \[0\.10\.0\] - 2026-11-10\n\n- Ajout du mode sombre\n- Correction du menu\n\n## \[0\.9\.0\]/);
  assert.equal(readChangelog(cut).entries, 0);
  assert.equal(sectionOf(cut, '0.10.0'), '- Ajout du mode sombre\n- Correction du menu');
  assert.equal(sectionOf(cut, '2.0.0'), '');
});

test('the version line of a request is read back', () => {
  assert.equal(versionOf(`Demandé.\n\n${versionLine('1.2.3')}\n\n- X (#1)`), '1.2.3');
  assert.equal(versionOf('Demandé depuis le tableau de bord.'), null);
});

// Issue #540: Pulsar Novae writes its changes as paragraphs under « ### Modifié (…) » subheadings (its preprod
// changelog, 2026-11-23, trimmed), not as « - » bullets. The release was refused as « rien à publier ».
const PARAGRAPHS = [
  '# Changelog', '', 'Rappel de la convention : **`0.x.y`** jusqu\'à `1.0.0` :', '- aucun geste manuel', '',
  '## [Non publié]', '',
  '### Modifié (22/11/2026, issue #236 - la section « Capital » de /config devient explicite)', '',
  'Une seule case « Capital de référence », avec à côté « € » (devise du compte) ou « % de la valeur nette du',
  'compte », l\'équivalent dans l\'autre unité affiché dessous.', '',
  '## [0.10.4] - 2026-11-20', '', '### Corrigé', '', 'Un paragraphe.', '',
].join('\n');

test('any content under « Non publié » counts: subheadings and paragraphs, not only bullets (#540)', () => {
  assert.equal(readChangelog(PARAGRAPHS).entries, 3);
  assert.equal(versionProblem(PARAGRAPHS, '0.10.5'), null);
  const cut = cutVersion(PARAGRAPHS, '0.10.5', '2026-11-23');
  assert.equal(readChangelog(cut).entries, 0, 'the new « Non publié » is empty again');
  assert.match(sectionOf(cut, '0.10.5'), /^### Modifié \(22\/11\/2026.*\n\nUne seule case[^]*affiché dessous\.$/);
});

test('a « Non publié » section with only blank lines or HTML comments has nothing to publish (#540)', () => {
  const empty = ['## [Non publié]', '', '<!-- Ajoutez ici les modifications -->', '   ', '<!--', '- exemple caché', '-->', '## [0.10.4] - 2026-11-20', '', '- X'].join('\n');
  assert.equal(readChangelog(empty).entries, 0);
  assert.match(versionProblem(empty, '0.10.5'), /vide : rien à publier/);
});

test('text on the same line as a comment, before or after it, still counts (#540)', () => {
  const at = (body) => readChangelog(`## [Non publié]\n${body}\n## [0.1.0]\n`).entries > 0;
  assert.equal(at('- A <!-- note\nsuite -->'), true);
  assert.equal(at('<!--\ncaché\n--> - A'), true);
  assert.equal(at('<!-- x --> - A'), true);
  assert.equal(at('<!--\nh\n--> <!-- encore\n- caché\n-->'), false);
});

// Issue #701: one changelog entry file per request, gathered at « Mise en production ».
const BASE = ['# Changelog', '', '## [Non publié]', '', '- Ligne déjà là', '', '## [1.3.0] - 2026-11-01', '', '- Avant', ''].join('\n');
const EMPTY = BASE.replace('- Ligne déjà là\n\n', '');
const f = (name, text) => ({ name, text });

test('the entry files folder sits beside the changelog', () => {
  assert.equal(entriesDir('docs/CHANGELOG.md'), 'docs/changelog.d');
  assert.equal(entriesDir('CHANGELOG.md'), 'changelog.d');
});
test('an entry file is a visible .md file other than the README', () => {
  assert.deepEqual(['12.md', 'note.md', 'README.md', 'readme.md', '.gitkeep', '.x.md', 'notes.txt', '12.md.bak'].filter(isEntryFile), ['12.md', 'note.md']);
});
test('entry files go by request number, then the unnumbered ones in alphabetical order', () => {
  assert.deepEqual(sortEntryFiles(['zeta.md', '20.md', '9.md', 'alpha.md', '100.md']), ['9.md', '20.md', '100.md', 'alpha.md', 'zeta.md']);
});
test('criterion 1: three files and a line already there give one « Ajouté » (12 then 20) and one « Corrigé » (15) under the version', () => {
  const out = cutVersion(BASE, '1.4.0', '2026-12-08', [f('20.md', '### Ajouté\n\n- Vingt\n'), f('15.md', '### Corrigé\n\n- Quinze\n'), f('12.md', '### Ajouté\n\n- Douze\n')]);
  assert.equal(out, ['# Changelog', '', '## [Non publié]', '', '## [1.4.0] - 2026-12-08', '', '- Ligne déjà là', '', '### Ajouté', '', '- Douze', '- Vingt', '', '### Corrigé', '', '- Quinze', '', '## [1.3.0] - 2026-11-01', '', '- Avant', ''].join('\n'));
  assert.equal(readChangelog(out).entries, 0);
  assert.equal(sectionOf(out, '1.4.0'), '- Ligne déjà là\n\n### Ajouté\n\n- Douze\n- Vingt\n\n### Corrigé\n\n- Quinze');
});
test('headings of « Non publié » keep their order and their entries first; new headings follow; lines without heading come before', () => {
  const text = BASE.replace('- Ligne déjà là', '### Fixed\n- old fix\n\n### Added\n\n- old add');
  const out = gatherEntries(text, [f('7.md', 'Free line\n\n### Changed\n\n- c7\n\n### Added\n\n- a7\n  second line\n'), f('3.md', '### Fixed  \r\n\r\n- f3\r\n')]);
  assert.match(out, /## \[Non publié\]\n\nFree line\n\n### Fixed\n- old fix\n- f3\r?\n\n### Added\n\n- old add\n- a7\n  second line\n\n### Changed\n\n- c7\n\n## \[1\.3\.0\]/);
  assert.equal(out.match(/### Fixed/g).length, 1);
});
test('without any file the changelog is cut exactly as before', () => {
  assert.equal(gatherEntries(BASE, []), BASE);
  assert.equal(cutVersion(BASE, '1.4.0', '2026-12-08', []), cutVersion(BASE, '1.4.0', '2026-12-08'));
});
test('a version is accepted with an empty « Non publié » and one file, refused with neither', () => {
  assert.equal(versionProblem(EMPTY, '1.4.0', 1), null);
  assert.match(versionProblem(EMPTY, '1.4.0', 0), /rien à publier/);
  assert.match(versionProblem(EMPTY, '1.4.0'), /rien à publier/);
  assert.match(versionProblem(EMPTY, '1.2.0', 1), /pas supérieur à la dernière version \(1\.3\.0\)/);
});
test('a blank or comment-only file holds no entry', () => {
  assert.equal(hasEntry('\n<!-- à remplir -->\n\n'), false);
  assert.equal(hasEntry('### Ajouté\n\n- x\n'), true);
  assert.equal(readChangelog(gatherEntries(EMPTY, [f('4.md', '\n\n')])).entries, 0);
});
test('a version already cut is left alone, whatever files are given', () => {
  const cut = cutVersion(BASE, '1.4.0', '2026-12-08');
  assert.equal(cutVersion(cut, '1.4.0', '2026-12-09', [f('30.md', '- plus tard\n')]), cut);
});
test('« ### » lines inside an HTML comment of « Non publié » are free text: the files land under a visible heading', () => {
  const text = BASE.replace('- Ligne déjà là', '<!--\n### Ajouté\n- exemple\n### Corrigé\n- exemple\n-->');
  const out = cutVersion(text, '1.4.0', '2026-12-08', [f('12.md', '### Ajouté\n\n- Douze\n')]);
  assert.equal(sectionOf(out, '1.4.0'), '<!--\n### Ajouté\n- exemple\n### Corrigé\n- exemple\n-->\n\n### Ajouté\n\n- Douze');
  assert.equal(hasEntry(sectionOf(out, '1.4.0')), true);
});
test('« ### » lines inside an HTML comment or a fenced code block of an entry file are not subheadings', () => {
  const out = gatherEntries(EMPTY, [f('12.md', '<!--\n### Corrigé\n-->\n### Ajouté\n\n- Douze\n'), f('13.md', '### Ajouté\n\n- Treize :\n\n```md\n### Titre\n```\n')]);
  assert.match(out, /## \[Non publié\]\n\n<!--\n### Corrigé\n-->\n\n### Ajouté\n\n- Douze\n- Treize :\n\n```md\n### Titre\n```\n\n## \[1\.3\.0\]/);
});
const OWN = ['# Changelog', '', '## [Non publié]', '', '### Ajouté', '- own', '', '### Corrigé', '- ownfix', '', '## [1.3.0] - 2026-11-01', '', '- Avant', ''].join('\n');
test('a « <!-- » inside an inline code span of an entry file opens no comment: later subheadings still merge', () => {
  const out = cutVersion(OWN, '1.4.0', '2026-12-08', [f('12.md', '### Ajouté\n- la balise `<!--` est acceptée\n\n### Corrigé\n- c12\n')]);
  assert.equal(sectionOf(out, '1.4.0'), '### Ajouté\n- own\n- la balise `<!--` est acceptée\n\n### Corrigé\n- ownfix\n- c12');
});
test('a « <!-- » inside an inline code span of « Non publié » opens no comment: later subheadings still merge', () => {
  const text = OWN.replace('- own\n', '- la balise ``<!--`` est acceptée\n');
  const out = cutVersion(text, '1.4.0', '2026-12-08', [f('12.md', '### Corrigé\n- c12\n')]);
  assert.equal(sectionOf(out, '1.4.0'), '### Ajouté\n- la balise ``<!--`` est acceptée\n\n### Corrigé\n- ownfix\n- c12');
});
test('a backtick inside an HTML comment of an entry file is plain text: its « --> » closes the comment', () => {
  const text = OWN.replace('### Ajouté\n- own\n\n', '');
  const out = cutVersion(text, '1.4.0', '2026-12-08', [f('12.md', '<!-- note `-->` fin\n### Corrigé\n- c12\n')]);
  assert.equal(sectionOf(out, '1.4.0'), '<!-- note `-->` fin\n\n### Corrigé\n- ownfix\n- c12');
});
