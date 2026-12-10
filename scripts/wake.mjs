#!/usr/bin/env node
// The factory's wake-up (workflow wake.yml, issue #754). GitHub's own 5-minute schedule of a project's factory.yml
// skips ticks, sometimes for an hour: then nothing notices a stage that froze. A scheduler outside GitHub dispatches
// wake.yml every 5 minutes, and this script sends each factory project's guard a tick ({"tick":true}) unless GitHub's
// own scheduled tick ran less than 4 minutes ago. The projects are read with the owner's key (secret
// FACTORY_RUNNERS_TOKEN, as scripts/runners.mjs); the factory itself is woken with its own GITHUB_TOKEN.
import { fileURLToPath } from 'node:url';
import { github } from './lib/github.mjs';
import { repoKey } from './lib/runners.mjs';
import { keyClient } from './runners.mjs';
import { TICK_PAYLOAD } from './lib/tick.mjs';

const RECENT_MS = 4 * 60_000; // a scheduled tick younger than this already did the guard's work

// The factory is public: its logs are too. A project is named by its hash only, and an error by its HTTP status only
// (GitHub's error texts carry the repository's path), exactly like scripts/runners.mjs.
const status = (e) => (e?.rateLimited || /rate limit/i.test(String(e?.message)) ? 'rate-limit' : /-> (\d{3})/.exec(String(e?.message || e))?.[1] || 'network');

// Wakes one repository's guard. Returns 'woken', 'skipped' or 'absent' (no factory.yml); throws on a refused call.
async function wakeOne(request, fullName, branch, now) {
  const base = `/repos/${fullName}/actions/workflows/factory.yml`;
  const runs = await request('GET', `${base}/runs?event=schedule&per_page=1`); // one page: only the newest scheduled run is read
  if (!runs) return 'absent';
  const last = Date.parse(runs.workflow_runs?.[0]?.created_at || '');
  if (!Number.isNaN(last) && now() - last < RECENT_MS) return 'skipped';
  await request('POST', `${base}/dispatches`, { ref: branch, inputs: { payload: TICK_PAYLOAD } });
  return 'woken';
}

// `keyApi`: null without the key, else { repos() -> { ok, status, repos }, request(method, path, body) } (keyClient).
// `own`: the factory's own client { repo: 'owner/name', branch, request(method, path, body) }.
export async function wakeAll({ keyApi, own, now = () => Date.now(), log = console.log }) {
  const out = { woken: 0, skipped: 0, failed: 0 };
  const count = (result) => { if (result === 'woken') out.woken++; else if (result === 'skipped') out.skipped++; };
  let ownListed = false;
  if (!keyApi) log('no FACTORY_RUNNERS_TOKEN: only the factory is woken');
  else {
    const listed = await keyApi.repos();
    if (!listed.ok) log(`key refused or GitHub did not answer (${listed.status}): only the factory is woken`);
    for (const repo of listed.ok ? listed.repos : []) {
      const isOwn = repo.full_name === own.repo;
      if (isOwn) ownListed = true;
      const tag = isOwn ? 'factory' : await repoKey(String(repo.id));
      try {
        const result = await wakeOne(keyApi.request, repo.full_name, repo.default_branch, now);
        count(result);
        if (result !== 'absent') log(`${tag}: ${result}`);
      } catch (e) {
        out.failed++;
        log(`${tag}: not woken (${status(e)})`);
      }
    }
  }
  if (!ownListed) {
    try {
      const result = await wakeOne(own.request, own.repo, own.branch, now);
      count(result);
      log(`factory: ${result}`);
    } catch (e) {
      out.failed++;
      log(`factory: not woken (${status(e)})`);
    }
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const key = (process.env.FACTORY_RUNNERS_TOKEN || '').trim();
  const gh = github({ token: process.env.GITHUB_TOKEN, repo: process.env.GITHUB_REPOSITORY });
  const own = { repo: process.env.GITHUB_REPOSITORY, branch: process.env.GITHUB_REF_NAME || 'main', request: gh.request };
  wakeAll({ keyApi: key ? keyClient(key) : null, own })
    .then(({ woken, skipped, failed }) => console.log(`woken: ${woken}; skipped: ${skipped}; failed: ${failed}`))
    .catch((e) => { console.error(`wake-up stopped (${status(e)})`); process.exit(1); });
}
