// Hunt #990 (#881, #915, #967, #975; rule « Une étape du relais doit survivre… »): a GitHub call that failed was read as an
// answer (« no preview », « 0 problem », « none waits ») and a change went live without its recette. In the engine, a
// `.catch(…)` that gives a value in place of GitHub's answer rethrows the outage first (stopOnOutage, isGitHubDown,
// isRateLimited), or says on its line why that value is the safe one: `// safe value: <why>`.
// SETTLED lists the lines that stood when the rule was made (those that decided something were corrected): a line that
// changes, or a new one, is not on it and must follow the rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.env.ENGINE_DIR || new URL('../', import.meta.url).pathname;
const SETTLED = new Set(JSON.parse(readFileSync(new URL('./fixtures/settled-catches.json', import.meta.url), 'utf8')));
// `.catch(() => null)`, `.catch((e) => [])`, `.catch(() => ({ failed: true }))`…: a literal takes the answer's place. A
// `{ … }` handler is a block, judged when it returns such a value.
const VALUE = String.raw`(?:\(?(?:null|undefined|true|false|\[\]|''|""|0)\)?|\(\{[^}]*\}\))`;
const SWALLOWS = new RegExp(String.raw`\.catch\((?:async )?(?:\(\w*\)|\w+) => (?:${VALUE}\)|\{[^{}]*return ${VALUE};? ?\})|(?:= |\()await [^;]*\.catch\((?:\(\w*\)|\w+) => \{\s*\}\)`);
const RETHROWS = /isRateLimited|isGitHubDown|stopOnOutage|\/\/ safe value: \S/;
export const swallowed = (text) => text.split('\n').filter((l) => /\bgh\.\w+/.test(l) && SWALLOWS.test(l) && !RETHROWS.test(l)).map((l) => l.trim());

const files = ['scripts', 'scripts/lib', 'scripts/relay'].flatMap((d) => { try { return readdirSync(join(root, d)).filter((f) => f.endsWith('.mjs')).map((f) => `${d}/${f}`); } catch { return []; } });
const found = files.flatMap((f) => swallowed(readFileSync(join(root, f), 'utf8')).map((l) => `${f}: ${l}`));

test('the scan sees a failure turned into an answer, and lets the outage rethrown or explained through', () => {
  for (const l of ["const e = (await gh.recentDeployments?.().catch(() => null)) || [];", 'const x = await gh.listAwaiting().catch(() => []);', 'await gh.getRepo().catch((e) => { log(e); return null; });', 'const r = await gh.getRepo().catch(e => (null));', 'const r = await gh.getRepo().catch(() => {});']) assert.equal(swallowed(l).length, 1, l);
  for (const l of ['await gh.getRepo().catch(stopOnOutage);', "await gh.x().catch((e) => { if (isRateLimited(e) || isGitHubDown(e)) throw e; return null; });", 'await gh.x().catch(() => null); // safe value: the card then says « unknown »', 'await gh.removeLabel(1, l).catch(() => {});']) assert.equal(swallowed(l).length, 0, l);
});

test("in the engine, a GitHub call that failed is never read as an answer", () => {
  const bad = found.filter((l) => !SETTLED.has(l));
  assert.deepEqual(bad, [], `Une panne de GitHub y devient une réponse : relancez d'abord l'erreur (.catch(stopOnOutage)), ou dites sur la ligne pourquoi la valeur est sûre (// safe value: …).\n${bad.join('\n')}`);
});

test('the settled list holds only lines still in the engine', { skip: Boolean(process.env.ENGINE_DIR) }, () => {
  assert.deepEqual([...SETTLED].filter((l) => !found.includes(l)), []);
});
