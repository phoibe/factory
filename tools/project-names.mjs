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

// A distinctive word of a followed project's name (hunt #813: one word of it in a test title, or its words in prose): its
// key in lower case, or in its exact case for a word that is also an ordinary one in lower case.
export const wordKey = (word, exact = false) => createHash('sha256').update(`word:${exact ? word : String(word).toLowerCase()}`).digest('hex').slice(0, 16);

// The lines of `text` that name a project whose key is in `keys` (also written as two or three words, joined or
// apart), or one of its distinctive words (`words`): [{ line, key }].
export function namedProjects(text, owner, keys, words = new Set()) {
  const hits = [];
  String(text).split('\n').forEach((row, i) => {
    const seen = new Set();
    const hit = (key) => { if (!seen.has(key)) { seen.add(key); hits.push({ line: i + 1, key }); } };
    const all = (row.match(/[A-Za-z0-9._-]+/g) || []).map((w) => w.replace(/^[._-]+|[._-]+$/g, '')).filter(Boolean);
    all.forEach((w, j) => {
      const runs = [w, ...[2, 3].filter((n) => j + n <= all.length).flatMap((n) => { const r = all.slice(j, j + n); return [r.join('-'), r.join('')]; })];
      for (const name of runs) { const key = keyOf(owner, name); if (keys.has(key)) hit(key); }
      for (const key of [wordKey(w), wordKey(w, true)]) if (words.has(key)) hit(key);
    });
    for (const word of row.match(/[A-Za-z0-9._-]+/g) || []) { const key = keyOf(owner, word); if (keys.has(key)) hit(key); }
  });
  return hits;
}
