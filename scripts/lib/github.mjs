// Minimal GitHub REST client on fetch. `request` is the only network call, so tests can fake it.
import { rateLimitDelay, RateLimited, MAX_PAUSE_MS, markGitHubDown, isGitHubDown, isRateLimited } from './ratelimit.mjs';
import { trustNotes, trustBodies, writersOnly, canWrite } from './trust.mjs';
import { LIVE_REF } from './version-tag.mjs';
const HTML = 'application/vnd.github.full+json';

// GitHub answers 5xx now and then (503 « Service Unavailable », 500 on pushes…). One such answer used to kill a whole
// relay step: a PR whose checks were green then waited for nothing until the next tick. Those answers are retried.
// A POST is retried only on 503 (not served at all), so a comment or a label is never written twice.
const RETRY_DELAYS_MS = [2_000, 5_000, 10_000];
const transient = (method, status) => (method === 'POST' ? status === 503 : status >= 500);
// « Too many requests »: GitHub applied nothing, so any call (POST included) is sent again after the wait it asks.
// At most 3 pauses per call and 3 minutes of pauses per run: the job (15 min) must end on the rate-limit step, not on
// its timeout, so that its event is taken up again.
const MAX_RATE_PAUSES = 3;
const MAX_PAUSED_MS = 3 * 60_000;
const RUN_BUDGET_MS = 12 * 60_000; // the run may have waited its turn on the queue lock first: no pause past this

// `timeoutMs`: a request with no answer by then is abandoned (and retried like a network error): a hung connection
// must not eat the whole job and lose the event it handles.
// `isPublic`: whether the project is public, when the caller knows it. Unknown, it is asked once, the first time an
// outsider's issue or PR is read (issue #557).
export function github({ token, repo, api = 'https://api.github.com', fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now(), timeoutMs = 60_000, isPublic }) {
  const started = now();
  let paused = 0; // ms spent in rate-limit pauses by this client
  // The network call with its retries; a network error (no answer at all) is retried only for idempotent methods
  // (a POST may have been applied before the connection broke).
  // `guard`: run before every (re)send, retries and rate-limit pauses included (a write must not leave minutes after the
  // turn on the queue lock was lost); none for reads and for the lock's own calls.
  async function send(method, url, init, guard) {
    // Issue #491: a read already answered in this run asks GitHub « changed? » (If-None-Match). A 304 is not counted in
    // the hourly limit and gives back the answer kept here; anything else is GitHub's current state. Always fresh.
    const key = method === 'GET' ? `${init.headers?.accept || ''} ${url}` : null;
    const kept = key ? cache.get(key) : null;
    if (kept) init = { ...init, headers: { ...init.headers, 'if-none-match': kept.etag } };
    const res = await sendRaw(method, url, init, guard);
    tally(method, url, res);
    if (!key) return res;
    // GitHub's 304 has no Link header: the « next page » link kept with the answer is served again, or a long list
    // read twice would stop at its first page.
    if (res.status === 304 && kept) {
      const headers = { get: (h) => (/^link$/i.test(h) ? kept.link : res.headers.get(h)) };
      return { ok: true, status: 200, headers, json: async () => structuredClone(kept.body), text: async () => JSON.stringify(kept.body) };
    }
    const etag = res.headers?.get?.('etag');
    if (res.status !== 200 || !etag) { cache.delete(key); return res; }
    const body = await res.json();
    cache.set(key, { etag, link: res.headers.get('link') ?? null, body: structuredClone(body) });
    return { ok: true, status: 200, headers: res.headers, json: async () => body, text: async () => JSON.stringify(body) };
  }
  // GitHub's usage seen by this client: counted reads per kind of address, free « nothing new » answers, writes, and
  // the reserve left in the hour as GitHub last told it.
  const cache = new Map();
  const use = { reads: 0, free: 0, writes: 0, routes: {}, remaining: null, limit: null };
  function tally(method, url, res) {
    const left = Number(res.headers?.get?.('x-ratelimit-remaining'));
    const limit = Number(res.headers?.get?.('x-ratelimit-limit'));
    if (res.headers?.get?.('x-ratelimit-remaining') != null && Number.isFinite(left)) use.remaining = left;
    if (res.headers?.get?.('x-ratelimit-limit') != null && Number.isFinite(limit)) use.limit = limit;
    if (method !== 'GET') { use.writes++; return; }
    if (res.status === 304) { use.free++; return; }
    use.reads++;
    const route = `GET ${routeOf(url)}`;
    use.routes[route] = (use.routes[route] || 0) + 1;
  }
  // The login after `collaborators/` (issue #738) is one route, whoever is asked.
  const routeOf = (url) => url.replace(api, '').split('?')[0].replace(`/repos/${repo}`, '/repos/{repo}')
    .split('/').map((part, i, parts) => (parts[i - 1] === 'collaborators' ? ':login' : /^\d+$/.test(part) ? ':n' : /^[0-9a-f]{40}$/.test(part) ? ':sha' : part)).join('/');
  async function sendRaw(method, url, init, guard) {
    let pauses = 0;
    for (let attempt = 0; ; attempt++) {
      guard?.();
      let res;
      try { res = await fetchImpl(url, { method, ...init, signal: AbortSignal.timeout(timeoutMs) }); } catch (e) {
        if (method === 'POST' || attempt >= RETRY_DELAYS_MS.length) throw markGitHubDown(e);
        await sleep(RETRY_DELAYS_MS[attempt]);
        continue;
      }
      const wait = rateLimitDelay(res.status, res.headers);
      if (wait !== null) {
        if (wait > MAX_PAUSE_MS || pauses >= MAX_RATE_PAUSES || paused + wait > MAX_PAUSED_MS || now() - started + wait > RUN_BUDGET_MS) throw new RateLimited(wait);
        pauses++;
        paused += wait;
        attempt--; // a pause is not one of the 5xx retries
        await sleep(wait);
        continue;
      }
      if (!transient(method, res.status) || attempt >= RETRY_DELAYS_MS.length) return res;
      await sleep(RETRY_DELAYS_MS[attempt]);
    }
  }
  // A 5xx still there after the retries is GitHub's outage, not a refused call.
  const down = (status, e) => (status >= 500 ? markGitHubDown(e) : e);
  // The check of the run's turn on the queue lock (`queueLock.guard`, set by withLock while it holds the lock): once the
  // turn is lost, no write leaves this client. Every write goes through `request`, so none can be forgotten; the check
  // runs again before each retry of it.
  let turnCheck = null;
  const assertTurn = () => { turnCheck?.(); };
  // `turn`: the check run before every (re)send; `request` passes it for every write, the lock's own calls none.
  async function rawRequest(method, path, body, accept = 'application/vnd.github+json', turn = undefined) {
    const url = path.startsWith('http') ? path : `${api}${path.replace('{repo}', repo)}`;
    const res = await send(method, url, {
      headers: {
        authorization: `Bearer ${token}`,
        accept,
        'x-github-api-version': '2022-11-28',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    }, turn);
    if (res.status === 404 && method === 'GET') return null;
    if (!res.ok) throw down(res.status, new Error(`${method} ${path} -> ${res.status} ${await res.text()}`));
    return res.status === 204 ? null : res.json();
  }
  // Issue #557: on a public project, the factory notes in the description of an issue or PR opened by an outsider have
  // no effect. Every answer goes through here, so no method and no caller of request/paginate can skip it. An
  // unreadable repository counts as public.
  // Only a project known to be private (`false`) is left as is: an unknown visibility (null) counts as public.
  // The repository is read once per client (its visibility, and whether a person or an organisation owns it); a failed
  // read is not kept.
  let info = null;
  const repoInfo = () => (info ||= rawRequest('GET', '/repos/{repo}').catch((e) => { info = null; throw e; }));
  let visibility = isPublic === undefined || isPublic === null ? null : Promise.resolve(isPublic !== false);
  const publicRepo = () => (visibility ||= repoInfo().then((r) => !r?.private, (e) => { visibility = null; throw e; }));
  const owner = repo.split('/')[0];
  // Issue #738: whether a member or collaborator can write in the project, asked once per person by this client (one
  // client = one relay pass: rights removed since the last pass are seen by the next one). A personal project asks
  // nothing; an unreadable repository counts as an organisation's. GitHub down or the rate limit stops the step (it is
  // replayed, and the failure is not kept); any other refusal, or a 404 (not on the project), is « cannot write ».
  const writers = new Map();
  async function askWriter(login) {
    const project = await repoInfo().catch(() => null);
    if (project?.owner?.type === 'User') return true;
    try { return canWrite(await rawRequest('GET', `/repos/{repo}/collaborators/${encodeURIComponent(login)}/permission`)); } catch (e) {
      if (isGitHubDown(e) || isRateLimited(e)) throw e;
      return false;
    }
  }
  const isWriter = (login) => {
    const key = String(login).toLowerCase();
    if (!writers.has(key)) writers.set(key, askWriter(login).catch((e) => { writers.delete(key); throw e; }));
    return writers.get(key);
  };
  const onlyWriters = (data) => writersOnly(data, owner, isWriter);
  // Only a read's answer is checked for write permission: no trust decision uses a write's answer (its author is the
  // relay itself, or only its number, id or sha is read), and GitHub down on the question after a write that went
  // through would stop the step, so that its replay wrote a second time.
  async function guard(data, method = 'GET') {
    const seen = method === 'GET' ? await onlyWriters(data) : data;
    const clean = trustBodies(seen, owner);
    return clean === seen || !(await publicRepo()) ? seen : clean;
  }
  const request = async (method, path, body, accept) => guard(await rawRequest(method, path, body, accept, method !== 'GET' ? assertTurn : undefined), method);
  const paginate = async (...args) => guard(await rawPaginate(...args));
  // Follows the Link header so long histories (events, comments) are read in full.
  // `key`: the list sits in that field of an object that announces its `total_count` (the Actions API's runs and jobs);
  // fewer items read than announced is a list cut without saying so, thrown rather than taken for the whole list.
  async function rawPaginate(path, accept = 'application/vnd.github+json', key = null) {
    const out = [];
    let total = null;
    let url = `${api}${path.replace('{repo}', repo)}`;
    while (url) {
      const res = await send('GET', url, { headers: { authorization: `Bearer ${token}`, accept, 'x-github-api-version': '2022-11-28' } });
      if (!res.ok) throw down(res.status, new Error(`GET ${url} -> ${res.status}`));
      const data = await res.json();
      if (key) {
        if (Number.isFinite(data?.total_count)) total = data.total_count;
        out.push(...(data?.[key] || []));
      } else out.push(...data);
      url = /<([^>]+)>;\s*rel="next"/.exec(res.headers.get('link') || '')?.[1];
    }
    if (key && total !== null && out.length < total) throw new Error(`GET ${path}: ${out.length} of ${total} ${key} read`);
    return out;
  }
  // The Actions API's statuses of a run not completed yet.
  const OPEN_RUN_STATUSES = ['queued', 'in_progress', 'requested', 'waiting', 'pending'];
  const enc = encodeURIComponent;
  // All open issues and PRs, newest first (GitHub's order).
  const listOpenIssues = () => paginate('/repos/{repo}/issues?state=open&per_page=100');
  // A question the open list answers: one label, open ones, by creation date.
  const fromOpenList = (q = {}) => typeof q.labels === 'string' && !q.labels.includes(',')
    && Object.keys(q).every((k) => ['labels', 'sort', 'direction'].includes(k)) && (q.sort ?? 'created') === 'created';
  const trusted = (list) => trustNotes(list, owner);
  // The queue lock: a ref that exists or not. Creating a ref is atomic (422 when it exists), and the commit it
  // points to carries the time it was taken.
  const LOCK_REF = 'factory/lock';
  let mine = null; // sha of the lock commit this run created (moved forward by each sign of life)
  let tree = null; // the lock's content, reused by the signs of life
  let seen = null; // sha of the lock commit last seen held by someone else
  const lockSha = async () => (await rawRequest('GET', `/repos/{repo}/git/ref/${LOCK_REF}`))?.object.sha || null;
  const dropIf = async (sha) => {
    // The refs API has no compare-and-delete: check, then delete (a narrow window, far better than none).
    if (!sha || (await lockSha()) !== sha) return;
    try { await rawRequest('DELETE', `/repos/{repo}/git/refs/${LOCK_REF}`); } catch (e) { if (!/404|422/.test(String(e))) throw e; }
  };
  const lockDate = { sha: null, at: 0 };
  // The lock's own calls are not guarded: a late sign of life may still save the turn, and whether to give the lock
  // back is decided by withLock (it never does once the turn is lost).
  const queueLock = {
    guard: (check) => { turnCheck = check || null; },
    async acquire() {
      seen = await lockSha();
      if (seen) return false; // cheap check first: waiting runs must not create a commit on every poll
      tree = (await rawRequest('POST', '/repos/{repo}/git/trees', { tree: [{ path: 'lock', mode: '100644', type: 'blob', content: String(Date.now()) }] })).sha;
      const commit = await rawRequest('POST', '/repos/{repo}/git/commits', { message: 'factory queue lock', tree, parents: [] });
      try { await rawRequest('POST', '/repos/{repo}/git/refs', { ref: `refs/${LOCK_REF}`, sha: commit.sha }); mine = commit.sha; return true; }
      catch (e) { if (String(e).includes('422')) return false; throw e; }
    },
    async ageMs() {
      if (!seen) return null;
      // A commit never changes: its date is read once per lock commit, not at every poll of a waiting run.
      if (lockDate.sha !== seen) {
        const commit = await rawRequest('GET', `/repos/{repo}/git/commits/${seen}`);
        if (!commit) return null;
        Object.assign(lockDate, { sha: seen, at: Date.parse(commit.committer.date) });
      }
      return Date.now() - lockDate.at;
    },
    // A sign of life: a new commit on top of ours, so its date is now. A fast-forward only (force: false): a run that
    // took the lock over has put an unrelated commit there, and GitHub refuses the move (422) instead of stealing it back.
    // Works on the hold it started from: a late answer never touches a newer hold of the same run.
    async refresh() {
      const held = mine;
      if (!held) return false;
      const commit = await rawRequest('POST', '/repos/{repo}/git/commits', { message: 'factory queue lock (still working)', tree, parents: [held] });
      let moved = true;
      try { await rawRequest('PATCH', `/repos/{repo}/git/refs/${LOCK_REF}`, { sha: commit.sha, force: false }); }
      catch (e) {
        if (!/422/.test(String(e))) throw e;
        // A retried PATCH whose first try went through is refused too: the ref already being ours means it moved.
        // Still on our previous commit: the lock is ours, only this sign of life failed (the next one retries).
        const now = await lockSha();
        if (now === held) throw e;
        moved = now === commit.sha;
      }
      if (mine === held) mine = moved ? commit.sha : null;
      return moved;
    },
    release: () => dropIf(mine), // never the lock of the run that took over from us
    takeOver: () => dropIf(seen),
  };
  // Small factory states kept out of sight in the project: a ref per name, whose commit message is the JSON.
  const stateRef = (name) => `factory/state-${name}`;
  const getState = async (name) => {
    const ref = await request('GET', `/repos/{repo}/git/ref/${stateRef(name)}`);
    if (!ref) return null;
    const commit = await request('GET', `/repos/{repo}/git/commits/${ref.object.sha}`);
    try { return JSON.parse(commit?.message || 'null'); } catch { return null; }
  };
  const setState = async (name, value) => {
    if (!value) {
      try { await request('DELETE', `/repos/{repo}/git/refs/${stateRef(name)}`); } catch (e) { if (!/404|422/.test(String(e))) throw e; }
      return;
    }
    const tree = await request('POST', '/repos/{repo}/git/trees', { tree: [{ path: 'state', mode: '100644', type: 'blob', content: name }] });
    const commit = await request('POST', '/repos/{repo}/git/commits', { message: JSON.stringify(value), tree: tree.sha, parents: [] });
    try { await request('PATCH', `/repos/{repo}/git/refs/${stateRef(name)}`, { sha: commit.sha, force: true }); }
    catch (e) { if (!/404|422/.test(String(e))) throw e; await request('POST', '/repos/{repo}/git/refs', { ref: `refs/${stateRef(name)}`, sha: commit.sha }); }
  };
  return {
    usage: () => structuredClone(use),
    // Any GitHub answer (a webhook payload too) with its read-only members downgraded (issue #738), see guard.
    writersOnly: onlyWriters,
    // Whether this person can write in the project (issue #817: the author of a label gesture), asked once per pass.
    isWriter,
    queueLock,
    assertTurn,
    getState,
    setState,
    request,
    getIssue: (n) => request('GET', `/repos/{repo}/issues/${n}`),
    getPr: (n) => request('GET', `/repos/{repo}/pulls/${n}`),
    // The open cards of one label (issue #491): filtered from the one list of open issues, read once per run and then
    // only asked « changed? » (free when not), instead of one counted read per label. Other questions go to GitHub.
    listIssues: async (q) => {
      // Every page (review #813), unless the caller reads them one by one itself (`page`).
      const params = new URLSearchParams({ state: 'open', per_page: '100', ...q }); // one page: only with q.page, whose caller reads every page until an empty one
      const ask = () => (q?.page ? request('GET', `/repos/{repo}/issues?${params}`) : paginate(`/repos/{repo}/issues?${params}`));
      if (!fromOpenList(q)) return ask();
      // Only when every open card fits on one page (the first page of listOpenIssues, same cached answer): a longer
      // list would cost several pages per read and could shift between them. Labels match whatever their case, like GitHub.
      const open = await request('GET', '/repos/{repo}/issues?state=open&per_page=100'); // one page: a full page is not used, ask() above goes to GitHub instead
      if (!Array.isArray(open) || open.length >= 100) return ask();
      const wanted = q.labels.toLowerCase();
      const list = open.filter((i) => (i.labels || []).some((l) => String(l.name ?? l).toLowerCase() === wanted));
      return q.direction === 'asc' ? list.reverse() : list;
    },
    listPulls: () => paginate('/repos/{repo}/pulls?state=open&per_page=100'),
    listOpenIssues,
    // The repository's latest issue events, all cards together (newest first).
    listRepoEvents: () => request('GET', '/repos/{repo}/issues/events?per_page=100'), // one page: the latest events of all cards; a card whose wait began earlier reads its own (watch.mjs)
    // Comments updated at or after `since` (ISO time): only what moved, not the whole thread.
    listCommentsSince: async (n, since) => trusted(await paginate(`/repos/{repo}/issues/${n}/comments?per_page=100&since=${encodeURIComponent(since)}`)),
    // Every PR (open, closed, merged) of one branch of this repository.
    pullsByHead: (branch) => request('GET', `/repos/{repo}/pulls?state=all&per_page=30&head=${enc(`${repo.split('/')[0]}:${branch}`)}`), // one page: one branch carries a few PRs (an undo branch: one PR, rarely retried)
    listClosedPulls: () => request('GET', '/repos/{repo}/pulls?state=closed&sort=updated&direction=desc&per_page=30'), // one page: the latest closes, read at every tick; older merges are looked for with listClosedPullsPage
    // One page of 100 closed PRs, most recently updated first (to find an older merge).
    listClosedPullsPage: (page) => request('GET', `/repos/{repo}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`),
    paginate,
    getRepo: () => request('GET', '/repos/{repo}'),
    // Only the owner's and the factory's own invisible notes count (issue #339): see trust.mjs.
    listComments: async (n) => trusted(await paginate(`/repos/{repo}/issues/${n}/comments?per_page=100`)),
    listEvents: (n) => paginate(`/repos/{repo}/issues/${n}/events?per_page=100`),
    listReviews: async (n) => trusted(await paginate(`/repos/{repo}/pulls/${n}/reviews?per_page=100`)),
    react: (commentId, content) => request('POST', `/repos/{repo}/issues/comments/${commentId}/reactions`, { content }),
    dispatch: (workflow, ref, inputs) => request('POST', `/repos/{repo}/actions/workflows/${workflow}/dispatches`, { ref, inputs }),
    comment: (n, body) => request('POST', `/repos/{repo}/issues/${n}/comments`, { body }),
    addLabels: (n, labels) => (labels.length ? request('POST', `/repos/{repo}/issues/${n}/labels`, { labels }) : null),
    removeLabel: async (n, label) => {
      try { await request('DELETE', `/repos/{repo}/issues/${n}/labels/${enc(label)}`); } catch (e) { if (!String(e).includes('404')) throw e; }
    },
    closeIssue: (n, reason = 'completed') => request('PATCH', `/repos/{repo}/issues/${n}`, { state: 'closed', state_reason: reason }),
    closePr: (n) => request('PATCH', `/repos/{repo}/pulls/${n}`, { state: 'closed' }),
    // No factory note is written in the description of an outsider's request (issue #557): the body is left out.
    updateIssue: async (n, fields) => {
      let send = fields;
      if (/<!--\s*factory-/.test(String(fields?.body ?? '')) && (await request('GET', `/repos/{repo}/issues/${n}`))?.untrusted) {
        const { body: _dropped, ...rest } = fields;
        if (!Object.keys(rest).length) return null;
        send = rest;
      }
      return request('PATCH', `/repos/{repo}/issues/${n}`, send);
    },
    reopenIssue: (n) => request('PATCH', `/repos/{repo}/issues/${n}`, { state: 'open' }),
    reopenPr: (n) => request('PATCH', `/repos/{repo}/pulls/${n}`, { state: 'open' }),
    createIssue: (title, body, labels = []) => request('POST', '/repos/{repo}/issues', { title, body, labels }),
    createPr: (title, head, base, body) => request('POST', '/repos/{repo}/pulls', { title, head, base, body }),
    merge: (n, sha) => request('PUT', `/repos/{repo}/pulls/${n}/merge`, { merge_method: 'squash', ...(sha ? { sha } : {}) }),
    getContent: (path, ref) => request('GET', `/repos/{repo}/contents/${path}${ref ? `?ref=${enc(ref)}` : ''}`),
    listPrFiles: (n) => paginate(`/repos/{repo}/pulls/${n}/files?per_page=100`),
    // With body_html, whose image links are signed for a few minutes (private attachments need no login then).
    getIssueHtml: (n) => request('GET', `/repos/{repo}/issues/${n}`, undefined, HTML),
    listCommentsHtml: (n) => paginate(`/repos/{repo}/issues/${n}/comments?per_page=100`, HTML),
    listReviewCommentsHtml: (n) => paginate(`/repos/{repo}/pulls/${n}/comments?per_page=100`, HTML),
    listReviewsHtml: (n) => paginate(`/repos/{repo}/pulls/${n}/reviews?per_page=100`, HTML),
    getBranch: (name) => request('GET', `/repos/{repo}/git/ref/heads/${enc(name)}`),
    createRef: (name, sha) => request('POST', '/repos/{repo}/git/refs', { ref: `refs/heads/${name}`, sha }),
    // Fast-forward only: the production branch never loses a commit (issue #294).
    updateRef: (name, sha) => request('PATCH', `/repos/{repo}/git/refs/heads/${enc(name)}`, { sha, force: false }),
    // Puts a branch back on what was live before a broken release (main, or the production branch of the first version).
    // A branch deleted; already gone (404, 422) is as good.
    deleteBranch: async (name) => { try { await request('DELETE', `/repos/{repo}/git/refs/heads/${enc(name)}`); } catch (e) { if (!/404|422/.test(String(e))) throw e; } },
    resetRef: (name, sha) => request('PATCH', `/repos/{repo}/git/refs/heads/${enc(name)}`, { sha, force: true }),
    // Merges one branch into another on GitHub (« Mise en production » sends preprod into main). 201: merged, with the
    // new commit; 204 (null here): nothing to merge; 409: conflict (thrown).
    mergeBranches: (base, head, message) => request('POST', '/repos/{repo}/merges', { base, head, commit_message: message }),
    // What `head` changed since it left `base` (files with their blob sha; at most 300 listed).
    compare: (base, head) => request('GET', `/repos/{repo}/compare/${enc(base)}...${enc(head)}`),
    // The whole comparison (issue #779): commits on every page until an empty one (20 pages at most: what is left
    // unread then shows as fewer commits than total_commits, i.e. unreadable), status, total and files from page 1
    // (GitHub lists files there only, 300 at most, without saying it cut the list). Null when GitHub knows neither.
    compareAll: async (base, head) => {
      let first = null;
      const commits = [];
      for (let page = 1; page <= 20; page += 1) {
        const r = await request('GET', `/repos/{repo}/compare/${enc(base)}...${enc(head)}?per_page=100&page=${page}`);
        if (page === 1) { if (!r) return null; first = r; }
        const list = Array.isArray(r?.commits) ? r.commits : [];
        if (!list.length) break;
        commits.push(...list);
      }
      return { status: first.status, total_commits: first.total_commits, commits, files: first.files }; // no files list: unreadable
    },
    getTree: (sha) => request('GET', `/repos/{repo}/git/trees/${sha}?recursive=1`),
    createTree: (baseTree, tree) => request('POST', '/repos/{repo}/git/trees', { base_tree: baseTree, tree }),
    createGitCommit: (message, tree, parents) => request('POST', '/repos/{repo}/git/commits', { message, tree, parents }),
    setPrBase: (n, base) => request('PATCH', `/repos/{repo}/pulls/${n}`, { base }),
    getCommit: (sha) => request('GET', `/repos/{repo}/git/commits/${sha}`),
    // A release's tag (alignment of the followed projects: « Mise en production » with a version number): read, then an annotated tag
    // on the commit that went live, and its GitHub release with the CHANGELOG section as notes.
    getTagRef: (tag) => request('GET', `/repos/{repo}/git/ref/tags/${enc(tag)}`),
    createTagObject: (tag, message, sha) => request('POST', '/repos/{repo}/git/tags', { tag, message, object: sha, type: 'commit' }),
    createTagRef: (tag, sha) => request('POST', '/repos/{repo}/git/refs', { ref: `refs/tags/${tag}`, sha }),
    createRelease: (tag, name, body) => request('POST', '/repos/{repo}/releases', { tag_name: tag, name, body }),
    // The latest published release, or null when there is none (GitHub answers 404). Issue #615: the sync waits for it.
    latestRelease: () => request('GET', '/repos/{repo}/releases/latest'),
    // The merged PRs that wait for the owner's « Mise en production » (issue #294).
    listAwaiting: () => paginate('/repos/{repo}/issues?state=closed&labels=factory%3Aawaiting-production&per_page=100'),
    // A branch with no history, holding only `files` ({path: text}).
    createOrphanBranch: async (name, files) => {
      const tree = await request('POST', '/repos/{repo}/git/trees', { tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })) });
      const commit = await request('POST', '/repos/{repo}/git/commits', { message: 'chore(factory): attachments branch', tree: tree.sha, parents: [] });
      return request('POST', '/repos/{repo}/git/refs', { ref: `refs/heads/${name}`, sha: commit.sha });
    },
    putContent: (path, branch, base64, message) => request('PUT', `/repos/{repo}/contents/${path}`, { message, content: base64, branch }),
    updateComment: (id, body) => request('PATCH', `/repos/{repo}/issues/comments/${id}`, { body }),
    checkRuns: async (sha) => (await request('GET', `/repos/{repo}/commits/${sha}/check-runs?per_page=100`))?.check_runs || [], // one page: a commit gets a handful of check runs
    deployments: (sha) => request('GET', `/repos/{repo}/deployments?sha=${sha}&per_page=20`), // one page: a commit gets one or two deployments (preview, production)
    recentDeployments: () => request('GET', `/repos/{repo}/deployments?per_page=30`), // one page: newest first: only which environments deployed lately, and their newest deployment, are looked at
    // A wide page: a preview deployment is made on every push, and could push the live ones out of a short one.
    liveDeployments: () => request('GET', '/repos/{repo}/deployments?per_page=100'), // one page: newest first: the live deployments are among the latest 100 (see above)
    // The commit a site's version tag names (issue #372): a short id is resolved, an unknown one is null (GitHub
    // answers 422, or 404).
    resolveCommit: async (ref) => {
      try { return await request('GET', `/repos/{repo}/commits/${enc(ref)}`); } catch (e) { if (/-> 422/.test(String(e))) return null; throw e; }
    },
    // refs/factory/live: the commit the version tag says is live, read by the panel; removed when the tag is not read.
    getLiveRef: async () => (await request('GET', `/repos/{repo}/git/ref/${LIVE_REF}`))?.object?.sha || null,
    setLiveRef: async (sha) => {
      if (!sha) {
        try { await request('DELETE', `/repos/{repo}/git/refs/${LIVE_REF}`); } catch (e) { if (!/404|422/.test(String(e))) throw e; }
        return;
      }
      try { await request('PATCH', `/repos/{repo}/git/refs/${LIVE_REF}`, { sha, force: true }); }
      catch (e) { if (!/404|422/.test(String(e))) throw e; await request('POST', '/repos/{repo}/git/refs', { ref: `refs/${LIVE_REF}`, sha }); }
    },
    // The project's factory runs that failed lately, their jobs, and a re-run of their failed jobs (same event again).
    failedRuns: async (workflow) => (await request('GET', `/repos/{repo}/actions/workflows/${workflow}/runs?status=failure&per_page=100&created=${encodeURIComponent(`>${new Date(Date.now() - 24 * 3600_000).toISOString().slice(0, 19)}Z`)}`))?.workflow_runs || [], // one page: the failures of one workflow in the last 24 hours
    runJobs: async (id) => (await request('GET', `/repos/{repo}/actions/runs/${id}/jobs?per_page=100`))?.jobs || [], // one page: a factory run has a handful of jobs, a test workflow far fewer than 100
    // The project's factory runs under way (issue #740): a checks pass may wait there for hours for the dev server.
    activeRuns: async (workflow) => (await request('GET', `/repos/{repo}/actions/workflows/${workflow}/runs?status=in_progress&per_page=100`))?.workflow_runs || [], // one page: only a handful of factory runs are under way at once
    // Issue #754: the runs of a workflow not completed (queued, waiting for a runner, running), each once.
    openRuns: async (workflow) => {
      const runs = new Map();
      for (const status of OPEN_RUN_STATUSES) {
        for (const r of await paginate(`/repos/{repo}/actions/workflows/${workflow}/runs?status=${status}&per_page=100`, undefined, 'workflow_runs')) runs.set(r.id, r);
      }
      return [...runs.values()];
    },
    // The runs of a workflow ended since `since` (ISO time), newest first.
    runsSince: (workflow, since) => paginate(`/repos/{repo}/actions/workflows/${workflow}/runs?status=completed&created=${enc(`>=${since}`)}&per_page=100`, undefined, 'workflow_runs'),
    // Every job of every run made on one commit (all workflows; each run's latest attempt), flattened.
    commitJobs: async (sha) => {
      const jobs = [];
      for (const r of await paginate(`/repos/{repo}/actions/runs?head_sha=${enc(sha)}&per_page=100`, undefined, 'workflow_runs')) {
        jobs.push(...(await paginate(`/repos/{repo}/actions/runs/${r.id}/jobs?per_page=100`, undefined, 'jobs')));
      }
      return jobs;
    },
    // A job's annotations (its runner's error). Refused without the « checks » right (a private project): the caller
    // goes on without them.
    jobAnnotations: (id) => request('GET', `/repos/{repo}/check-runs/${id}/annotations?per_page=50`), // one page: the runner's error is among the first annotations
    // One job of a run with its steps; an Actions check run's id is its job's id.
    getJob: (id) => request('GET', `/repos/{repo}/actions/jobs/${id}`),
    rerunFailed: (id) => request('POST', `/repos/{repo}/actions/runs/${id}/rerun-failed-jobs`, {}),
    deploymentStatuses: (id) => request('GET', `/repos/{repo}/deployments/${id}/statuses?per_page=20`), // one page: newest first: the latest statuses say how the deployment ended
  };
}
