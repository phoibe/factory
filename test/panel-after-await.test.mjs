// Hunt #732, family F1: an async action of the panel used the project (or session) on screen after an `await`. If the
// owner switched project or signed out meanwhile, it wrote into the other project's state or sent its request to the
// other project (#581, #576, #596, #428, #414, #669, #536, #664). The folder scanned is `PANEL_DIR` (default `panel/`),
// so a past version can be checked out and scanned again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = process.env.PANEL_DIR ? resolve(process.env.PANEL_DIR) : fileURLToPath(new URL('../panel/', import.meta.url));
const files = Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith('.mjs')).sort().map((f) => [f, readFileSync(join(dir, f), 'utf8')]));

// The chat fields replaced when the owner opens another project: the keys of `Object.assign(chat, {…})` and the
// `chat.x =` lines of the reset. Read from the code, never kept by hand.
function projectFields() {
  for (const src of Object.values(files)) {
    const m = src.match(/^(?:export )?function resetChat\(\)[^]*?\n\}\n/m);
    const assign = m?.[0].match(/Object\.assign\(chat, \{([^\n]*)\}\);/);
    if (!assign) continue;
    const keys = [...assign[1].matchAll(/(?:^|[{,])\s*(\w+):/g)].map((k) => k[1]);
    const set = [...m[0].matchAll(/\bchat\.(\w+) = (?!=)/g)].map((k) => k[1]);
    return [...new Set([...keys, ...set])];
  }
  return [];
}

const fields = projectFields();
const PROJECT = String.raw`(?:chat\.repo|(?:app\.)?current\??\.repo[\w.?]*)`;
// Review #813: any use of the project on screen (`app.current`), and the session's stored keys (`store.set(`,
// `app.readToken =`), count too: a release sent to the project opened meanwhile, a read token saved after a sign-out.
const LIVE = new RegExp(String.raw`\bapp\.current\b|\bapp\.projects\b|\bapp\.readToken =|\bstore\.set\(|\$\{${PROJECT}\}|[kK]ey\(${PROJECT}\)|chat\.(?:${fields.join('|')})(?:\.(?:set|add|delete|get|has|entries)\(|\[[^\]]+\] ?\+?=(?!=))`);
// The line checks itself that the project (or session) is still the one the action started on.
const GUARD = /app\.current [!=]== project\b|\bproject [!=]== app\.current|gone\(\)|here\(\)|[!=]== repo\b|repo [!=]==(?! FACTORY_REPO)|token [!=]== session|session [!=]== token/;

function afterAwait() {
  const found = [];
  for (const [f, src] of Object.entries(files)) {
    // Async functions, and the async listeners written in place (review #813: the read token's « Valider »).
    const actions = [...src.matchAll(/^(?:export )?async function ([\w$]+)\([^)]*\)[^]*?\n\}\n/gm),
      ...src.matchAll(/^\S[^\n]*?(?:'([\w-]+)'\)\.addEventListener\('\w+', |\b)async \([^)]*\) => \{\n[^]*?\n\}\);?\n/gm)];
    for (const m of actions) {
      const lines = m[0].split('\n');
      const first = lines.findIndex((l) => /\bawait\b/.test(l.replace(/\/\/.*$/, '')));
      if (first < 0) continue;
      // `if (gone()) return;` covers the lines after it in its block, up to the next await (or catch/finally).
      let guarded = -1;
      for (const l of lines.slice(first + 1)) {
        // `// on screen now`: the line means the project shown at this moment (a redraw), whichever it is.
        if (/\/\/ on screen now\b/.test(l)) continue;
        const code = l.replace(/\/\/.*$/, '');
        const indent = code.search(/\S/);
        if (indent < 0) continue;
        if (indent < guarded || /\bawait\b|^\s*\}?\s*catch\b|\bfinally\b/.test(code)) guarded = -1;
        if (GUARD.test(code)) { if (/\breturn\b/.test(code) && guarded < 0) guarded = indent; continue; }
        if (guarded < 0 && LIVE.test(code)) found.push(`panel/${f} ${m[1] || 'listener'}: "${code.trim().slice(0, 140)}"`);
      }
    }
  }
  return found;
}

test('the per-project chat fields are read from the reset of the chat', () => {
  assert.ok(fields.includes('repo') && fields.includes('etags') && fields.length > 5, `resetChat's Object.assign(chat, {…}) not found in ${dir}: this test reads the per-project fields from it.`);
});

test('no async action of the panel uses the project or session on screen after an await', () => {
  const found = afterAwait();
  assert.deepEqual(found, [], `${found.join('\n')}\nThese lines use the project (or session) on screen after an await. The owner may have switched project or signed out meanwhile. Capture the project/session before the first await (const repo = chat.repo; const cache = chat.etags; const project = app.current;) and use the captured value; check it is still current after the await (gone(), here(), === repo) before touching the screen, and write a project's marks with markFor(repo, …), never through chat.* after an await.`);
});
