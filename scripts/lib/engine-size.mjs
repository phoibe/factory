// The engine's size (issue #801, GLOSSARY « Plafond du moteur »): the lines of its code (scripts/, agent/, panel/ without
// what is vendored, .github/workflows/), its labels, its settings (the project's and the general ones), the agent's
// stages and the automatic repairs. Pure: `read(path)` gives a file's text, so the CLI measures the working tree or any
// commit alike (scripts/engine-size.mjs). The ceiling lives in CEILING_FILE: above it, test/engine-ceiling.test.mjs is
// red, and a PR that raises it waits for the owner's « ok » (the relay sees the file among its changes).
export const CEILING_FILE = 'engine-ceiling.json';
export const MEASURES = ['lines', 'labels', 'settings', 'stages', 'repairs'];
const NAMES = { lines: 'Lignes du moteur', labels: 'Étiquettes', settings: 'Réglages', stages: "Étapes de l'agent", repairs: 'Réparations automatiques' };

const CODE = /^(scripts|agent|panel|\.github\/workflows)\//;
const TEXT = /\.(mjs|js|sh|md|yml|yaml|css|html)$/;
const NOT_OURS = /^panel\/(vendor|fonts)\//;

const lineCount = (text) => (text ? text.split('\n').length - (text.endsWith('\n') ? 1 : 0) : 0);
// The items of `export const NAME = [ … ];` in a source text, counted by the pattern each item starts with.
function listItems(text, name, item) {
  const m = new RegExp(`export const ${name} = \\[([\\s\\S]*?)\\];`).exec(text || '');
  return m ? (m[1].match(item) || []).length : 0;
}
function leaves(schema) {
  let n = 0;
  for (const v of Object.values(schema?.properties || {})) n += v && v.properties ? leaves(v) : 1;
  return n;
}

export function measure(files, read) {
  const lines = files.filter((f) => CODE.test(f) && TEXT.test(f) && !NOT_OURS.test(f)).reduce((n, f) => n + lineCount(read(f)), 0);
  let schema = null;
  try { schema = JSON.parse(read('schema/factory.config.schema.json') || 'null'); } catch { schema = null; }
  // The general settings: the machine, then a model and an effort for each role.
  const general = 1 + 2 * listItems(read('scripts/lib/models.mjs'), 'MODEL_ROLES', /\{\s*id:/g);
  return {
    lines,
    labels: listItems(read('scripts/lib/labels.mjs'), 'LABEL_DEFS', /\[L\.\w+/g),
    settings: leaves(schema) + general,
    stages: files.filter((f) => /^agent\/stages\/[^/]+\.md$/.test(f)).length,
    repairs: listItems(read('scripts/lib/stuck.mjs'), 'REPAIRS', /'[^']*'/g),
  };
}

export const overCeiling = (now, ceiling) => MEASURES.filter((k) => Number(now[k]) > Number(ceiling?.[k]));

const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `${n}` : '0');

// The PR's section « Ajouts / retraits / effet sur la durée », in French for the owner. `base`: the size before the PR.
export function engineSection(now, ceiling, base) {
  const over = overCeiling(now, ceiling);
  return [
    '## Ajouts / retraits / effet sur la durée', '',
    '| | Avant | Après | Écart | Plafond | Après − plafond |', '| --- | --- | --- | --- | --- | --- |',
    ...MEASURES.map((k) => `| ${NAMES[k]} | ${base?.[k] ?? '?'} | ${now[k]} | ${base ? signed(now[k] - base[k]) : '?'} | ${ceiling?.[k] ?? '?'} | ${ceiling?.[k] !== undefined ? signed(now[k] - ceiling[k]) : '?'} |`),
    '',
    over.length ? `Au-dessus du plafond : ${over.map((k) => NAMES[k]).join(', ')}. Cette modification attend votre « ok ».` : 'Sous le plafond.',
    'Effet attendu sur la durée d\'une traversée : <à écrire>',
  ].join('\n');
}
