// The « Recherche de secrets » (issue #902, GLOSSARY): the lines a change adds, read from `git diff -U0`, looked at
// for a key, a password or a token left in the code. Pure: it gives the file and the line of each find, never the
// value. A line holding NOT_A_SECRET is a fake example the agent marked (its reason goes in the PR summary).
export const NOT_A_SECRET = 'factory-not-a-secret';

// A value written in place of a secret: a variable, a template, an example.
const PLACEHOLDER = /^(\\?\$|\{|<|%|process\.env|os\.environ)|^(x+|\*+|\.+|changeme|example\w*|placeholder\w*|dummy\w*|your[_-].*|test\w*)$/i;

const KINDS = [
  ['clé privée', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['clé AWS', /\b(AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['jeton GitHub', /\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})/],
  ['jeton Slack', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['clé Stripe', /\b[sr]k_live_[A-Za-z0-9]{16,}/],
  ['clé Google', /\bAIza[0-9A-Za-z_-]{35}/],
  ["clé d'API", /\bsk-(ant-|proj-)?[A-Za-z0-9_-]{32,}/],
  ['mot de passe dans une adresse', /[a-z][a-z0-9+.-]*:\/\/[^\s:@/'"]+:([^\s@/'"]{3,})@/i, 1],
  ['mot de passe', /(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|private[_-]?key|client[_-]?secret)["']?\s*[:=]\s*["']([^"'\s]{8,})["']/i, 1],
];

function kindOf(text) {
  for (const [kind, re, group] of KINDS) {
    const m = re.exec(text);
    if (m && !(group && PLACEHOLDER.test(m[group]))) return kind;
  }
  return null;
}

// `git diff -U0` text → [{ file, line, kind }] for each added line that looks like a secret.
export function findSecrets(diffText) {
  const found = [];
  // `header`: between « diff --git » and the first hunk, the only place a « +++ » row names the file (an added line
  // starting with « ++ » shows as « +++ » inside a hunk, and is content).
  let file = null, line = 0, header = false;
  for (const row of String(diffText || '').split('\n')) {
    if (row.startsWith('diff --git ')) { file = null; header = true; }
    else if (header && row.startsWith('+++ ')) {
      const path = row.slice(4).replace(/\t$/, '');
      file = path === '/dev/null' ? null : path.replace(/^"?b\//, '').replace(/"$/, '');
    } else if (row.startsWith('@@')) { header = false; line = Number(/\+(\d+)/.exec(row)?.[1] || 0); }
    else if (row.startsWith('+') && file) {
      const text = row.slice(1);
      const kind = text.includes(NOT_A_SECRET) ? null : kindOf(text);
      if (kind) found.push({ file, line, kind });
      line++;
    }
  }
  return found;
}
