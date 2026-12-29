// The panel served locally against a fake GitHub, for the journeys of e2e/*.e2e.mjs.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from '../a11y/browser.mjs';
import { CONTRACT_STATE } from '../scripts/lib/contract.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PANEL = join(ROOT, 'panel');
const EXTRA = { '/config-core.mjs': 'scripts/lib/config-core.mjs', '/ratelimit.mjs': 'scripts/lib/ratelimit.mjs', '/answer.mjs': 'scripts/lib/answer.mjs', '/waits.mjs': 'scripts/lib/waits.mjs', '/trust.mjs': 'scripts/lib/trust.mjs', '/models.mjs': 'scripts/lib/models.mjs', '/prices.mjs': 'scripts/lib/prices.mjs', '/contract.mjs': 'scripts/lib/contract.mjs', '/catalog.json': 'packs/catalog.json', '/factory.config.json': 'defaults/factory.config.json' };
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.mjs': 'text/javascript', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

// E2E_LAG=600 (ms): GitHub answers late. A new or changed journey is played once that way: one that only passes because the
// fake GitHub answers at once goes red here, not one day out of ten in the checks (hunt #990: #893, #895, #865).
const LAG = Number(process.env.E2E_LAG) || 0;

export const issue = (number, title, labels, extra = {}) => ({ number, title, state: 'open', labels: labels.map((name) => ({ name })), comments: 0, html_url: `https://github.com/o/r/issues/${number}`, created_at: new Date(Date.now() - 300000).toISOString(), updated_at: new Date().toISOString(), user: { login: 'o' }, author_association: 'OWNER', body: '', ...extra });

// Runs `journey` with a page on the panel. `issues` is the open list GitHub returns; every write is recorded.
// `config`: the project's factory.config.json. `writeDelay`: how long GitHub takes to answer a write (ms).
// `events`: the issue events GitHub returns (labels put on or taken off), first page only.
// `files`: project files GitHub serves (path → text), with the date of their last commit in `fileDates`.
// `repoIssues`: the open requests of the other projects (full name → list); `repoComments`: their threads
// (full name → { number: comments }); `repoClosed`: their closed issues (full name → list).
// `chatServer`: { delay, answer, issues, refuse } turns on the instant chat: its server answers `answer` after `delay` ms,
// proposing `issues` ([{kind, title, body}]); `refuse` makes it answer that HTTP status instead. It never writes: the
// panel saves the conversation on the `factory-chat` branch and creates the issues (issue #395). `chatCalls` lists the
// token each message was sent with. `readToken`: the chat's read-only token already stored (default: with a chat server).
// GitHub's `/user` knows the tokens « test » (the panel's, can write), « github_pat_lecture » (read-only),
// « github_pat_ecriture » (can write), « github_pat_actions » (can only launch automated tasks), « github_pat_scopes »
// (a classic token in disguise: GitHub gives it scopes) and « github_pat_autre » (another account). `probes` lists every
// write probe (method, path, token) GitHub received. `chatServer.code`: the error code the chat server adds to `refuse`.
// `tokenCheck`: how GitHub answers the read token's check: `head` the status of its `commits/HEAD` read (404: it
// cannot see it; 'limited': a rate-limited 403), `secondaryLimit` its webhook probe a plain 403 saying « secondary rate limit ».
// `scopes`: token → the x-oauth-scopes header its `/user` answers (a classic token in disguise, whatever its name).
// `slowRepos`: full name → ms GitHub takes to answer any read of that project (a slow project to switch to).
// `framedRepos`: the projects that have a PRODUCT.md (already framed).
// `slowReads`: [[pattern, ms]], how long GitHub takes to answer a read whose URL matches the pattern.
// `homepages`: full name → the project's « website » field on GitHub.
// `deploy`: the live site's publications (issue #369): { deployments, statuses: { id: [...] }, compare: { commits }, pulls },
// and `liveRef`, the commit the site's version tag names (issue #372).
// `pushed`: full name → the date of the last push GitHub gives in the repository list (`repos` is read at each request:
// a journey may add a project on the way). The journey receives `reads`, the path of every GET GitHub received, and
// `chatBranch`, the `factory-chat` branch ({ index, chats }) a journey may change as another device would.
// `stable`: GitHub's compare of the factory's own `stable...main` (« Déclarer stable », issue #551):
// { ahead_by, commits: [{ commit: { message } }] }. Without it GitHub answers an empty list, as before (no button).
// `configMeta.sha`: the version GitHub gives for factory.config.json (a journey may change it with `config` on the way).
// `etag`: GitHub answers with ETags and « 304 » for an unchanged read, as the real one does. `slowRepos` and `slowReads`
// are read at each request: a journey may change them on the way.
// `root`: a folder served as the whole site, the panel as published (issue #561, scripts/stamp-panel.mjs); without it
// the panel is served from its sources.
// `usage`: the « Consommation » records (issue #628), full name → month ('YYYY-MM') → the month file's object, 'invalid'
// (served as text that is not JSON) or an HTTP status; served at contents/usage/<month>.json?ref=claude/factory-usage
// of any project, the factory included. A month not given is a 404. Issue #877: `{ big: … }` is a month file over 1 MB, whose
// contents answer has no content (as GitHub's): `big` is the object served by the raw read, or that read's HTTP status.
// Issue #642: the open `issues` list is filtered by label when the panel asks for `labels=factory:question` (as GitHub
// does), so a board card never shows as a conversation. A `factory:question` issue the panel creates is recorded in
// `writes` and created like the features: added to `issues` (number 100 + its length) and answered in full.
// `chatServer.steps`: [[ms, event], …] the chat server writes, each `ms` after the previous one, before its usual
// `delta` / `answer` / `done`; the chat is then a real local server (a page route sends a whole body at once).
// `gaugeAsks` (issue #651): the body of each request to start the top gauges' reading (gauges.yml), kept out of `writes`;
// their file is `factoryFiles['gauges.json']`, read at each request (a journey may change it on the way).
// `actions` (issue #740, read at each request): full name → { runs: [...], jobs: { <runId>: [...] } }, the project's
// runs (`/actions/runs`, filtered by `status=` as GitHub does) and each run's jobs; without it, empty lists. Its
// workflows (`/actions/workflows`) are the runs' files, numbered from 1 in the order they first show, and their runs
// (`/actions/workflows/<n>/runs`) are filtered by `branch=`, `event=` and `status=`.
// `names`: full name → the repository name GitHub gives in the list (the name the panel shows).
// `chatServer.down` (read at each request): the chat server is unreachable, each `/chat` call is recorded in
// `chatCalls` then refused. `chatServer.saveDelay`: ms GitHub takes to answer a write of the `factory-chat` branch.
// `chatKey` (issue #737, used with `chatServer`, read at each request): the chat server's secret key, kept in the
// `github-pages` environment of phoibe/factory. { value: the variable FACTORY_CHAT_KEY (null: none, GitHub answers 404),
// deployed: the key the chat server was deployed with (default: `value`; null: chat-server.json has no template),
// right: the token « test » may read and write it (default true), down: GitHub answers 502 to all of it,
// conflict: another device's key, created first (the panel's creation gets a 409 and the variable becomes it),
// secretStale: the secret is older than the variable, open: the environment's deployment branch policy is null (any
// branch may deploy to it; by default it is limited to chosen branches) }. chat-server.json is `{ template: '<chat server>/{key}' }`, or
// `{ template: null }` while `deployed` is null; the chat server answers only under `/<deployed>/…` (any other path is
// refused like an unknown Modal host). The environment itself, the variable, its list, the secrets' public key and metadata, the writes of
// the variable and the secret, and pages.yml's dispatch answer 403 to any token but « test » and « github_pat_neuf »
// (« test » too with `right: false`); writes go to `writes`. The journey gets `chatKey` (with its defaults) to change on
// the way. `chatCalls[i].url`: the address each message was sent to (recorded even where it is refused).
// « github_pat_autre » (account `x`) is also a full token of the panel: it signs in, and the key is not its to read.
// « github_pat_sansdroit » (account `o`) too: the owner's token made without the key's right (refused by the card).
// `revoked` (read at each request): the tokens deleted on GitHub, answered 401 everywhere (a journey may add one).
// `tags` (issue #968, read at each request): tag name → the commit it is on, behind a tag object as the factory sets it.
// `releases`: the former « Mise en production » requests (closed issues; their thread is in `comments`).
export async function withPanel({ wake = null, root = null, tags = {}, releases = [], issues = [], token = true, files = {}, fileDates = {}, viewport = null, failing = null, forbidden = null, missing = null, offline = null, config = {}, writeDelay = 0, repos = ['o/r'], comments = {}, factoryFiles = {}, publicRepos = [], events = [], chatServer = null, awaiting = [], branches = {}, repoIssues = {}, repoClosed = {}, repoComments = {}, slowRepos = {}, framedRepos = [], slowReads = [], etag = false, homepages = {}, closed = [], closedPulls = [], deploy = null, pushed = {}, configMeta = { sha: 's' }, refFiles = null, readToken = Boolean(chatServer), issueDelay = 0, created = {}, stable = null, tokenCheck = {}, scopes = {}, device = {}, usage = {}, quality = {}, actions = {}, names = {}, chatKey = {}, revoked = [], suite = null, stuck = null, contract = null, traversal = null }, journey) {
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    try {
      const file = path === '/' ? 'index.html' : path;
      const body = await readFile(root ? join(root, file) : EXTRA[path] ? join(ROOT, EXTRA[path]) : join(PANEL, file));
      res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'text/html' }).end(body);
    } catch { res.writeHead(404).end(); }
  }).listen(0);
  const browser = await launchBrowser(server);
  const writes = [];
  const gaugeAsks = [];
  const reads = [];
  const probes = [];
  let chatHttp = null;
  // Issue #737: the chat key, completed in place so the journey's object stays the one the fakes read.
  const key = Object.assign(chatKey, { value: 'ab'.repeat(16), right: true, down: false, conflict: null, secretStale: false, open: false, ...chatKey });
  if (!('deployed' in chatKey)) key.deployed = key.value;
  const keyDates = { variable: new Date(Date.now() - 3_600_000).toISOString() };
  // No secret yet without a variable (a first device, a key erased by hand).
  keyDates.secret = key.value == null ? null : new Date(Date.parse(keyDates.variable) + (key.secretStale ? -60_000 : 60_000)).toISOString();
  const chatFile = (CHAT) => (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ template: key.deployed == null ? null : `${CHAT}/{key}` }) });
  const underKey = (path) => key.deployed != null && path.startsWith(`/${key.deployed}/`);
  let context = null;
  try {
    context = await browser.newContext(device); // e.g. { hasTouch: true, isMobile: true } for a phone
    if (token) await context.addInitScript(() => localStorage.setItem('factory.token', 'test'));
    if (token && readToken) await context.addInitScript(() => { if (!sessionStorage.getItem('fixture.read')) { sessionStorage.setItem('fixture.read', '1'); localStorage.setItem('factory.chatToken', 'github_pat_lecture'); } });
    await context.route('https://github.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: 'github' }));
    const page = await context.newPage();
    if (viewport) await page.setViewportSize(viewport);
    const chatBranch = { index: [], chats: {} };
    const chatCalls = [];
    const answerEvents = (conversation, message) => {
      const id = conversation || `c${Object.keys(chatBranch.chats).length + chatCalls.length}`;
      const title = chatBranch.chats[id]?.title || message.slice(0, 40);
      return [{ type: 'delta', text: chatServer.answer }, { type: 'answer', text: chatServer.answer, issues: chatServer.issues || [], conversation: { id, title } }, { type: 'done' }];
    };
    if (chatServer?.steps) {
      // A real server: each step reaches the panel at its time.
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST' };
      chatHttp = createServer(async (req, res) => {
        const known = underKey(req.url);
        if (req.method === 'OPTIONS' || !req.url.endsWith('/chat')) return known ? res.writeHead(req.url.endsWith('/health') ? 200 : 204, cors).end() : req.socket.destroy();
        let raw = '';
        for await (const chunk of req) raw += chunk;
        const { conversation, message, openRequests } = JSON.parse(raw);
        chatCalls.push({ token: req.headers.authorization, message, openRequests, url: `http://localhost:${chatHttp.address().port}${req.url}` });
        if (!known) return req.socket.destroy();
        if (chatServer.down) return req.socket.destroy();
        res.writeHead(200, { ...cors, 'content-type': 'application/x-ndjson' });
        for (const [ms, event] of chatServer.steps) {
          await new Promise((r) => setTimeout(r, ms));
          res.write(JSON.stringify(event) + '\n');
        }
        for (const e of answerEvents(conversation, message)) res.write(JSON.stringify(e) + '\n');
        res.end();
      }).listen(0);
      await new Promise((r) => chatHttp.once('listening', r));
      const CHAT = `http://localhost:${chatHttp.address().port}`;
      await context.route('**/chat-server.json', chatFile(CHAT)); // every page of the journey (a second tab, issue #737)
    } else if (chatServer) {
      const CHAT = 'http://localhost:7777';
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST' };
      await context.route('**/chat-server.json', chatFile(CHAT)); // every page of the journey (a second tab, issue #737)
      await context.route(`${CHAT}/**`, async (route) => {
        const req = route.request();
        const known = underKey(new URL(req.url()).pathname);
        if (req.method() === 'OPTIONS' || !req.url().endsWith('/chat')) return known ? route.fulfill({ status: 204, headers: cors }) : route.abort('connectionrefused');
        const { conversation, message, openRequests } = req.postDataJSON();
        chatCalls.push({ token: req.headers().authorization, message, openRequests, url: req.url() });
        // An address the chat server was not deployed with: Modal knows no such host.
        if (!known) return route.abort('connectionrefused');
        if (chatServer.down) return route.abort('connectionrefused');
        if (chatServer.refuse) return route.fulfill({ status: chatServer.refuse, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ error: 'Jeton refusé par GitHub.', ...(chatServer.code ? { code: chatServer.code } : {}) }) });
        if (chatServer.delay) await new Promise((r) => setTimeout(r, chatServer.delay));
        const events = answerEvents(conversation, message);
        return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/x-ndjson' }, body: events.map((e) => JSON.stringify(e)).join('\n') + '\n' });
      });
    }
    // On the context: a second page of the same journey (a second screen, issue #651) talks to the same fake GitHub.
    await context.route('https://api.github.com/**', async (route) => {
      const req = route.request();
      if (LAG) await new Promise((r) => setTimeout(r, LAG));
      const path = new URL(req.url()).pathname;
      // `etag`: GitHub's ETags on reads, and « 304 Not Modified » when the panel already has the same answer.
      // A list answered whole by a route that ignores `page` is GitHub's first page: the next ones are empty, so a
      // reading that goes on until an empty page (review #813) stops there. `paged` marks a list already cut in pages.
      const askedPage = Number(new URL(req.url()).searchParams.get('page') || 1);
      const json = (body, status = 200, paged = false) => {
        if (Array.isArray(body) && askedPage > 1 && !paged) body = [];
        const text = JSON.stringify(body);
        if (!etag || req.method() !== 'GET' || status !== 200) return route.fulfill({ status, contentType: 'application/json', body: text });
        const tag = `"${createHash('sha1').update(text).digest('hex')}"`;
        const headers = { etag: tag, 'access-control-expose-headers': 'ETag' };
        if (req.headers()['if-none-match'] === tag) return route.fulfill({ status: 304, headers });
        return route.fulfill({ status, contentType: 'application/json', headers, body: text });
      };
      const slow = Object.keys(slowRepos).find((r) => path.startsWith(`/repos/${r}/`));
      if (slow && req.method() === 'GET') await new Promise((r) => setTimeout(r, slowRepos[slow]));
      const lag = slowReads.find(([pattern]) => pattern.test(req.url()))?.[1];
      if (lag && req.method() === 'GET') await new Promise((r) => setTimeout(r, lag));
      if (req.method() === 'GET') reads.push(path);
      const auth = req.headers().authorization;
      if (revoked.includes(String(auth).replace(/^Bearer /, ''))) return json({ message: 'Bad credentials' }, 401);
      if (path === '/user') {
        const login = { 'Bearer test': 'o', 'Bearer github_pat_lecture': 'o', 'Bearer github_pat_ecriture': 'o', 'Bearer github_pat_actions': 'o', 'Bearer github_pat_scopes': 'o', 'Bearer github_pat_autre': 'x', 'Bearer github_pat_neuf': 'o', 'Bearer github_pat_sansdroit': 'o' }[auth];
        const scope = scopes[String(auth).replace(/^Bearer /, '')];
        if (login && scope !== undefined) return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'x-oauth-scopes': scope, 'access-control-expose-headers': 'X-OAuth-Scopes' }, body: JSON.stringify({ login }) });
        if (auth === 'Bearer github_pat_scopes') return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'x-oauth-scopes': 'repo', 'access-control-expose-headers': 'X-OAuth-Scopes' }, body: JSON.stringify({ login }) });
        // As the real GitHub: a fine-grained token gets an empty X-OAuth-Scopes.
        if (auth === 'Bearer github_pat_lecture') return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'x-oauth-scopes': '', 'access-control-expose-headers': 'X-OAuth-Scopes' }, body: JSON.stringify({ login }) });
        return login ? json({ login }) : json({ message: 'Bad credentials' }, 401);
      }
      // Issue #737: the chat key in the `github-pages` environment of the factory, and the redeploy it asks for.
      const env = '/repos/phoibe/factory/environments/github-pages';
      if (chatServer && (path === env || path.startsWith(`${env}/`) || path === '/repos/phoibe/factory/actions/workflows/pages.yml/dispatches')) {
        const body = req.method() === 'GET' ? null : req.postDataJSON?.() ?? null;
        if (body) writes.push({ method: req.method(), path, body });
        if (key.down) return json({ message: 'Bad Gateway' }, 502);
        const allowed = (auth === 'Bearer test' && key.right) || auth === 'Bearer github_pat_neuf';
        if (!allowed) return route.fulfill({ status: 403, contentType: 'application/json', headers: { 'x-accepted-github-permissions': 'environments=write', 'access-control-expose-headers': 'X-Accepted-GitHub-Permissions' }, body: JSON.stringify({ message: 'Resource not accessible by personal access token' }) });
        const variable = `${env}/variables/FACTORY_CHAT_KEY`, secret = `${env}/secrets/FACTORY_CHAT_KEY`;
        const m = req.method();
        if (m === 'GET' && path === env) return json({ name: 'github-pages', deployment_branch_policy: key.open ? null : { protected_branches: false, custom_branch_policies: true } });
        if (m === 'GET' && path === variable) return key.value == null ? json({ message: 'Not Found' }, 404) : json({ name: 'FACTORY_CHAT_KEY', value: key.value, created_at: keyDates.variable, updated_at: keyDates.variable });
        if (m === 'GET' && path === `${env}/variables`) return json({ total_count: key.value == null ? 0 : 1, variables: [] });
        if (m === 'GET' && path === `${env}/secrets/public-key`) return json({ key_id: '3380204578043523366', key: 'E75P6uryBMf9M1j8nAByGIHRdCeBKCJ+xnTzf3/pe20=' });
        if (m === 'GET' && path === secret) return keyDates.secret == null ? json({ message: 'Not Found' }, 404) : json({ name: 'FACTORY_CHAT_KEY', created_at: keyDates.secret, updated_at: keyDates.secret });
        if (m === 'POST' && path === `${env}/variables`) {
          if (key.value != null) return json({ message: 'Already exists' }, 409);
          if (key.conflict) { key.value = key.conflict; return json({ message: 'Already exists' }, 409); }
          key.value = body.value;
          keyDates.variable = new Date().toISOString();
          return route.fulfill({ status: 201, contentType: 'application/json', body: '{}' });
        }
        if (m === 'PATCH' && path === variable) { key.value = body.value; keyDates.variable = new Date().toISOString(); return route.fulfill({ status: 204 }); }
        if (m === 'PUT' && path === secret) { keyDates.secret = new Date(Date.now() + 1000).toISOString(); return route.fulfill({ status: 201, contentType: 'application/json', body: '{}' }); }
        if (m === 'POST' && path.endsWith('/dispatches')) return route.fulfill({ status: 204 });
        return json({ message: 'Not Found' }, 404);
      }
      // The last commit of the project, as GitHub gives it with the `sha` media type (the commit-status probe uses it).
      if (req.method() === 'GET' && path === '/repos/o/r/commits/HEAD' && req.headers().accept === 'application/vnd.github.sha') {
        if (tokenCheck.head === 'limited') return route.fulfill({ status: 403, contentType: 'application/json', headers: { 'x-ratelimit-remaining': '0', 'access-control-expose-headers': 'X-RateLimit-Remaining' }, body: JSON.stringify({ message: 'API rate limit exceeded' }) });
        if (tokenCheck.head) return json({ message: 'Not Found' }, tokenCheck.head);
        return route.fulfill({ status: 200, contentType: 'text/plain', body: 'c0ffee'.repeat(6) + 'c0ff' });
      }
      // Write probes (an empty body): GitHub refuses a read-only token before reading the body, a writer gets a 422.
      if (req.method() !== 'GET' && req.postData() === '{}') {
        probes.push({ method: req.method(), path, token: auth });
        if (tokenCheck.secondaryLimit && path === '/repos/o/r/hooks') return json({ message: 'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.' }, 403);
        const writer = ['Bearer test', 'Bearer github_pat_ecriture'].includes(auth) || (auth === 'Bearer github_pat_actions' && path === '/repos/o/r/actions/oidc/customization/sub');
        return json({ message: 'probe' }, writer ? 422 : 403);
      }
      // The panel reads with the read token only to check it can see the project.
      if (chatServer && !['Bearer test', 'Bearer github_pat_neuf', 'Bearer github_pat_sansdroit', 'Bearer github_pat_autre'].includes(auth)) {
        if (req.method() === 'GET' && path === '/repos/o/r/contents/factory.config.json') return json({ content: Buffer.from(JSON.stringify(config)).toString('base64'), encoding: 'base64', sha: 's' });
        return json({ message: 'Resource not accessible by personal access token' }, 403);
      }
      if (chatServer && req.method() === 'PUT' && req.postDataJSON()?.branch === 'factory-chat') {
        writes.push({ method: 'PUT', path, body: req.postDataJSON() });
        if (chatServer.saveDelay) await new Promise((r) => setTimeout(r, chatServer.saveDelay));
        if (failing && failing.has(path)) return json({ message: 'Server Error' }, 500);
        const name = /^\/repos\/o\/r\/contents\/(?:chats\/(.+)\.json|index\.json)$/.exec(path);
        // As GitHub: a write with a stale sha (or none on an existing file) is refused.
        const stored = name && (name[1] ? chatBranch.chats[name[1]] : chatBranch.index.length ? chatBranch.index : null);
        if (stored && req.postDataJSON().sha !== `s${JSON.stringify(stored).length}`) return json({ message: 'sha mismatch' }, 409);
        const data = JSON.parse(Buffer.from(req.postDataJSON().content, 'base64').toString());
        if (name?.[1]) chatBranch.chats[name[1]] = data; else if (name) chatBranch.index = data;
        return json({ content: { sha: 'n' } });
      }
      // A bug or a feature (never a chat conversation): created as GitHub does, with its number and link.
      if (req.method() === 'POST' && path === '/repos/o/r/issues' && !(req.postDataJSON()?.labels || []).includes('factory:question') && ![failing, forbidden, missing, offline].some((set) => set?.has(path))) {
        const made = req.postDataJSON();
        // `refuseIssues`: GitHub refuses the first n requests (the network dropped).
        if (chatServer?.refuseIssues > writes.filter((w) => w.path === path && !w.ok).length) {
          writes.push({ method: 'POST', path, body: made });
          return json({ message: 'Server Error' }, 500);
        }
        if (issueDelay) await new Promise((r) => setTimeout(r, issueDelay));
        writes.push({ method: 'POST', path, body: made, ok: true });
        const number = 100 + issues.length;
        // The factory then queues a new feature (the board shows it in « File d'attente »).
        issues.push(issue(number, made.title, made.labels.includes('factory:feature') ? [...made.labels, 'factory:queued'] : made.labels, { body: made.body }));
        return json({ number, html_url: `https://github.com/o/r/issues/${number}` }, 201);
      }
      // A conversation by the slow path: created as GitHub does, so the panel opens it and reads it again.
      if (req.method() === 'POST' && path === '/repos/o/r/issues' && (req.postDataJSON()?.labels || []).includes('factory:question') && ![failing, forbidden, missing, offline].some((set) => set?.has(path))) {
        const made = req.postDataJSON();
        writes.push({ method: 'POST', path, body: made });
        if (writeDelay) await new Promise((r) => setTimeout(r, writeDelay));
        const number = 100 + issues.length;
        const conv = issue(number, made.title, made.labels, { body: made.body, created_at: new Date().toISOString() });
        issues.push(conv);
        return json(conv, 201);
      }
      const usageFile = /^\/repos\/([^/]+\/[^/]+)\/contents\/usage\/(\d{4}-\d{2})\.json$/.exec(path);
      if (usageFile && req.method() === 'GET' && new URL(req.url()).searchParams.get('ref') === 'claude/factory-usage') {
        const data = usage[usageFile[1]]?.[usageFile[2]];
        if (data === undefined) return json({ message: 'Not Found' }, 404);
        if (typeof data === 'number') return json({ message: 'Server Error' }, data);
        if (data && typeof data === 'object' && 'big' in data) {
          if (req.headers().accept !== 'application/vnd.github.raw') return json({ content: '', encoding: 'none', size: 2_000_000, sha: 'u' });
          return typeof data.big === 'number' ? json({ message: 'Server Error' }, data.big) : json(data.big);
        }
        const text = data === 'invalid' ? '{ not json' : JSON.stringify(data);
        return json({ content: Buffer.from(text).toString('base64'), encoding: 'base64', sha: 'u' });
      }
      // Issue #711: the « Qualité » block's reads of a project given in `quality`.
      const qualityRepo = req.method() === 'GET' && Object.keys(quality).find((r) => path.startsWith(`/repos/${r}/`));
      if (qualityRepo) {
        const data = quality[qualityRepo];
        const rest = path.slice(`/repos/${qualityRepo}`.length);
        const qs = new URL(req.url()).searchParams;
        const note = /^\/contents\/docs\/notes\/(\d+)\.md$/.exec(rest)?.[1];
        const notes = data.notes || {};
        const shaOf = (n) => `q${n}-${notes[n].length}`;
        const ours = (rest === '/pulls' && qs.get('state') === 'closed' && !qs.get('base')) || (rest === '/issues' && qs.get('labels') === 'factory:bug')
          || rest === '/contents/docs/notes' || note;
        if (ours && data.fail) return json({ message: 'Server Error' }, 500);
        // Pages of 100, as GitHub (`page`, from 1); the given order is the answer's order.
        if (rest === '/pulls' && ours) { const pg = Number(qs.get('page') || 1); return json((data.pulls || []).slice((pg - 1) * 100, pg * 100), 200, true); }
        if (rest === '/issues' && ours) { const pg = Number(qs.get('page') || 1); return json((data.bugs || []).slice((pg - 1) * 100, pg * 100), 200, true); }
        if (rest === '/contents/docs/notes') return json(Object.keys(notes).map((n) => ({ name: `${n}.md`, path: `docs/notes/${n}.md`, type: 'file', sha: shaOf(n) })));
        if (note) return note in notes ? json({ content: Buffer.from(notes[note]).toString('base64'), encoding: 'base64', sha: shaOf(note) }) : json({ message: 'Not Found' }, 404);
      }
      // Issue #651: a dashboard asking for a reading of the top gauges goes to `gaugeAsks`, not to `writes`.
      if (req.method() === 'POST' && path === '/repos/phoibe/factory/actions/workflows/gauges.yml/dispatches') {
        gaugeAsks.push(req.postDataJSON());
        return route.fulfill({ status: 204 });
      }
      // Issue #959: the last regular wake-up, `wake.minutes` ago (`wake.fail`: GitHub does not answer). Read at each call.
      if (wake && req.method() === 'GET' && path === '/repos/phoibe/factory/actions/workflows/wake.yml/runs') {
        return wake.fail ? json({ message: 'Server Error' }, 500) : json({ workflow_runs: [{ created_at: new Date(Date.now() - wake.minutes * 60_000).toISOString() }] });
      }
      if (req.method() !== 'GET') {
        writes.push({ method: req.method(), path, body: req.postDataJSON?.() ?? null });
        if (writeDelay) await new Promise((r) => setTimeout(r, writeDelay));
        if (forbidden && forbidden.has(path)) return json({ message: 'Resource not accessible by personal access token' }, 403);
        // `missing`: GitHub answers 404 to a write the token may not do (issue #398). `offline`: the network drops.
        if (missing && missing.has(path)) return json({ message: 'Not Found' }, 404);
        if (offline && offline.has(path)) return route.abort('internetdisconnected');
        return failing && failing.has(path) ? json({ message: 'Server Error' }, 500) : json({});
      }
      if (path === '/user/repos') return json(repos.map((full, i) => ({ id: i + 1, full_name: full, name: names[full] || full.split('/')[1], owner: { login: full.split('/')[0] }, default_branch: 'main', private: !publicRepos.includes(full), html_url: `https://github.com/${full}`, homepage: homepages[full] || '', created_at: created[full] || '2026-01-01T00:00:00Z', ...(pushed[full] ? { pushed_at: pushed[full] } : {}) })));
      // The factory's own branch files (dev server status and general setting, issue #271).
      const own = /^\/repos\/phoibe\/factory\/contents\/(.+)$/.exec(path)?.[1];
      // A file given as a string is served as it is (to test a file that is not valid JSON); `failing` makes its read fail.
      if (own && req.method() === 'GET' && failing?.has(path)) return json({ message: 'Server Error' }, 500);
      if (own) return own in factoryFiles ? json({ content: Buffer.from(typeof factoryFiles[own] === 'string' ? factoryFiles[own] : JSON.stringify(factoryFiles[own])).toString('base64'), encoding: 'base64', sha: 'f' }) : json({ message: 'Not Found' }, 404);
      if (chatServer && new URL(req.url()).searchParams.get('ref') === 'factory-chat') {
        const name = /^\/repos\/o\/r\/contents\/(?:chats\/(.+)\.json|index\.json)$/.exec(path);
        const data = name && (name[1] ? chatBranch.chats[name[1]] : chatBranch.index);
        if (!data) return json({ message: 'Not Found' }, 404);
        if (req.headers().accept === 'application/vnd.github.raw') return json(data);
        // GitHub lets the browser keep a contents answer for 60 s.
        return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'cache-control': 'private, max-age=60' },
          body: JSON.stringify({ content: Buffer.from(JSON.stringify(data)).toString('base64'), encoding: 'base64', sha: `s${JSON.stringify(data).length}` }) });
      }
      if (chatServer && path === '/repos/o/r/branches/factory-chat') return json({ name: 'factory-chat' });
      if (path.endsWith('/contents/factory.config.json')) return json({ content: Buffer.from(JSON.stringify(config)).toString('base64'), encoding: 'base64', sha: configMeta.sha });
      if (path.endsWith('/contents/PRODUCT.md')) return framedRepos.some((r) => path === `/repos/${r}/contents/PRODUCT.md`) ? json({ content: '', encoding: 'base64', sha: 'p' }) : json({}, 404);
      if (failing && failing.has(path)) return json({ message: 'Server Error' }, 500);
      const workflowsOf = (full) => [...new Set((actions[full]?.runs || []).map((r) => r.path))].map((p, i) => ({ id: i + 1, path: p, state: 'active' }));
      const listOf = /^\/repos\/([^/]+\/[^/]+)\/actions\/workflows$/.exec(path)?.[1];
      if (listOf) {
        const all = workflowsOf(listOf);
        return json({ total_count: all.length, workflows: Number(new URL(req.url()).searchParams.get('page') || 1) === 1 ? all : [] });
      }
      const ranOf = /^\/repos\/([^/]+\/[^/]+)\/actions\/workflows\/(\d+)\/runs$/.exec(path);
      if (ranOf) {
        const q = new URL(req.url()).searchParams;
        const file = workflowsOf(ranOf[1]).find((w) => w.id === Number(ranOf[2]))?.path;
        const runs = (actions[ranOf[1]]?.runs || []).filter((r) => r.path === file && ['branch', 'event', 'status'].every((k) => !q.get(k) || r[k === 'branch' ? 'head_branch' : k] === q.get(k)));
        return json({ total_count: runs.length, workflow_runs: runs });
      }
      const runsOf = /^\/repos\/([^/]+\/[^/]+)\/actions\/runs$/.exec(path)?.[1];
      if (runsOf) {
        // As GitHub: `status=` keeps the runs in that state (the board reads the runs under way, issue #783 the finished ones).
        const wanted = new URL(req.url()).searchParams.get('status');
        const runs = (actions[runsOf]?.runs || []).filter((r) => !wanted || r.status === wanted);
        return json({ total_count: runs.length, workflow_runs: runs });
      }
      const jobsOf = /^\/repos\/([^/]+\/[^/]+)\/actions\/runs\/(\d+)\/jobs$/.exec(path);
      if (jobsOf) return json({ total_count: (actions[jobsOf[1]]?.jobs?.[jobsOf[2]] || []).length, jobs: actions[jobsOf[1]]?.jobs?.[jobsOf[2]] || [] });
      const file = /^\/repos\/o\/r\/contents\/(.+)$/.exec(path)?.[1];
      // `refFiles`: the files of other branches (ref → path → text); without it a read on any branch gets `files`.
      const onRef = refFiles && new URL(req.url()).searchParams.get('ref');
      if (file && onRef) return file in (refFiles[onRef] || {}) ? json({ content: Buffer.from(refFiles[onRef][file]).toString('base64'), encoding: 'base64', sha: `s-${onRef}` }) : json({ message: 'Not Found' }, 404);
      // A `files` value that is an array of names is a folder (issue #701: docs/changelog.d).
      if (file && Array.isArray(files[file])) return json(files[file].map((name) => ({ name, path: `${file}/${name}`, type: 'file', sha: 's' })));
      if (file && file in files) return json({ content: Buffer.from(files[file]).toString('base64'), encoding: 'base64', sha: 's' });
      if (file && !path.endsWith('factory.config.json')) return json({ message: 'Not Found' }, 404);
      if (path === '/repos/o/r/commits') {
        const date = fileDates[new URL(req.url()).searchParams.get('path')];
        return json(date ? [{ sha: 'c', commit: { committer: { date } } }] : []);
      }
      const thread = /^\/repos\/o\/r\/issues\/(\d+)\/comments$/.exec(path)?.[1];
      // Pages of 100, as GitHub (`page`, from 1).
      if (thread && comments[thread]) { const pg = Number(new URL(req.url()).searchParams.get('page') || 1); return json(comments[thread].slice((pg - 1) * 100, pg * 100), 200, true); }
      const one = /^\/repos\/o\/r\/issues\/(\d+)$/.exec(path)?.[1];
      if (one && issues.some((i) => String(i.number) === one)) return json(issues.find((i) => String(i.number) === one));
      if (path === '/repos/o/r/issues/events') return json(new URL(req.url()).searchParams.get('page') === '1' ? events : []);
      // Issue #790: the « Suite complète » result the relay keeps in refs/factory/state-suite (commit message = JSON).
      if (path === '/repos/o/r/git/ref/factory/state-suite') return suite ? json({ object: { sha: 'suite-state' } }) : json({ message: 'Not Found' }, 404);
      if (path === '/repos/o/r/git/commits/suite-state') return json({ message: JSON.stringify(suite) });
      // Issue #801: the traversals the relay keeps in refs/factory/state-traversal (commit message = JSON).
      if (path === '/repos/o/r/git/ref/factory/state-traversal') return traversal ? json({ object: { sha: 'traversal-state' } }) : json({ message: 'Not Found' }, 404);
      if (path === '/repos/o/r/git/commits/traversal-state') return json({ message: JSON.stringify(traversal) });
      // Issue #794: the contract card the relay remembers in refs/factory/state-<CONTRACT_STATE> (commit message = JSON).
      if (path === `/repos/o/r/git/ref/factory/state-${CONTRACT_STATE}`) return contract ? json({ object: { sha: 'contract-state' } }) : json({ message: 'Not Found' }, 404);
      if (path === '/repos/o/r/git/commits/contract-state') return json({ message: JSON.stringify(contract) });
      // Issue #792: the stuck-card detector's clocks, in refs/factory/state-stuck (commit message = JSON).
      if (path === '/repos/o/r/git/ref/factory/state-stuck') return stuck ? json({ object: { sha: 'stuck-state' } }) : json({ message: 'Not Found' }, 404);
      if (path === '/repos/o/r/git/commits/stuck-state') return json({ message: JSON.stringify(stuck) });
      // refs/factory/live: the commit the site's version tag names (issue #372), kept by the relay.
      if (path === '/repos/o/r/git/ref/factory/live') return deploy?.liveRef ? json({ object: { sha: deploy.liveRef } }) : json({ message: 'Not Found' }, 404);
      const ref = /^\/repos\/o\/r\/git\/ref\/heads\/(.+)$/.exec(path)?.[1];
      if (ref) return branches[ref] ? json({ object: { sha: branches[ref] } }) : json({ message: 'Not Found' }, 404);
      const tag = /^\/repos\/o\/r\/git\/ref\/tags\/(.+)$/.exec(path)?.[1];
      if (tag) return tags[tag] ? json({ object: { type: 'tag', sha: `obj-${tag}` } }) : json({ message: 'Not Found' }, 404);
      const tagged = /^\/repos\/o\/r\/git\/tags\/obj-(.+)$/.exec(path)?.[1];
      if (tagged) return json({ object: { type: 'commit', sha: tags[tagged] } });
      const q = new URL(req.url()).searchParams;
      if (path === '/repos/o/r/issues' && q.get('labels') === 'factory:production' && q.get('state') === 'all') return json(Number(q.get('page') || 1) === 1 ? releases : []);
      if (deploy && path === '/repos/o/r/deployments') return json(deploy.deployments || []);
      if (stable && path === '/repos/phoibe/factory/compare/stable...main') return json(stable);
      // compare and pulls answer for one ref only: a journey pins the branch the panel must read.
      const statusOf = /^\/repos\/o\/r\/deployments\/(\d+)\/statuses$/.exec(path)?.[1];
      if (deploy && statusOf) return json(deploy.statuses?.[statusOf] || []);
      const cmp = deploy && /^\/repos\/o\/r\/compare\/[^.]+\.\.\.(.+)$/.exec(path)?.[1];
      if (cmp) return cmp === (deploy.branch || 'main') ? json(deploy.compare || { commits: [] }) : json({ message: 'Not Found' }, 404);
      // An open PR on the board (issue #754: its head sha, `head: { sha }` on the item) answers from `issues`.
      const openPull = /^\/repos\/o\/r\/pulls\/(\d+)$/.exec(path)?.[1];
      const boardPull = openPull && issues.find((i) => i.pull_request && String(i.number) === openPull);
      if (boardPull) return json(boardPull);
      const onePull = deploy && /^\/repos\/o\/r\/pulls\/(\d+)$/.exec(path)?.[1];
      if (onePull) {
        const found = (deploy.otherPulls || []).find((p) => String(p.number) === onePull);
        return found ? json(found) : json({ message: 'Not Found' }, 404);
      }
      // The board's « Terminé » reads the closed PRs of every branch (no `base`): `closedPulls` (issue #671).
      if (path === '/repos/o/r/pulls' && q.get('state') === 'closed' && !q.get('base')) return json(closedPulls);
      if (deploy && path === '/repos/o/r/pulls') return q.get('base') === (deploy.branch || 'main') ? json(deploy.pulls || []) : json([]);
      // Merged PRs waiting for « Mise en production » (issue #294).
      if (path === '/repos/o/r/issues' && q.get('labels') === 'factory:awaiting-production') return json(awaiting);
      const labelled = (list) => (q.get('labels') === 'factory:question' ? list.filter((i) => (i.labels || []).some((l) => (l?.name ?? l) === 'factory:question')) : list);
      if (path === '/repos/o/r/issues') return json(labelled(q.get('state') === 'closed' ? closed : issues));
      // The other projects' open requests (project list dots, issue #314).
      const otherThread = /^\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)\/comments$/.exec(path);
      if (otherThread && repoComments[otherThread[1]]?.[otherThread[2]]) return json(repoComments[otherThread[1]][otherThread[2]]);
      const other = /^\/repos\/([^/]+\/[^/]+)\/issues$/.exec(path)?.[1];
      if (other && repoIssues[other]) return json(q.get('state') === 'closed' ? repoClosed[other] || [] : repoIssues[other]);
      // The other projects have no file (a PRODUCT.md only when framed, above).
      if (/^\/repos\/[^/]+\/[^/]+\/contents\//.test(path)) return json({ message: 'Not Found' }, 404);
      return json([]);
    });
    await journey({ page, writes, gaugeAsks, reads, probes, chatCalls, chatBranch, chatKey: key, context, browser, url: `http://localhost:${server.address().port}/` });
  } finally {
    // Issue #842: a fake answer still in flight when the journey ends (a tab the panel opened, a slow write) must not
    // fail the journey once the browser is closing.
    for (const routed of [...(context?.pages() || []), context].filter(Boolean)) await routed.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
    await browser.close();
    server.close();
    chatHttp?.closeAllConnections();
    chatHttp?.close();
  }
}
