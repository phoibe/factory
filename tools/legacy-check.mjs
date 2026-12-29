#!/usr/bin/env node
// One-off check of issue #991, removed with the code it clears: on every project the owner's key sees, are the three
// former passages finished (the `preprod` branch, a project's own scheduled wake-up, the old marker of the questions)?
// It only reads. The factory is public, its logs too: counts only, never a project's name nor GitHub's error text.
// What cannot be read is « not read », never finished; a repository the key cannot open is « unknown ».
import { fileURLToPath } from 'node:url';
import { github } from '../scripts/lib/github.mjs';
import { keyClient } from '../scripts/runners.mjs';
import { AGENT_MARKER, SESSION_MARKER, ROUND_RE } from '../scripts/lib/labels.mjs';
import { trustedAuthor } from '../scripts/lib/trust.mjs';
import { isRateLimited } from '../scripts/lib/ratelimit.mjs';

const OLD_ROUND = '<!-- factory-upstream stage=';
const status = (e) => /-> (\d{3})/.exec(String(e?.message || e))?.[1] || 'network';
function text(file) {
  if (!file.content) throw new Error('no text'); // too large for GitHub to send
  return Buffer.from(file.content, 'base64').toString('utf8');
}

// 'done', 'left', or 'unread' when a read fails. A rate limit stops the whole check.
async function passage(look) {
  try { return (await look()) ? 'left' : 'done'; } catch (e) {
    if (isRateLimited(e)) throw e;
    return 'unread';
  }
}

async function checkProject(gh, repo, owner) {
  const r = `/repos/${repo}`;
  const read = (path) => gh.request('GET', `${r}${path}`); // null: 404
  // The root first: a 404 on the settings alone would not tell a project without the factory from one the key cannot open.
  const followed = await passage(async () => {
    if (!(await read('/contents'))) throw new Error('no access');
    return read('/contents/factory.config.json');
  });
  if (followed !== 'left') return { status: followed === 'done' ? 'notFollowed' : 'unknown' };

  let implied = false;
  const preprod = await passage(async () => {
    if (await read('/git/ref/heads/preprod')) return true;
    try { return (await gh.paginate(`${r}/pulls?state=open&base=preprod&per_page=100`)).length > 0; } catch (e) {
      // The key may not hold « Pull requests »: GitHub closes the PRs of a deleted branch, so its absence settles it.
      if (isRateLimited(e) || !['403', '404'].includes(status(e))) throw e;
      implied = true;
      return false;
    }
  });
  const schedule = await passage(async () => {
    const file = await read('/contents/.github/workflows/factory.yml');
    return file && text(file).split('\n').some((l) => !/^\s*#/.test(l) && /\bschedule\b/.test(l)); // however the key is written
  });
  const round = await passage(async () => {
    for (const stage of ['grilling', 'spec']) {
      const file = await read(`/contents/.factory/stages/${stage}.md`);
      if (!file || !text(file).includes('<!-- factory-round -->') || text(file).includes('factory-upstream')) return true;
    }
    for (const issue of await gh.paginate(`${r}/issues?state=open&per_page=100`)) {
      if (issue.pull_request) continue;
      const said = (await gh.paginate(`${r}/issues/${issue.number}/comments?per_page=100`)).filter((c) => trustedAuthor(c, owner)).map((c) => String(c.body || ''));
      const at = said.findLastIndex((b) => b.includes(AGENT_MARKER) && !b.includes(SESSION_MARKER) && ROUND_RE.test(b));
      if (at >= 0 && said[at].includes(OLD_ROUND) && said.slice(at + 1).every((b) => b.includes(AGENT_MARKER))) return true;
    }
    return false;
  });
  return { status: 'followed', preprod, schedule, round, implied };
}

// `keyApi`: { repos() } of keyClient; `clientFor(fullName)`: a GitHub client of that project. null: the listing was refused.
export async function checkLegacy({ keyApi, clientFor, log = console.log }) {
  const listed = await keyApi.repos();
  if (!listed.ok) { log('key refused or no answer: nothing checked'); return null; }
  const out = { listed: listed.repos.length, followed: 0, notFollowed: 0, unknown: 0, preprod: { left: 0, unread: 0, implied: 0 }, schedule: { left: 0, unread: 0 }, round: { left: 0, unread: 0 } };
  for (const { full_name: repo } of listed.repos) {
    const found = await checkProject(clientFor(repo), repo, repo.split('/')[0]);
    out[found.status]++;
    for (const k of ['preprod', 'schedule', 'round']) if (found[k] in out[k]) out[k][found[k]]++;
    if (found.implied) out.preprod.implied++;
  }
  log(`listed: ${out.listed}; followed: ${out.followed}; not followed: ${out.notFollowed}; unknown: ${out.unknown}`);
  log(`former branch: left ${out.preprod.left}, not read ${out.preprod.unread}, pull list refused ${out.preprod.implied}`);
  log(`own schedule: left ${out.schedule.left}, not read ${out.schedule.unread}`);
  log(`old round marker: left ${out.round.left}, not read ${out.round.unread}`);
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const key = (process.env.FACTORY_RUNNERS_TOKEN || '').trim();
  if (!key) { console.error('no key: nothing checked'); process.exit(1); }
  checkLegacy({ keyApi: keyClient(key), clientFor: (repo) => github({ token: key, repo }) })
    .then((out) => { if (!out) process.exitCode = 1; })
    .catch((e) => { console.error(`check stopped (${isRateLimited(e) ? 'rate-limit' : status(e)})`); process.exit(1); });
}
