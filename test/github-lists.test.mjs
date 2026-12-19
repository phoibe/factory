// A GitHub list is cut: 30 items unless asked for more, then page by page (cases #611, #721, #497). Whoever reads
// one page takes it for the whole list. The agent's commands read every page; the code reads every page, or says on
// the line why one page is enough.
// AGENT_DIR / CODE_ROOT: another copy of agent/ or of the repository (to replay a past version).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ROOT, instructionCommands, isList, parseGhApi } from './gh-commands.mjs';

const CODE_ROOT = process.env.CODE_ROOT || ROOT;

// A reading `gh api` on a list, without --paginate and not asking for one item only.
export const cutRead = (cmd) => !cmd.writes && isList(cmd.endpoint) && !cmd.paginate && !/(^|&)per_page=1(&|$)/.test(cmd.query);

test('the checker spots a list read on one page, and lets the others through', () => {
  for (const c of ['gh api R/pulls/<n>/commits --jq \'.[] | .sha\'', 'gh api "R/pulls?state=open"', 'gh api R/pulls/<numéro>/files',
    'gh api "repos/<repo>/issues?state=open&per_page=100" --jq \'.[]\'', 'gh api R/commits/<sha>/check-runs', 'gh api -X GET R/issues -f state=closed']) {
    assert.ok(cutRead(parseGhApi(c)), c);
  }
  for (const c of ['gh api --paginate "R/pulls/<n>/commits?per_page=100"', 'gh api "R/issues?state=all&per_page=100" --paginate --jq \'.[]\'',
    'gh api R/issues/<n>/comments -F body=@fichier.md', "gh api R/issues/<n>/labels -f 'labels[]=factory:checks'",
    'gh api -X DELETE R/issues/<n>/labels/factory:running', 'gh api R/pulls -f title=x -f head=b', 'gh api R/issues/<n>',
    'gh api "repos/<dépôt>/deployments?per_page=1"', 'gh api repos/<repo> --jq .homepage', 'gh api R/commits/<sha> -H "Accept: x"']) {
    assert.ok(!cutRead(parseGhApi(c)), c);
  }
});

test("every list the agent's instructions read is read on all its pages", () => {
  const bad = instructionCommands().filter(cutRead)
    .map((c) => `${c.where}: "${c.text}" without --paginate returns the first 30 items only and the agent will take them for the whole list. Write: gh api --paginate "…?per_page=100" --jq '…' (or ?per_page=1 to know whether one exists).`);
  assert.deepEqual(bad, [], bad.join('\n'));
});

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith('.mjs')) out.push(p);
  }
  return out;
}

// Read on all its pages: through paginate(…), or a loop that moves `page=`. Or one item asked (per_page=1), or a
// reason written on the line.
export const pagedLine = (line) => /paginate\(/.test(line) || /[?&]page=\$\{/.test(line) || /per_page=1(?!\d)/.test(line)
  || /\/\/ one page: \S/.test(line);

test('the checker spots a one-page read in code, and lets the paged ones through', () => {
  assert.ok(!pagedLine("request('GET', '/repos/{repo}/issues/events?per_page=100')"));
  assert.ok(!pagedLine('cachedGet(`/repos/${repo}/issues?state=closed&per_page=100`)'));
  assert.ok(!pagedLine('cachedGet(`/repos/${repo}/issues?per_page=100&page=1`)'));
  assert.ok(pagedLine("paginate('/repos/{repo}/pulls?state=open&per_page=100')"));
  assert.ok(pagedLine('cachedGet(`/repos/${repo}/issues?per_page=100&page=${page}`)'));
  assert.ok(pagedLine('api(`/repos/${repo}/commits?path=x&per_page=1`)'));
  assert.ok(pagedLine("request('GET', '/repos/{repo}/labels?per_page=100'), // one page: the newest 100 are enough"));
  assert.ok(!pagedLine("request('GET', '/repos/{repo}/labels?per_page=100'), // one page:"));
});

test('every list the code reads is read on all its pages, or says why one page is enough', () => {
  const files = ['scripts', 'panel', join('agent', 'scripts')].flatMap((d) => walk(join(CODE_ROOT, d)));
  const bad = [];
  for (const file of files) {
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      // Review #813: also `per_page: '100'` in a URLSearchParams object (listIssues read one page only).
      if (/per_page['"]?\s*[:=]/.test(line) && !pagedLine(line)) bad.push(`${relative(CODE_ROOT, file)}:${i + 1}: this list is read on one page only. If more than one page can exist, read it with paginate(…) (scripts/lib/github.mjs) or loop until an empty page, and say what the screen shows for the part not read. If one page is really enough, say why on the line: // one page: <reason>.`);
    });
  }
  assert.deepEqual(bad, [], bad.join('\n'));
});

// Hunt #813, family « une liste lue sur une seule page, ou arrêtée au nombre annoncé » (#783, #770, #553, #586): a page
// shorter than asked is not the last one (GitHub drops hidden or spam items after cutting its pages), and a count
// GitHub announces may be stale. The reading stops on an empty page only.
export const shortPageStop = (line) => /\.length\s*<\s*(?:30|50|100|PER_PAGE|perPage)\b/.test(line) && /\b(?:break|return)\b/.test(line)
  || /\bpage\s*<=?\s*Math\.ceil\(/.test(line)
  // A page count computed from a count GitHub announced (review #865: `pages = Math.ceil(issue.comments / 100)`).
  || (/Math\.ceil\([^;]*\/\s*(?:30|50|100|PER_PAGE|perPage)\s*\)/.test(line) && !/\/\/ last pages: \S/.test(line));

test('the short-page check sees a stop on a short page or on a count, not on an empty page', () => {
  assert.ok(shortPageStop('    if (batch.length < 100) break;'));
  assert.ok(shortPageStop('      if (items.length < 100) return all;'));
  assert.ok(shortPageStop('  for (let page = 1; page <= Math.ceil(d.comments / 100); page++) {'));
  assert.ok(shortPageStop('      const pages = Math.max(1, Math.ceil((issue.comments || 0) / 100));'));
  assert.ok(!shortPageStop('    if (!batch.length) break;'));
  assert.ok(!shortPageStop('  if (list.length < 3) return null;'));
});

test('no list stops its reading on a short page or on a count GitHub announced', () => {
  const files = ['scripts', 'panel', join('agent', 'scripts')].flatMap((d) => walk(join(CODE_ROOT, d)));
  const bad = [];
  for (const file of files) {
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      if (shortPageStop(line)) bad.push(`${relative(CODE_ROOT, file)}:${i + 1}: the reading stops on a short page or on a count. GitHub may cut a page short and still have more: stop on an empty page only (if (!page.length) break;).`);
    });
  }
  assert.deepEqual(bad, [], bad.join('\n'));
});
