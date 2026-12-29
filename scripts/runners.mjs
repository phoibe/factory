#!/usr/bin/env node
// The 15-minute check of the dev server (workflow runners.yml, in the factory: a public project, so it is free).
// With the owner's key (secret FACTORY_RUNNERS_TOKEN) it reads, for each private project, whether its self-hosted
// runners are connected to GitHub, and sets the project's FACTORY_RUNS_ON variable that every factory job's
// `runs-on` reads (relay.yml, sync.yml): set = the dev server, absent = GitHub's machines. After a switch to GitHub,
// the runs stuck on the dead server are cancelled and re-run. The jobs holding a key read FACTORY_RUNS_ON_KEYS instead,
// set only while the project's key runners (second account of the server, label factory-cles) are online: each family
// moves on its own. The deploy job reads FACTORY_RUNS_ON_DEPLOY (issue #868), set from the project's setting alone: it
// waits for the project's deploy runner and is never moved. A project on the server without key runners is « à sécuriser ».
// Each problem is told by a card of the factory that closes by itself (never naming a project), with one in each project
// concerned, written with the owner's key (issue #964), and the panel reads the result (status.json on the factory-runners
// branch). See docs/adr/0001, docs/adr/0048 and docs/serveur-de-dev.md.
import { fileURLToPath } from 'node:url';
import { github } from './lib/github.mjs';
import { parseRawConfig } from './lib/config-core.mjs';
import { problemCards } from './lib/notify.mjs';
import { errorStatus as status } from './lib/ratelimit.mjs';
import { isTickRun } from './lib/tick.mjs';
import { hasDeploy } from '../panel/machine.mjs';
import { readSettings, onlineRunners, registeredRunners, serverRunners, decideMachine, decideKeys, decideDeploy, runsOnValue, stuckJobs, labelStuckJobs, serverProblems, projectProblems, readDisk, readDiskWhere, readDiskAt, readCleanup, diskStep, repoKey, RUNS_ON_VAR, KEY_LABEL, KEYS_VAR, DEPLOY_LABEL, DEPLOY_VAR, STATUS_BRANCH } from './lib/runners.mjs';

const REWRITE_MS = 60 * 60_000; // an unchanged status is still rewritten hourly, so the panel shows a recent check
const RERUN_GIVE_UP_MS = 2 * 60 * 60_000;
const STOP_POLLS = 6; // 6 × 10 s for a cancelled run to stop, then force-cancel

// The factory is public: its logs are too. A project is named in them by its hash only, an error by errorStatus.

// Cancels the runs of a project whose jobs wait for (or are held by) one of its self-hosted runners. Returns their ids.
// `pick`: the jobs of a run that make it stuck (stuckJobs by default).
async function cancelStuck(api, repo, labels, tag, log, pick = (jobs) => stuckJobs(jobs, labels)) {
  const found = new Map();
  for (const st of ['queued', 'in_progress', 'waiting', 'pending']) {
    const runs = (await api('GET', `/repos/${repo}/actions/runs?status=${st}&per_page=100`))?.workflow_runs || []; // one page: a project has a few runs queued or running at once
    for (const run of runs) {
      if (found.has(run.id)) continue; // moved from queued to in progress between two lists
      const jobs = (await api('GET', `/repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`))?.jobs || []; // one page: a factory run has a handful of jobs
      if (!pick(jobs).length) continue;
      await api('POST', `/repos/${repo}/actions/runs/${run.id}/cancel`);
      found.set(run.id, { id: run.id, event: run.event, ...(isTickRun(run) ? { tick: true } : {}) });
      log(`${tag}: run ${run.id} cancelled (stuck on the dev server)`);
    }
  }
  return [...found.values()];
}

// Re-runs the cancelled runs that have stopped. A cancelled tick (`tick`) is not re-run (the next tick does its
// work), nor is a scheduled run (a project's own suite at a fixed hour).
// `budget.polls`: the 10-second waits left for this whole check (shared by every project, so the job ends in time).
// Returns those that have not stopped yet, for the next check.
async function rerunStopped(api, repo, pending, { sleep, now, log, budget, tag }) {
  const left = [];
  for (const p of pending) {
    let run = await api('GET', `/repos/${repo}/actions/runs/${p.id}`);
    let waited = false;
    for (let i = 0; run && run.status !== 'completed' && i < STOP_POLLS && budget.polls > 0; i++) {
      budget.polls--;
      waited = true;
      await sleep(10_000);
      run = await api('GET', `/repos/${repo}/actions/runs/${p.id}`);
    }
    // Force-cancelled only after a wait: a fresh cancel with no budget left waits for the next check instead.
    if (run && run.status !== 'completed' && (waited || (p.since && now() - p.since >= 60_000))) {
      await api('POST', `/repos/${repo}/actions/runs/${p.id}/force-cancel`).catch(() => {});
      run = await api('GET', `/repos/${repo}/actions/runs/${p.id}`);
    }
    if (!run) continue;
    if (run.status !== 'completed') {
      const since = p.since || now();
      if (now() - since < RERUN_GIVE_UP_MS) left.push({ id: p.id, event: p.event, ...(p.tick ? { tick: true } : {}), since });
      continue;
    }
    if (p.tick || p.event === 'schedule') continue;
    try {
      await api('POST', `/repos/${repo}/actions/runs/${p.id}/rerun-failed-jobs`, {});
      log(`${tag}: run ${p.id} re-run`);
    } catch (e) { log(`${tag}: re-run of ${p.id} refused (${status(e)})`); }
  }
  return left;
}

// The previous status's cleanup, rebuilt from its two integers only (the status branch is public), else null.
const carriedCleanup = (c) => (c && Number.isInteger(c.at) && Number.isInteger(c.freed) && c.freed >= 0 ? { at: c.at, freed: c.freed } : null);
// An entry carried over from the last check, without its deploy runner's state: unknown now (issue #958).
const carried = ({ deploy, ...entry }) => entry;
// The time of the measure counts only while a banner shows it (issue #1003): else every check would write the file.
const comparable = (s) => JSON.stringify({ ...s, checkedAt: undefined, ...(s.disk && !s.disk.low && !s.disk.full ? { disk: { ...s.disk, at: undefined } } : {}) });
const parseLabels = (value) => { try { const l = JSON.parse(value); return Array.isArray(l) && l.length ? l : null; } catch { return null; } };

// `keyApi`: null without the key, else { repos() -> { ok, status, repos, expires }, request(method, path, body) }.
// `store`: the status branch ({ read(path), write(path, json) }). `cards`: { own, forProject(full name) }, the clients that
// write the cards. Returns { status }, null when GitHub did not answer (nothing is changed: the next check tries again).
// `disk`: the raw text of the FACTORY_DEV_DISK variable (the dev server's free space), undefined when it is not set.
// `stableScript`: reads scripts/dev-server.sh on the factory's stable branch (what the owner's install command
// downloads; text, or null when missing). A project is « à sécuriser », and its card opened, only once that
// script can install key runners: right after a merge it cannot yet. Any doubt (unreadable, missing) = not ready.
export async function checkRunners({ keyApi, store, cards, owner, disk, stableScript = async () => null, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = console.log }) {
  const settings = readSettings(await store.read('settings.json'));
  const prev = await store.read('status.json');
  const next = { checkedAt: new Date(now()).toISOString(), key: 'missing', general: settings.machine, labels: settings.labels, projects: {} };
  const fresh = {};
  const gone = [];
  const budget = { polls: 3 * STOP_POLLS };
  // Decided before the projects, and also without the key: the owner hears about a full server either way.
  next.disk = diskStep(prev?.disk, readDisk(disk, now()), readDiskWhere(disk));
  if (next.disk.free !== null) next.disk.at = readDiskAt(disk, now());
  // The last cleanup (#749): an unreadable or absent one keeps the previous one.
  next.disk.cleanup = readCleanup(disk, now()) ?? carriedCleanup(prev?.disk?.cleanup);
  if (keyApi) {
    const listed = await keyApi.repos();
    if (!listed.ok && ![401, 403].includes(listed.status)) {
      log(`GitHub did not answer (${listed.status}): nothing changed, next check in 15 minutes`);
      return { status: null };
    }
    next.key = listed.ok ? 'ok' : 'refused';
    if (listed.expires) next.keyExpires = listed.expires;
    if (!listed.ok) log(`key refused by GitHub (${listed.status})`);
    const api = keyApi.request;
    let keysInstallable;
    const canInstallKeys = () => (keysInstallable ??= Promise.resolve().then(stableScript).then((t) => typeof t === 'string' && t.includes(KEY_LABEL), () => false));
    // Issue #868: deploys wait for a deploy runner only once the owner's install command can add one.
    let deployInstallable;
    const canInstallDeploy = () => (deployInstallable ??= Promise.resolve().then(stableScript).then((t) => typeof t === 'string' && t.includes(DEPLOY_LABEL), () => false));
    for (const repo of listed.ok ? listed.repos : []) {
      const r = repo.full_name;
      const k = await repoKey(String(repo.id));
      const was = prev?.projects?.[k] || {};
      let file;
      try { file = await api('GET', `/repos/${r}/contents/factory.config.json`); }
      catch (e) {
        log(`${k}: rules unreadable (${status(e)}), left as they were`);
        if (prev?.projects?.[k]) next.projects[k] = { ...carried(was), error: true };
        continue;
      }
      if (!file) continue; // not a factory project
      const { machine: project = 'default', commands } = parseRawConfig(file.content ? Buffer.from(file.content, 'base64').toString('utf8') : null).raw;
      let online = 0;
      let runners = [];
      let unreadable = false;
      // Read for a public project too (issue #866): one made public keeps the runners it had on the server.
      try {
        runners = (await api('GET', `/repos/${r}/actions/runners?per_page=100`))?.runners || []; // one page: a project has a few self-hosted runners
        if (repo.private) online = onlineRunners(runners, settings.labels);
      }
      catch (e) {
        // GitHub having a hiccup says nothing about the server: switching would cancel the work running on it.
        const code = status(e);
        if (code === 'network' || code === 'rate-limit' || Number(code) >= 500) {
          log(`${k}: runners unreadable (${code}), left as they were`);
          if (prev?.projects?.[k]) next.projects[k] = { ...carried(was), unread: true };
          continue;
        }
        unreadable = true;
        log(`${k}: runners unreadable (${code}), counted offline`);
      }
      const { machine, reason } = decideMachine({ isPrivate: Boolean(repo.private), project, general: settings.machine, key: 'ok', online, full: next.disk.full });
      const { onServer, toSecure } = decideKeys({
        isPrivate: Boolean(repo.private), project, general: settings.machine, key: 'ok',
        codeRegistered: registeredRunners(runners, settings.labels), keysRegistered: registeredRunners(runners, [KEY_LABEL]), keysOnline: onlineRunners(runners, [KEY_LABEL]),
        // Almost full: the key runners are on the same disk, so their jobs go to GitHub too.
        ...(next.disk.full ? { keysOnline: 0 } : {}),
      });
      // `keysFull`: the key runners are online and would take the key jobs, but the server is almost full. They finish
      // what they hold, so nothing waiting on them is cancelled. (`reason` is full or offline exactly when the project
      // wants the server, is private and the key works: decideKeys' own conditions.)
      const keysFull = next.disk.full && ['full', 'offline'].includes(reason) && onlineRunners(runners, [KEY_LABEL]) > 0;
      const flagged = unreadable ? was.toSecure : toSecure && (was.toSecure || (await canInstallKeys())); // a failed read settles nothing
      const entry = { machine, reason, online, keys: onServer, ...(flagged ? { toSecure: true } : {}), since: was.machine === machine ? (was.since || next.checkedAt) : next.checkedAt };
      if (keysFull) entry.keysFull = true;
      // A server that was there and went off, until the jobs return to it (one back but almost full is still an outage).
      if (reason === 'offline' && ['online', 'full'].includes(was.reason) || ['offline', 'full'].includes(reason) && was.outage) entry.outage = true;
      let rerun = was.rerun || [];
      const moveStuck = async (labels, pick) => {
        const cancelled = await cancelStuck(api, r, labels, k, log, pick);
        const known = new Set(rerun.map((x) => x.id));
        rerun = [...rerun, ...cancelled.filter((c) => !known.has(c.id)).map((c) => ({ ...c, since: now() }))];
      };
      // Private again (or never installed): nothing registers by itself, the panel shows the install command.
      if (repo.private && !unreadable && decideMachine({ isPrivate: true, project, general: settings.machine, key: 'ok', online: 1 }).machine === 'dev-server'
        && registeredRunners(runners, settings.labels) === 0 && registeredRunners(runners, [KEY_LABEL]) === 0) entry.install = true;
      // A project that is no longer private (issue #866): its runners leave the dev server, whatever its settings, and
      // what waits for (or runs on) them is cancelled, then re-run on GitHub's machines once the variables are gone.
      let movedPublic = false;
      if (!repo.private) {
        // The key cannot see its runners: after a past on the server, they may still be there.
        if (unreadable && (was.machine === 'dev-server' || was.keys || was.exposed || was.online > 0)) entry.exposed = true;
        const ours = serverRunners(runners, settings.labels);
        const remove = async (list) => {
          const failed = [];
          for (const x of list) {
            try { await api('DELETE', `/repos/${r}/actions/runners/${x.id}`); }
            catch (e) {
              if (status(e) === '404') continue; // already gone
              log(`${k}: runner removal refused (${status(e)})`);
              failed.push(x);
            }
          }
          return failed;
        };
        let left = ours.length ? await remove(ours) : [];
        // Also when the last check could not list the runs: the runners are gone, what waited on them is still stuck.
        if (ours.length || was.moving) {
          try {
            await moveStuck(settings.labels, (jobs) => [...stuckJobs(jobs, settings.labels), ...labelStuckJobs(jobs, KEY_LABEL)]);
            movedPublic = true;
          } catch (e) { log(`${k}: runs of the public project unreadable (${status(e)}), tried again at the next check`); entry.moving = true; }
        }
        if (left.length) left = await remove(left); // a busy runner, freed by the cancel
        if (ours.length) log(`${k}: public, ${ours.length - left.length} runner(s) removed from the dev server`);
        if (left.length) entry.exposed = true;
        // Told once none is left; kept for the next check while some remain or the card could not be written.
        if (ours.length > left.length || was.announce) {
          if (left.length || unreadable) entry.announce = true;
          else gone.push(entry);
        }
      }
      try {
        const current = (await api('GET', `/repos/${r}/actions/variables/${RUNS_ON_VAR}`))?.value ?? null;
        if (machine === 'dev-server') {
          const value = runsOnValue(settings.labels);
          if (current === null) await api('POST', `/repos/${r}/actions/variables`, { name: RUNS_ON_VAR, value });
          else if (current !== value) await api('PATCH', `/repos/${r}/actions/variables/${RUNS_ON_VAR}`, { name: RUNS_ON_VAR, value });
        } else if (current !== null || was.machine === 'dev-server' || was.error) {
          // Also when the last check stopped halfway through the switch: the stuck runs are looked for again.
          if (current !== null) await api('DELETE', `/repos/${r}/actions/variables/${RUNS_ON_VAR}`);
          log(`${k}: now on GitHub's machines (${reason})`);
          // Almost full: the server is fine and finishes what it holds, so nothing is cancelled.
          if (reason !== 'full') {
            await moveStuck((current && parseLabels(current)) || settings.labels);
          }
        } else if (was.reason === 'full' && reason !== 'full') {
          // Almost full, then off (or set to GitHub): no variable is left, but the runs queued on the server before
          // the switch to GitHub are stuck there now.
          log(`${k}: now on GitHub's machines (${reason})`);
          await moveStuck(settings.labels);
        }
        // The key runners: the jobs holding a key go to them only while they are online, whatever the code family does.
        const keysVar = (await api('GET', `/repos/${r}/actions/variables/${KEYS_VAR}`))?.value ?? null;
        if (onServer) {
          const value = runsOnValue([KEY_LABEL]);
          if (keysVar === null) await api('POST', `/repos/${r}/actions/variables`, { name: KEYS_VAR, value });
          else if (keysVar !== value) await api('PATCH', `/repos/${r}/actions/variables/${KEYS_VAR}`, { name: KEYS_VAR, value });
        } else if (keysVar !== null || was.keys || was.error) {
          // Also when the last check stopped halfway through: the runs waiting on the key runners are looked for again.
          if (keysVar !== null) await api('DELETE', `/repos/${r}/actions/variables/${KEYS_VAR}`);
          if (keysVar !== null || was.keys) log(`${k}: key jobs now on GitHub's machines`);
          // Almost full: the key runners finish what they hold, so nothing waiting on them is cancelled.
          if (!keysFull) {
            await moveStuck([KEY_LABEL], (jobs) => labelStuckJobs(jobs, KEY_LABEL));
          }
        } else if (was.keysFull && !keysFull) {
          // Almost full, then the key runners went off: no variable is left, but what was queued on them is stuck there.
          log(`${k}: key jobs now on GitHub's machines`);
          await moveStuck([KEY_LABEL], (jobs) => labelStuckJobs(jobs, KEY_LABEL));
        }
        // The deploy runner (issue #868): from the setting alone, so a deploy waits for it; nothing waiting on it moves.
        const deployVar = (await api('GET', `/repos/${r}/actions/variables/${DEPLOY_VAR}`))?.value ?? null;
        if (decideDeploy({ isPrivate: repo.private, project, general: settings.machine })) {
          const value = runsOnValue([DEPLOY_LABEL]);
          if (deployVar !== value && (await canInstallDeploy())) {
            if (deployVar === null) await api('POST', `/repos/${r}/actions/variables`, { name: DEPLOY_VAR, value });
            else await api('PATCH', `/repos/${r}/actions/variables/${DEPLOY_VAR}`, { name: DEPLOY_VAR, value });
          }
          // Issue #958: read by the panel and the release card, only where a deploy does wait for that runner.
          if (hasDeploy(commands?.deploy) && !unreadable && (deployVar === value || (await canInstallDeploy()))) {
            entry.deploy = onlineRunners(runners, [DEPLOY_LABEL]) ? 'online' : registeredRunners(runners, [DEPLOY_LABEL]) ? 'offline' : 'missing';
          }
        } else if (deployVar !== null) await api('DELETE', `/repos/${r}/actions/variables/${DEPLOY_VAR}`);
        if (rerun.length) rerun = await rerunStopped(api, r, rerun, { sleep, now, log, budget, tag: k });
      } catch (e) {
        // A public project the key does not cover (the guide selects the private ones only): the factory never set a
        // variable there, so there is nothing to switch and nothing to warn the owner about.
        if (!repo.private && ['403', '404'].includes(status(e)) && was.machine !== 'dev-server') {
          if (!movedPublic) rerun = [];
        } else {
          log(`${k}: could not switch (${status(e)}), tried again at the next check`);
          entry.error = true;
        }
      }
      if (rerun.length) entry.rerun = rerun;
      if (was.told) entry.told = was.told;
      next.projects[k] = entry;
      fresh[r] = entry;
    }
  }
  // Without a working key nothing can be moved: each project stays where the last check left it, and the panel says
  // the automatic backup is off for those left on the server. Those with a card open are kept too, to close it one day.
  if (next.key !== 'ok') {
    const left = (p) => p.machine === 'dev-server' || p.stale;
    for (const [k, p] of Object.entries(prev?.projects || {})) if (left(p) || p.outage || p.told) next.projects[k] = { ...carried(p), ...(left(p) ? { stale: true } : {}) };
  }
  next.keyLost = next.key !== 'ok' && Boolean(prev?.key === 'ok' || prev?.keyLost);
  // Each project's own card first: the factory's card says how many could not be written.
  let unsaid = 0;
  for (const [r, entry] of Object.entries(fresh)) {
    const wanted = projectProblems(entry);
    entry.told = await problemCards({ gh: cards.forProject(r), owner, author: owner, told: entry.told, problems: wanted, log });
    if (Object.entries(wanted).some(([kind, p]) => p && entry.told[kind] !== p.level)) unsaid++;
    if (!Object.keys(entry.told).length) delete entry.told;
  }
  const problems = serverProblems(next, now(), { gone: gone.length, unsaid });
  if (problems.disk && prev?.told?.disk === 'full') problems.disk.level = 'full'; // a little room back is no news
  next.told = await problemCards({ gh: cards.own, owner, told: prev?.told, problems, log });
  if (problems.public?.done && 'public' in next.told) for (const entry of gone) entry.announce = true;
  const stale = !prev?.checkedAt || now() - Date.parse(prev.checkedAt) >= REWRITE_MS;
  if (!prev || stale || comparable(prev) !== comparable(next)) await store.write('status.json', next);
  return { status: next };
}

// The owner's key: lists the repositories it can see, and reads its expiry date from GitHub's answer.
export function keyClient(token, fetchImpl = fetch) {
  const gh = github({ token, repo: '' });
  const request = (method, path, body) => gh.request(method, path, body);
  async function repos() {
    const out = [];
    let expires = null;
    for (let page = 1; page <= 10; page++) {
      const res = await fetchImpl(`https://api.github.com/user/repos?affiliation=owner&per_page=100&page=${page}`, {
        headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
      });
      // A 403 of the rate limit is not a refused key.
      if (!res.ok) return { ok: false, status: res.status === 403 && (res.headers.get('x-ratelimit-remaining') === '0' || res.headers.get('retry-after')) ? 429 : res.status, repos: [] };
      const exp = res.headers.get('github-authentication-token-expiration');
      if (exp) { const t = Date.parse(exp.replace(' UTC', 'Z').replace(' ', 'T')); if (!Number.isNaN(t)) expires = new Date(t).toISOString(); }
      const batch = await res.json();
      out.push(...batch.filter((r) => !r.archived)); // an archived project refuses every write
      if (!batch.length) break;
    }
    return { ok: true, status: 200, repos: out, expires };
  }
  return { repos, request };
}

// The status branch of the factory, through its own GITHUB_TOKEN. Created on first use.
export function branchStore(gh) {
  const shas = {};
  return {
    async read(path) {
      const file = await gh.getContent(path, STATUS_BRANCH); // null when missing; any other error stops the check
      if (!file) return null;
      shas[path] = file.sha;
      try { return JSON.parse(Buffer.from(file.content, 'base64').toString('utf8')); } catch { return null; }
    },
    async write(path, value) {
      const text = JSON.stringify(value, null, 2) + '\n';
      if (!(await gh.getBranch(STATUS_BRANCH))) {
        try {
          await gh.createOrphanBranch(STATUS_BRANCH, { [path]: text, 'README.md': 'Réglage général et état du serveur de dev, écrits par la factory et le panneau. Ne pas fusionner.\n' });
          return;
        } catch (e) { if (!/422/.test(String(e))) throw e; } // the panel created it meanwhile
      }
      await gh.request('PUT', `/repos/{repo}/contents/${path}`, { message: `chore(factory): ${path}`, content: Buffer.from(text).toString('base64'), branch: STATUS_BRANCH, ...(shas[path] ? { sha: shas[path] } : {}) });
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const key = (process.env.FACTORY_RUNNERS_TOKEN || '').trim();
  const gh = github({ token: process.env.GITHUB_TOKEN, repo: process.env.GITHUB_REPOSITORY });
  const stableScript = async () => {
    const file = await gh.getContent('scripts/dev-server.sh', 'stable');
    return file?.content ? Buffer.from(file.content, 'base64').toString('utf8') : null;
  };
  const cards = { own: gh, forProject: (name) => github({ token: key, repo: name }) };
  checkRunners({ keyApi: key ? keyClient(key) : null, store: branchStore(gh), cards, owner: process.env.GITHUB_REPOSITORY_OWNER, stableScript, disk: process.env.FACTORY_DEV_DISK })
    .then(({ status: s }) => console.log(s ? `key: ${s.key}; projects: ${Object.values(s.projects).map((p) => `${p.machine}/${p.reason}${p.keys ? '+keys' : ''}${p.toSecure ? '/to-secure' : ''}`).join(', ') || 'none'}; disk: ${s.disk.free ?? 'unknown'}` : 'not checked'))
    .catch((e) => { console.error(e); process.exit(1); });
}
