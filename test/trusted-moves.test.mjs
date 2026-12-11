// Hunt #813, family 1 (rule « ne compte que les messages d'un auteur de confiance », came back in #793 and #804): a
// card counted as moved, spoken to or started because of anyone's message. GitHub's count of an issue's messages
// (`issue.comments`) and the length of a whole thread count outsiders too. The relay decides on the messages of
// trusted authors only (`trustedAuthor`, after `writersOnly`). A raw count may still say *when to read again*: its
// line then says so with `// raw count:`. The folder scanned is `CODE_ROOT` (default: this checkout), so a past version
// can be checked out and scanned again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.CODE_ROOT ? resolve(process.env.CODE_ROOT) : fileURLToPath(new URL('..', import.meta.url));
const walk = (dir) => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : n.endsWith('.mjs') ? [join(dir, n)] : []));

// A decision on GitHub's message count, or on a whole thread's length / « any message ».
export const rawMove = (line) => !/\/\/ raw count:/.test(line) && (
  /\.comments\s*(?:>|>=|===|!==|<)\s*\d|\(\s*\w+(?:\?\.|\.)comments\s*(?:>|>=)|Number\([\w?.]*\.comments\)/.test(line)
  || /listComments\([^)]*\)\)\s*\|\|\s*\[\]\)\.length\b/.test(line)
  || /listComments\([^)]*\)\)\s*\|\|\s*\[\]\)\.some\(\(\w+\) => true\)/.test(line));

test('the check sees a decision on anyone\'s messages, not one on trusted messages', () => {
  assert.ok(rawMove('    const fresh = made && !(made.comments > 0) && ok;'));
  assert.ok(rawMove('      if (((await gh.listComments(card.number)) || []).length) continue;'));
  assert.ok(rawMove('        const raw = (Number(card.issue?.comments) || 0) + (Number(card.pr?.comments) || 0);'));
  assert.ok(!rawMove('        const raw = (Number(card.issue?.comments) || 0); // raw count: only says when to read the thread again'));
  assert.ok(!rawMove('      if (((await gh.listComments(card.number)) || []).some((c) => trustedAuthor(c, owner))) continue;'));
});

test('the relay never decides that a card moved on the messages of anyone', () => {
  const files = [join(ROOT, 'scripts', 'relay'), join(ROOT, 'scripts', 'lib')].flatMap(walk).concat(join(ROOT, 'scripts', 'relay.mjs'));
  const bad = [];
  for (const f of files) readFileSync(f, 'utf8').split('\n').forEach((l, i) => { if (rawMove(l)) bad.push(`${relative(ROOT, f)}:${i + 1}: ${l.trim().slice(0, 120)}`); });
  assert.deepEqual(bad, [], `${bad.join('\n')}\nAn outsider can comment on any issue: count only the messages of trusted authors (filter with trustedAuthor(c, owner) after writersOnly). If the raw count only says when to read the thread again, say so on the line: // raw count: <why>.`);
});
