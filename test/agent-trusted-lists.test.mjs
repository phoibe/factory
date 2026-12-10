// Issue #732: on a public project, anyone can open an issue or a PR. A listing of the project's issues or PRs that the
// agent reads keeps only the items of the owner, his team and the factory (as agent/stages/audit.md does): the title or
// text of an outsider's request never reaches the agent, nor the owner through it.
// Issue #738: on an organisation's project, a member or collaborator who can only read is an outsider too. GitHub's
// author_association does not say it, so each such listing prints « <login> <rest> » on one line and is piped into
// writers.mjs, which keeps <rest> only for people who can write. The line is made one line (gsub of every line break) so
// a title cannot forge a second line in the name of someone trusted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { instructionCommands, listingOf, parseGhApi } from './gh-commands.mjs';

// The filter to write in the --jq of every such listing, word for word.
export const TRUSTED = '(.author_association == "OWNER" or .author_association == "MEMBER" or .author_association == "COLLABORATOR" or .user.login == "github-actions[bot]" or .user.login == "claude[bot]")';
// A PR whose branch is in the project itself was pushed by someone allowed to write there.
const SAME_REPO = '.head.repo.full_name == .base.repo.full_name';
// The listing's output goes through the write-permission filter.
export const WRITERS_PIPE = /\|\s*node \.factory\/scripts\/writers\.mjs\b/;
// Each printed line starts with its author's login…
export const LOGIN_FIRST = '"\\(.user.login) ';
// …and ends as one line: no line break of the title (or of anything else) can start a forged line.
export const ONE_LINE = '| gsub("[\\r\\n\\u2028\\u2029]"; " ")';

export const untrustedListing = (cmd) => {
  const kind = !cmd.writes && listingOf(cmd.endpoint);
  if (!kind) return false;
  if (kind === 'pulls' && cmd.jq.includes(SAME_REPO)) return false;
  return !(cmd.jq.includes(`select(${TRUSTED})`) || cmd.jq.includes(TRUSTED))
    || !cmd.jq.includes(LOGIN_FIRST) || !cmd.jq.trimEnd().endsWith(ONE_LINE) || !WRITERS_PIPE.test(cmd.text);
};

// A command as instructionCommands() gives it: its words, and its whole text.
const read = (c) => ({ ...parseGhApi(c), text: c });
const piped = (jq) => `--jq '.[] | select(${TRUSTED}) | ${jq} ${ONE_LINE}' | node .factory/scripts/writers.mjs`;

test('the checker spots a listing that lets outsiders through, and accepts the filtered ones', () => {
  for (const c of [`gh api --paginate "R/issues?state=closed&per_page=100" --jq '.[] | "#\\(.number) \\(.title)"'`,
    'gh api --paginate "R/pulls?state=open&per_page=100"', `gh api --paginate "repos/<repo>/issues?state=open" --jq '.[] | select(.author_association == "OWNER") | .title'`,
    `gh api --paginate "R/issues?state=all&per_page=100" --jq '.[] | select(.pull_request == null)'`,
    // #738: the association alone lets a read-only member through.
    `gh api --paginate "R/issues?state=all&per_page=100" --jq '.[] | select(${TRUSTED}) | "#\\(.number) \\(.title)"'`,
    // no login to check, or a title that can break the line, or no filter after all
    `gh api --paginate "R/issues?state=all&per_page=100" --jq '.[] | select(${TRUSTED}) | "#\\(.number) \\(.title)" ${ONE_LINE}' | node .factory/scripts/writers.mjs`,
    `gh api --paginate "R/issues?state=all&per_page=100" --jq '.[] | select(${TRUSTED}) | "\\(.user.login) #\\(.number) \\(.title)"' | node .factory/scripts/writers.mjs`,
    `gh api --paginate "R/issues?state=all&per_page=100" ${piped('"\\(.user.login) #\\(.number) \\(.title)"').replace(/\| node .*$/, '| sort')}`,
    `gh api --paginate "R/pulls?state=open&per_page=100" --jq '.[] | select(${TRUSTED}) | "\\(.user.login) #\\(.number)" ${ONE_LINE}'`]) {
    assert.ok(untrustedListing(read(c)), c);
  }
  for (const c of [`gh api --paginate "R/issues?state=all&per_page=100" ${piped('"\\(.user.login) #\\(.number) \\(.title)"')}`,
    `gh api --paginate "repos/<factory>/issues?state=all&per_page=100" ${piped('"\\(.user.login) #\\(.number) \\(.title)"')} --repo <factory>`,
    `gh api --paginate "R/pulls?state=open&per_page=100" --jq '.[] | select(${SAME_REPO}) | "#\\(.number) \\(.head.ref)"'`,
    'gh api R/issues -f title=x -F body=@issue.md', 'gh api --paginate "R/issues/<n>/comments?per_page=100"']) {
    assert.ok(!untrustedListing(read(c)), c);
  }
});

test("every listing of issues or PRs in the agent's instructions keeps only the owner's, his team's and the factory's", () => {
  const bad = instructionCommands().filter(untrustedListing)
    .map((c) => `${c.where}: "${c.text}" lists the requests of anyone: on a public project, an outsider's title reaches the agent, and on an organisation's, a read-only member's. Write its --jq as '.[] | select(${TRUSTED}) | "\\(.user.login) …" ${ONE_LINE}' and pipe it into | node .factory/scripts/writers.mjs (for PRs, select(${SAME_REPO}) also does).`);
  assert.deepEqual(bad, [], bad.join('\n'));
});
