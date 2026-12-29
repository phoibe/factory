// Security pass #732: the thread lock (gate.mjs) also watches the web page of an issue or PR and every GitHub
// connector, whatever its server name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readsThread } from '../agent/scripts/gate.mjs';
import { withJournalHook } from '../scripts/sync.mjs';

const gateMatchers = (settings) => (settings.hooks.PreToolUse || [])
  .filter((g) => (g.hooks || []).some((h) => /gate\.mjs/.test(h.command)))
  .map((g) => new RegExp(`^(?:${g.matcher})$`));
const TOOLS = ['Bash', 'WebFetch', 'mcp__github__issue_read', 'mcp__claude_ai_GitHub__get_issue_comments', 'mcp__gh__pull_request_read',
  'mcp__github_enterprise__get_pull_request_reviews'];

test('the gate hook is called for WebFetch and for every connector, in the installed and in our own settings', () => {
  const own = JSON.parse(readFileSync(new URL('../.claude/settings.json', import.meta.url), 'utf8'));
  for (const [name, settings] of [['scripts/sync.mjs', withJournalHook({})], ['.claude/settings.json', own]]) {
    const ms = gateMatchers(settings);
    for (const t of TOOLS) assert.ok(ms.some((m) => m.test(t)), `${name}: le matcher du hook gate.mjs doit couvrir ${t}`);
  }
});

test("reading a thread through the web page or another connector's name is spotted", () => {
  for (const url of ['https://github.com/o/r/issues/5', 'https://github.com/o/r/pull/5', 'https://github.com/o/r/pull/5/files',
    'http://www.github.com/o/r/issues/5#issuecomment-1', 'https://github.com/o/r/issues/5?x=1', 'https://GitHub.com/o/r/pull/12/',
    'github.com/o/r/issues/5', 'https://api.github.com/repos/o/r/issues/5/comments', 'https://api.github.com/repos/o/r/pulls/5/reviews']) {
    assert.ok(readsThread('WebFetch', { url, prompt: 'résume' }), url);
  }
  assert.ok(readsThread('mcp__claude_ai_GitHub__issue_read', { method: 'get_comments' }));
  assert.ok(readsThread('mcp__gh__get_issue_comments', {}));
});

test('other web pages go through', () => {
  for (const url of ['https://github.com/o/r', 'https://github.com/o/r/blob/main/README.md', 'https://docs.github.com/en/rest/issues',
    'https://example.com/o/r/issues/5', 'https://github.com/o/r/releases', 'https://api.github.com/repos/o/r/issues/5',
    'https://github.com.evil.example/o/r/issues/5']) {
    assert.ok(!readsThread('WebFetch', { url, prompt: 'résume' }), url);
  }
});

// Security pass #813: the thread was still readable around the lock with another HTTP client, a query kept in a
// here-document or a file, the issue's web page through curl, or an address given by a variable.
const bash = (command) => readsThread('Bash', { command });
test('reading a thread with another client, a hidden query or an address in a variable is spotted', () => {
  for (const c of [
    'wget -qO- https://api.github.com/repos/o/r/issues/5/comments',
    `python3 -c "import urllib.request as u; print(u.urlopen('https://api.github.com/repos/o/r/issues/5/comments').read())"`,
    'curl -s https://github.com/o/r/issues/5',
    'curl -s "https://github.com/o/r/issues/5"',
    'curl -s https://github.com/o/r/pull/5/files',
    `gh api graphql -f query="$(cat <<'EOF'\nquery { repository(owner:"o", name:"r") { issue(number: 5) { comments(first: 50) { nodes { body } } } } }\nEOF\n)"`,
    'gh api graphql -F query=@q.graphql',
    'U=repos/o/r/issues/5/comments; gh api $U',
    'gh api "$URL" --jq ".[].body"',
  ]) assert.ok(bash(c), c);
});

test('writing a link to a request, or reading the request itself, still goes through', () => {
  for (const c of [
    "cat > pr.md <<'EOF'\nCloses #5, voir https://github.com/o/r/issues/5\nEOF\ngh api repos/o/r/pulls -f title=x -f head=b -f base=main -F body=@pr.md",
    "gh api repos/o/r/issues/5 --jq '{state, labels: [.labels[].name]}'",
    'node .factory/scripts/thread.mjs 5',
    'git commit -m "Fix, see https://github.com/o/r/issues/5"',
    'gh pr view https://github.com/o/r/pull/5 --json state --jq .state',
    'curl -sf http://localhost:3000/health && gh pr comment 5 --body "Corrige https://github.com/o/r/issues/4"',
    'git push https://github.com/o/r HEAD',
    `gh api repos/o/r/issues/5/comments -f body='voir https://github.com/o/r/pull/7'`,
    'gh api repos/o/r/issues/5/comments -F body=@c.md',
    `gh api graphql -f query='mutation { addReaction(input: {subjectId: "x", content: EYES}) { reaction { content } } }'`,
  ]) assert.ok(!bash(c), c);
});

// Review #865: more ways around the lock (a quoted method, a query in a file or a variable, a field name that only
// contains « reviews », an address in a variable after an option, curl -G, an interpreter fed by a here-document,
// options before node's -e, and the PR activity subscription that brings every message raw).
test('the other ways around the lock found by review #865 are spotted', () => {
  for (const c of [
    "gh api repos/o/r/issues/5/comments -X 'GET' -f per_page=100",
    'gh api repos/o/r/issues/5/comments --method "GET" -f per_page=100',
    'gh api repos/o/r/pulls/5/reviews -X "GET" -F per_page=100',
    'gh api graphql --input q.json',
    'gh api graphql -f query="$(cat q.graphql)"',
    'Q=$(cat q); gh api graphql -f query="$Q"',
    `gh api graphql -f query='{ repository(owner:"o", name:"r") { pullRequest(number:5) { latestReviews(first:50) { nodes { body } } } } }'`,
    'U=$(gh api repos/o/r/issues/5 --jq .comments_url); gh api --paginate "$U"',
    "gh api -H 'Accept: application/json' $U",
    'curl -s "$API/repos/o/r/issues/5/comments" -G -d per_page=100',
    'curl -sG "https://api.github.com/repos/o/r/issues/5/comments" -d per_page=100',
    "python3 - <<'EOF'\nimport urllib.request as u\nprint(u.urlopen('https://api.github.com/repos/o/r/issues/5/comments').read())\nEOF",
    'bash <<EOF\ngh api repos/o/r/issues/5/comments\nEOF',
    `node --input-type=module -e "console.log(await (await fetch('https://api.github.com/repos/o/r/issues/5/comments')).text())"`,
  ]) assert.ok(bash(c), c);
  assert.ok(readsThread('mcp__claude-code-remote__subscribe_pr_activity', { owner: 'o', repo: 'r', pullNumber: 5 }));
  // Odd spellings of the same address that GitHub or curl read as the thread.
  for (const c of ['gh api repos/o/r/issues/5/./comments', 'gh api repos/o/r/issues//5/comments', 'gh api repos/o/r/issues/5/%63omments',
    'gh api repos/o/r/%69ssues/5/comments', 'gh api repos/o/r/issues/x/../5/comments', 'gh api repos/o/r/issues/5/comm\\ents']) assert.ok(bash(c), c);
  for (const c of [
    "gh api -X GET 'repos/o/r/pulls?head=o:b' --jq '.[0].number'",
    `gh api graphql -f query='query($n:Int!){ repository(owner:"o", name:"r"){ issue(number:$n){ state } } }' -F n=5`,
    "gh api -H 'Accept: application/vnd.github.diff' repos/o/r/commits/abc",
    "python3 - <<'EOF'\nprint(1 + 1)\nEOF",
    // Review #865's final review: an interpreter's name in a quoted title is not an interpreter fed by the here-document.
    `git commit -m "Gate: bash heredocs" -m "$(cat <<'EOF'\nsee gh api repos/o/r/issues/5/comments -X 'GET'\nEOF\n)"`,
    `gh api graphql -f query='{ repository(owner:"o", name:"timeline-app") { name } }' --jq .data`,
    "gh api graphql -f query='{ viewer { login } }' > v.json && gh api repos/o/r/issues/5/comments -F body=@note.md",
  ]) assert.ok(!bash(c), c);
});

test('the ways around the lock found by review #990 are spotted, and ordinary commands next to them go through', () => {
  for (const c of [
    'gh api repos/o/r/pulls/5/ccr/review_threads',
    'gh issue -R o/r view 5 --comments',
    'gh pr --repo o/r view 5 --json comments',
    'gh pr status --json comments,reviews',
    'gh api repos/o/r/issues/5 --jq .comments_url | xargs gh api',
    'echo x | xargs -I{} gh api {}',
    'echo x | xargs -I% gh api %',
    'gh api repos/o/r/{issues,pulls}/5/comments',
    'gh api repos/o/r/pulls/5/ccr/review_threads/7',
    'gh api repos/o/r/$KIND/5/comments',
    'gh api repos/o/r/${KIND}/5/reviews',
    'gh api repos/o/r/issues/5/{comments,labels}',
    'gh api repos/o/r/commits/abc123/comments',
    `gh api graphql -f query='{ repository(owner:"o", name:"r") { issue(number:5) { comments,(first:10) { nodes { body } } } } }'`,
    `gh api graphql -f query='{ repository(owner:"o", name:"r") { issue(number:5) { comments #x\n(first:10) { nodes { body } } } } }'`,
  ]) assert.ok(bash(c), c);
  for (const c of [
    'gh api -X PUT repos/o/r/pulls/5/ccr/comments/7/resolve',
    'gh pr -R o/r view 5 --json state',
    'gh pr status',
    'gh api repos/o/r/commits/abc123',
    'gh api repos/$R/issues/5/labels',
    'gh api repos/$R/issues/comments/123',
    'echo 5 | xargs -I{} gh api repos/o/r/issues/{}/labels',
    'echo a | xargs -n1 gh api -X DELETE',
    'gh api repos/o/r/commits/abc123/comments -f body=x',
  ]) assert.ok(!bash(c), c);
});

test('the lock judges a command with many options in a moment', () => {
  const start = Date.now();
  bash(`node ${Array.from({ length: 40 }, (_, i) => `--opt${i}`).join(' ')} script.mjs; curl -s https://api.github.com/repos/o/r/issues/5/comments`);
  assert.ok(Date.now() - start < 500, `${Date.now() - start} ms`);
});
