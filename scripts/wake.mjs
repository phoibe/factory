#!/usr/bin/env node
// The factory's heartbeat (workflow wake.yml, issues #754 and #792): the only regular wake-up of every project, besides
// its GitHub events. GitHub's own 5-minute schedule skips ticks, sometimes for an hour, so projects have none: each run
// of wake.yml starts the next one 5 minutes later (#959), and this script sends each factory project's guard a
// tick ({"tick":true}). `--watch`: only looks whether that chain still runs (lib/wake-watch.mjs).
// The projects are read with the owner's key (secret FACTORY_RUNNERS_TOKEN, as scripts/runners.mjs); the factory itself is woken with its own GITHUB_TOKEN.
import { fileURLToPath } from 'node:url';
import { github } from './lib/github.mjs';
import { repoKey } from './lib/runners.mjs';
import { keyClient } from './runners.mjs';
import { TICK_PAYLOAD } from './lib/tick.mjs';
import { watchWake } from './lib/wake-watch.mjs';

// The factory is public: its logs are too. A project is named by its hash only, and an error by its HTTP status only
// (GitHub's error texts carry the repository's path), exactly like scripts/runners.mjs.
const status = (e) => (e?.rateLimited || /rate limit/i.test(String(e?.message)) ? 'rate-limit' : /-> (\d{3})/.exec(String(e?.message || e))?.[1] || 'network');

// Wakes one repository's guard. Returns 'woken' or 'absent' (no factory.yml: GitHub answers 404); throws on a refused call.
async function wakeOne(request, fullName, branch) {
  try {
    await request('POST', `/repos/${fullName}/actions/workflows/factory.yml/dispatches`, { ref: branch, inputs: { payload: TICK_PAYLOAD } });
  } catch (e) {
    if (status(e) === '404') return 'absent';
    throw e;
  }
  return 'woken';
}

// `keyApi`: null without the key, else { repos() -> { ok, status, repos }, request(method, path, body) } (keyClient).
// `own`: the factory's own client { repo: 'owner/name', branch, request(method, path, body) }.
export async function wakeAll({ keyApi, own, log = console.log }) {
  const out = { woken: 0, failed: 0 };
  const count = (result) => { if (result === 'woken') out.woken++; };
  let ownListed = false;
  if (!keyApi) log('no FACTORY_RUNNERS_TOKEN: only the factory is woken');
  else {
    // A network failure (no answer at all) is a refusal too: the factory itself is still woken (review #813).
    const listed = await keyApi.repos().catch((e) => ({ ok: false, status: e?.message || 'network', repos: [] }));
    if (!listed.ok) log(`key refused or GitHub did not answer (${listed.status}): only the factory is woken`);
    for (const repo of listed.ok ? listed.repos : []) {
      const isOwn = repo.full_name === own.repo;
      if (isOwn) ownListed = true;
      const tag = isOwn ? 'factory' : await repoKey(String(repo.id));
      try {
        const result = await wakeOne(keyApi.request, repo.full_name, repo.default_branch);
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
      const result = await wakeOne(own.request, own.repo, own.branch);
      count(result);
      log(`factory: ${result}`);
    } catch (e) {
      out.failed++;
      log(`factory: not woken (${status(e)})`);
    }
  }
  return out;
}

// One project that fails is no failure of the wake-up; nothing woken at all is: such a run does not count as a wake-up.
export const wakeExit = ({ woken }) => (woken ? 0 : 1);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const key = (process.env.FACTORY_RUNNERS_TOKEN || '').trim();
  const gh = github({ token: process.env.GITHUB_TOKEN, repo: process.env.GITHUB_REPOSITORY });
  const own = { repo: process.env.GITHUB_REPOSITORY, branch: process.env.GITHUB_REF_NAME || 'main', request: gh.request };
  if (process.argv.includes('--watch')) await watchWake({ gh, owner: process.env.GITHUB_REPOSITORY_OWNER });
  else await wakeAll({ keyApi: key ? keyClient(key) : null, own })
    .then((out) => { console.log(`woken: ${out.woken}; failed: ${out.failed}`); process.exitCode = wakeExit(out); })
    .catch((e) => { console.error(`wake-up stopped (${status(e)})`); process.exit(1); });
}
