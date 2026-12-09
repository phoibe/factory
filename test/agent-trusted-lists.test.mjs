// Issue #732: on a public project, anyone can open an issue or a PR. A listing of the project's issues or PRs that the
// agent reads keeps only the items of the owner, his team and the factory (as agent/stages/audit.md does): the title or
// text of an outsider's request never reaches the agent, nor the owner through it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { instructionCommands, listingOf, parseGhApi } from './gh-commands.mjs';

// The filter to write in the --jq of every such listing, word for word.
export const TRUSTED = '(.author_association == "OWNER" or .author_association == "MEMBER" or .author_association == "COLLABORATOR" or .user.login == "github-actions[bot]" or .user.login == "claude[bot]")';
// A PR whose branch is in the project itself was pushed by someone allowed to write there.
const SAME_REPO = '.head.repo.full_name == .base.repo.full_name';

export const untrustedListing = (cmd) => {
  const kind = !cmd.writes && listingOf(cmd.endpoint);
  if (!kind) return false;
  return !(cmd.jq.includes(TRUSTED) || (kind === 'pulls' && cmd.jq.includes(SAME_REPO)));
};

test('the checker spots a listing that lets outsiders through, and accepts the filtered ones', () => {
  for (const c of [`gh api --paginate "R/issues?state=closed&per_page=100" --jq '.[] | "#\\(.number) \\(.title)"'`,
    'gh api --paginate "R/pulls?state=open&per_page=100"', `gh api --paginate "repos/<repo>/issues?state=open" --jq '.[] | select(.author_association == "OWNER") | .title'`,
    `gh api --paginate "R/issues?state=all&per_page=100" --jq '.[] | select(.pull_request == null)'`]) {
    assert.ok(untrustedListing(parseGhApi(c)), c);
  }
  for (const c of [`gh api --paginate "R/issues?state=all&per_page=100" --jq '.[] | select(${TRUSTED}) | "#\\(.number) \\(.title)"'`,
    `gh api --paginate "R/pulls?state=open&per_page=100" --jq '.[] | select(${SAME_REPO}) | "#\\(.number) \\(.head.ref)"'`,
    'gh api R/issues -f title=x -F body=@issue.md', 'gh api --paginate "R/issues/<n>/comments?per_page=100"']) {
    assert.ok(!untrustedListing(parseGhApi(c)), c);
  }
});

test("every listing of issues or PRs in the agent's instructions keeps only the owner's, his team's and the factory's", () => {
  const bad = instructionCommands().filter(untrustedListing)
    .map((c) => `${c.where}: "${c.text}" lists the requests of anyone: on a public project, an outsider's title reaches the agent. Add to its --jq: select(${TRUSTED}) (for PRs, select(${SAME_REPO}) also does).`);
  assert.deepEqual(bad, [], bad.join('\n'));
});
