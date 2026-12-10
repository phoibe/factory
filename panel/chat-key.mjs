// The chat server's secret key (issue #737), without any screen (tested in test/panel-chat-key.test.mjs).
// The chat server's address holds a key nobody can guess: `FACTORY_CHAT_KEY`, kept twice in the `github-pages`
// environment of the factory's repository — as a variable (the panel reads it with the owner's token) and as a secret
// (only the deployment reads it). The first device that finds no key draws one, stores it twice, then redeploys.
// Everything here is pure or gets its I/O from the caller, so Node can load it: no DOM, no token, no address.
import { githubBusy } from './chat.mjs';
import { tokenCreateUrl } from './lib.mjs';

export const CHAT_KEY_NAME = 'FACTORY_CHAT_KEY';
export const CHAT_KEY_ENV = 'github-pages';
export const isChatKey = (v) => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v);

// 16 random bytes, as 32 lowercase hex.
export const drawChatKey = (random = (a) => crypto.getRandomValues(a)) => {
  const bytes = new Uint8Array(16);
  random(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
};

export const keyPaths = (repo) => {
  const env = `/repos/${repo}/environments/${CHAT_KEY_ENV}`;
  return {
    variable: `${env}/variables/${CHAT_KEY_NAME}`,
    variables: `${env}/variables?per_page=1`, // only asks whether the token may read the list
    secret: `${env}/secrets/${CHAT_KEY_NAME}`,
    publicKey: `${env}/secrets/public-key`,
    create: `${env}/variables`,
    dispatch: `/repos/${repo}/actions/workflows/pages.yml/dispatches`,
    environment: env, // its deployment branch policy, read before any write
  };
};

// What a GitHub answer means for the key. A rate limit or a broken GitHub is never « no right »: the card asking
// for a new token must not show because GitHub is busy.
export const keyAnswer = (status, headers, message = '') => {
  if (status >= 200 && status < 300) return 'ok';
  if (status === 401) return 'expired';
  if (status === 0 || githubBusy(status, headers, message)) return 'down';
  if (status === 404) return 'missing';
  if (status === 403) return 'no-right';
  return 'down';
};

// The rights a token needs to read the key and write its secret (the login page's link asks for them too).
export const TOKEN_RIGHTS = 'environments=write&secrets=write';
// A new name (GitHub refuses two tokens with the same name, and the old « factory panneau » still exists).
const pad = (n) => String(n).padStart(2, '0');
export const newTokenName = (now = new Date()) => `factory panneau ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
// The panel's token, made again as the login page has it made on this device: on a computer one year under a new
// dated name; on a phone (issue #736) 90 days under the phone's dated name.
export const panelTokenUrl = (phone, now = new Date()) => tokenCreateUrl(phone, now, phone ? undefined : newTokenName(now));

export const KEY_OTHER_ACCOUNT = "Ce jeton est celui d'un autre compte GitHub : pour changer de compte, utilisez « Se déconnecter ».";
export const KEY_NO_RIGHT = "Ce jeton n'a pas le droit de lire l'adresse du serveur : recréez-le avec le bouton ci-dessus.";
export const KEY_TOKEN_REFUSED = 'GitHub refuse ce jeton : copiez-le de nouveau depuis GitHub.';
export const KEY_GITHUB_DOWN = 'GitHub ne répond pas, réessayez dans un instant.';

// One call, sorted. A 403 says in the console which right GitHub wanted.
async function ask(io, method, path, body) {
  const r = await io.call(method, path, body);
  const status = r?.status ?? 0;
  const headers = r?.headers;
  if (status === 403) console.warn(`GitHub refuse ${method} ${path} : droit attendu`, headers?.get?.('x-accepted-github-permissions'));
  return { answer: keyAnswer(status, headers, r?.data?.message), status, data: r?.data };
}

// The variable is never masked: only the environment's deployment branch policy keeps other workflows (another
// branch, a dispatch on another ref, a fork's PR declaring the environment) from reading it. Fail closed: no write
// unless the environment is limited to chosen or protected branches.
export const limitedToBranches = (environment) => {
  const policy = environment?.deployment_branch_policy;
  return !!policy && (policy.protected_branches === true || policy.custom_branch_policies === true);
};
export const ENV_OPEN_WARNING = "L'environnement github-pages doit être limité à la branche main (Settings > Environments > github-pages > Deployment branches) : l'adresse du serveur de discussion n'est ni tirée ni réécrite.";

const STOPPED = { state: 'stopped' };
const failed = (answer) => ({ state: answer === 'missing' ? 'no-right' : answer });

// Reads the key, or draws and stores it; repairs a secret missing or older than the variable (a creation cut half
// way: tab closed, GitHub failing). Stops as soon as `io.alive()` says the token changed. Creating the key is
// account-wide: a change of project or tab does not stop it.
export async function ensureChatKey(io, repo) {
  const p = keyPaths(repo);
  const go = async (method, path, body) => {
    const r = await ask(io, method, path, body);
    return io.alive() ? r : null;
  };

  // Before the first write: null when the environment is limited, else the state to give (nothing written).
  const guard = async () => {
    const r = await go('GET', p.environment);
    if (!r) return STOPPED;
    if (r.answer !== 'ok') return failed(r.answer);
    if (limitedToBranches(r.data)) return null;
    console.warn(ENV_OPEN_WARNING);
    return { state: 'down' };
  };

  // Writes the secret, then redeploys: never the dispatch without the secret. A failure here still gives the key
  // (the variable holds it): the next session sees the secret missing or stale and writes it again. A token without
  // the secrets right never could: no-right, so the card asks for a new token.
  const unwritten = (answer, key) => (answer === 'no-right' ? { state: 'no-right' } : { state: 'ready', key });
  const store = async (key, publicKey) => {
    let pk = publicKey;
    if (!pk) {
      const r = await go('GET', p.publicKey);
      if (!r) return STOPPED;
      if (r.answer !== 'ok') return unwritten(r.answer, key);
      pk = r.data;
    }
    const encrypted = await io.seal(pk.key, key);
    if (!io.alive()) return STOPPED;
    const put = await go('PUT', p.secret, { encrypted_value: encrypted, key_id: pk.key_id });
    if (!put) return STOPPED;
    if (put.answer !== 'ok') return unwritten(put.answer, key);
    const sent = await go('POST', p.dispatch, { ref: 'main' });
    if (!sent) return STOPPED;
    return { state: 'ready', key };
  };

  const read = await go('GET', p.variable);
  if (!read) return STOPPED;

  if (read.answer === 'ok' && isChatKey(read.data?.value)) {
    const key = read.data.value;
    const secret = await go('GET', p.secret);
    if (!secret) return STOPPED;
    if (secret.answer === 'no-right') return { state: 'no-right' }; // it could never repair a stale secret
    const stale = secret.answer === 'missing'
      || (secret.answer === 'ok' && Date.parse(secret.data?.updated_at) < Date.parse(read.data.updated_at));
    if (!stale) return { state: 'ready', key };
    return (await guard()) ?? store(key);
  }

  if (read.answer === 'ok') { // a value that is not a key (written by hand): replaced
    const refused = await guard();
    if (refused) return refused;
    const pk = await go('GET', p.publicKey);
    if (!pk) return STOPPED;
    if (pk.answer !== 'ok') return failed(pk.answer);
    const key = io.draw();
    const patch = await go('PATCH', p.variable, { name: CHAT_KEY_NAME, value: key });
    if (!patch) return STOPPED;
    if (patch.answer !== 'ok') return failed(patch.answer);
    return store(key, pk.data);
  }

  if (read.answer !== 'missing') return failed(read.answer);
  // GitHub also answers 404 to a token that may not see the environment: the list tells them apart.
  const list = await go('GET', p.variables);
  if (!list) return STOPPED;
  if (list.answer !== 'ok') return failed(list.answer);
  const refused = await guard();
  if (refused) return refused;

  const pk = await go('GET', p.publicKey);
  if (!pk) return STOPPED;
  if (pk.answer !== 'ok') return failed(pk.answer);
  const key = io.draw();
  const made = await go('POST', p.create, { name: CHAT_KEY_NAME, value: key });
  if (!made) return STOPPED;
  if (made.status === 409) { // another device created it first: its key, already stored and deploying
    const again = await go('GET', p.variable);
    if (!again) return STOPPED;
    if (again.answer === 'ok' && isChatKey(again.data?.value)) return { state: 'ready', key: again.data.value };
    return failed(again.answer === 'ok' ? 'down' : again.answer);
  }
  if (made.answer !== 'ok') return failed(made.answer);
  return store(key, pk.data);
}

// Checks a pasted token before the panel keeps it: GitHub accepts it, it is the owner's, and it may read the key.
// Gives the message to show, or null. Throws KEY_GITHUB_DOWN when GitHub does not answer. Writes nothing.
export async function checkNewToken(io, ownerLogin, repo) {
  const p = keyPaths(repo);
  const step = async (path) => {
    const r = await ask(io, 'GET', path);
    if (r.answer === 'down') throw new Error(KEY_GITHUB_DOWN);
    return r;
  };
  const user = await step('/user');
  if (user.answer !== 'ok') return KEY_TOKEN_REFUSED;
  if (String(user.data?.login || '').toLowerCase() !== String(ownerLogin || '').toLowerCase()) return KEY_OTHER_ACCOUNT;
  for (const path of [p.variables, p.publicKey]) {
    const r = await step(path);
    if (r.answer === 'expired') return KEY_TOKEN_REFUSED;
    if (r.answer !== 'ok') return KEY_NO_RIGHT;
  }
  return null;
}
