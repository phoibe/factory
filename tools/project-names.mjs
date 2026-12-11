// Finds the projects a text names, from their keys alone (issue #801, test/no-project-names.test.mjs): every word that
// could be a repository name is hashed as `<owner>/<word>` the way repoKey (panel/machine.mjs) does, and compared.
import { createHash } from 'node:crypto';

export const projectKey = (fullName) => createHash('sha256').update(String(fullName).toLowerCase()).digest('hex').slice(0, 16);

const memo = new Map();
const keyOf = (owner, word) => {
  const id = `${owner}/${word}`;
  if (!memo.has(id)) memo.set(id, projectKey(id));
  return memo.get(id);
};

// The lines of `text` that name a project whose key is in `keys`: [{ line, key }].
export function namedProjects(text, owner, keys) {
  const hits = [];
  String(text).split('\n').forEach((row, i) => {
    const seen = new Set();
    for (const word of row.match(/[A-Za-z0-9._-]+/g) || []) {
      for (const w of new Set([word, word.replace(/^[._-]+|[._-]+$/g, '')])) {
        const key = w && keyOf(owner, w);
        if (key && keys.has(key) && !seen.has(key)) { seen.add(key); hits.push({ line: i + 1, key }); }
      }
    }
  });
  return hits;
}
