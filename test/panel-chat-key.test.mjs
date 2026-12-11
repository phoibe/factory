import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CHAT_KEY_NAME, CHAT_KEY_ENV, isChatKey, drawChatKey, keyPaths, keyAnswer, TOKEN_RIGHTS, panelTokenUrl, newTokenName,
  KEY_OTHER_ACCOUNT, KEY_NO_RIGHT, KEY_TOKEN_REFUSED, KEY_GITHUB_DOWN, ensureChatKey, checkNewToken,
} from '../panel/chat-key.mjs';
import { tokenCreateUrl } from '../panel/lib.mjs';

const REPO = 'phoibe/factory';
const P = keyPaths(REPO);
const OLD = 'a'.repeat(32);
const NEW = 'b'.repeat(32);
const OTHER = 'c'.repeat(32);
const PUBLIC = { key_id: 'kid-1', key: 'cHVibGljLWtleQ==' };
const VARIABLE = (value, updated_at = '2026-12-01T10:00:00Z') => ({ status: 200, data: { name: CHAT_KEY_NAME, value, updated_at } });
const SECRET = (updated_at = '2026-12-02T10:00:00Z') => ({ status: 200, data: { name: CHAT_KEY_NAME, updated_at } });
const answer = (status, data = {}, headers = {}) => ({ status, data, headers: new Headers(headers) });
const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const POLICY = (protected_branches, custom_branch_policies) => ({ status: 200, data: { name: 'github-pages', deployment_branch_policy: { protected_branches, custom_branch_policies } } });
const OPEN = { status: 200, data: { name: 'github-pages', deployment_branch_policy: null } };

// A fake GitHub: `routes` maps "METHOD path" to an answer, or to a list of answers given in turn.
// Anything not listed is a 404, like a missing variable or secret.
const fakeIo = (routes, { alive = () => true, draws = [NEW] } = {}) => {
  const calls = [];
  const sealed = [];
  const left = [...draws];
  const io = {
    calls,
    sealed,
    async call(method, path, body) {
      calls.push([method, path, body]);
      let r = routes[`${method} ${path}`] ?? (`${method} ${path}` === `GET ${P.environment}` ? POLICY(false, true) : undefined);
      if (Array.isArray(r)) r = r.length > 1 ? r.shift() : r[0];
      r ??= { status: 404, data: { message: 'Not Found' } };
      return { headers: new Headers(), data: {}, ...r, headers: r.headers instanceof Headers ? r.headers : new Headers(r.headers || {}) };
    },
    async seal(publicKey, text) { sealed.push([publicKey, text]); return `sealed(${text})`; },
    draw: () => left.shift(),
    alive,
  };
  return io;
};
const writes = (io) => io.calls.filter(([m]) => WRITES.has(m));
const quiet = (t) => t.mock.method(console, 'warn', () => {});

test('the key names and paths live in the github-pages environment', () => {
  assert.equal(CHAT_KEY_NAME, 'FACTORY_CHAT_KEY');
  assert.equal(CHAT_KEY_ENV, 'github-pages');
  const base = '/repos/phoibe/factory/environments/github-pages';
  assert.deepEqual(P, {
    variable: `${base}/variables/FACTORY_CHAT_KEY`,
    variables: `${base}/variables?per_page=1`,
    secret: `${base}/secrets/FACTORY_CHAT_KEY`,
    publicKey: `${base}/secrets/public-key`,
    create: `${base}/variables`,
    dispatch: '/repos/phoibe/factory/actions/workflows/pages.yml/dispatches',
    environment: base,
  });
});

test('isChatKey accepts only 32 lowercase hex', () => {
  assert.equal(isChatKey(OLD), true);
  assert.equal(isChatKey('0123456789abcdef0123456789abcdef'), true);
  for (const v of ['', null, undefined, 'a'.repeat(31), 'a'.repeat(33), 'A'.repeat(32), 'g'.repeat(32), ` ${'a'.repeat(31)}`, 42]) assert.equal(isChatKey(v), false, String(v));
});

test('drawChatKey turns 16 random bytes into 32 hex', () => {
  assert.equal(drawChatKey((a) => a.fill(0xab)), 'ab'.repeat(16));
  assert.equal(drawChatKey((a) => a.fill(0x01)), '01'.repeat(16));
  const k = drawChatKey();
  assert.ok(isChatKey(k), k);
  assert.notEqual(drawChatKey(), k);
});

test('keyAnswer sorts GitHub answers', () => {
  const h = new Headers();
  assert.equal(keyAnswer(200, h), 'ok');
  assert.equal(keyAnswer(201, h), 'ok');
  assert.equal(keyAnswer(204, h), 'ok');
  assert.equal(keyAnswer(401, h), 'expired');
  assert.equal(keyAnswer(404, h), 'missing');
  assert.equal(keyAnswer(403, h), 'no-right');
  assert.equal(keyAnswer(0, h), 'down');
  assert.equal(keyAnswer(500, h), 'down');
  assert.equal(keyAnswer(429, h), 'down');
  assert.equal(keyAnswer(409, h), 'down');
  assert.equal(keyAnswer(422, h), 'down');
  assert.equal(keyAnswer(403, new Headers({ 'x-ratelimit-remaining': '0' })), 'down');
  assert.equal(keyAnswer(403, h, 'You have exceeded a secondary rate limit'), 'down');
  assert.equal(keyAnswer(0, undefined), 'down');
});

test('ensureChatKey reads the existing key', async () => {
  const io = fakeIo({ [`GET ${P.variable}`]: VARIABLE(OLD), [`GET ${P.secret}`]: SECRET() });
  assert.deepEqual(await ensureChatKey(io, REPO), { state: 'ready', key: OLD });
  assert.deepEqual(io.calls.map(([m, p]) => [m, p]), [['GET', P.variable], ['GET', P.secret]]);
  assert.deepEqual(writes(io), []);
});

test('the first device draws the key, stores it twice and redeploys', async () => {
  const io = fakeIo({
    [`GET ${P.variables}`]: answer(200, { total_count: 0, variables: [] }),
    [`GET ${P.publicKey}`]: { status: 200, data: PUBLIC },
    [`POST ${P.create}`]: answer(201),
    [`PUT ${P.secret}`]: answer(201),
    [`POST ${P.dispatch}`]: answer(204),
  });
  assert.deepEqual(await ensureChatKey(io, REPO), { state: 'ready', key: NEW });
  assert.deepEqual(writes(io), [
    ['POST', P.create, { name: 'FACTORY_CHAT_KEY', value: NEW }],
    ['PUT', P.secret, { encrypted_value: `sealed(${NEW})`, key_id: 'kid-1' }],
    ['POST', P.dispatch, { ref: 'main' }],
  ]);
  assert.deepEqual(io.sealed, [[PUBLIC.key, NEW]]);
});

test("two devices at once: a 409 reads the other device's key", async () => {
  const io = fakeIo({
    [`GET ${P.variable}`]: [answer(404), VARIABLE(OTHER)],
    [`GET ${P.variables}`]: answer(200),
    [`GET ${P.publicKey}`]: { status: 200, data: PUBLIC },
    [`POST ${P.create}`]: answer(409, { message: 'Already exists' }),
  });
  assert.deepEqual(await ensureChatKey(io, REPO), { state: 'ready', key: OTHER });
  assert.deepEqual(writes(io).map(([m, p]) => [m, p]), [['POST', P.create]]);
  assert.deepEqual(io.sealed, []);
});

test('a key erased by hand is drawn again', async () => {
  const io = fakeIo({
    [`GET ${P.variables}`]: answer(200, { total_count: 3 }),
    [`GET ${P.publicKey}`]: { status: 200, data: PUBLIC },
    [`POST ${P.create}`]: answer(201),
    [`PUT ${P.secret}`]: answer(204),
    [`POST ${P.dispatch}`]: answer(204),
    [`GET ${P.secret}`]: SECRET(), // the old secret is still there: it is written again anyway
  });
  assert.deepEqual(await ensureChatKey(io, REPO), { state: 'ready', key: NEW });
  assert.deepEqual(writes(io).map(([m, p]) => [m, p]), [['POST', P.create], ['PUT', P.secret], ['POST', P.dispatch]]);
});

test('a token without the right gets no-right', async (t) => {
  const warn = quiet(t);
  const cases = [
    { [`GET ${P.variable}`]: answer(403, { message: 'Resource not accessible by personal access token' }, { 'x-accepted-github-permissions': 'environments=read' }) },
    { [`GET ${P.variables}`]: answer(404) },
    { [`GET ${P.variables}`]: answer(200), [`GET ${P.publicKey}`]: answer(403, { message: 'Resource not accessible by personal access token' }) },
    { [`GET ${P.variables}`]: answer(200), [`GET ${P.publicKey}`]: answer(404) },
  ];
  for (const routes of cases) {
    const io = fakeIo(routes);
    assert.deepEqual(await ensureChatKey(io, REPO), { state: 'no-right' }, JSON.stringify(Object.keys(routes)));
    assert.deepEqual(writes(io), []);
  }
  assert.ok(warn.mock.calls.some((c) => c.arguments.some((a) => String(a).includes('environments=read'))), 'the wanted permission is logged');
});

test('GitHub down or limiting is never no-right', async (t) => {
  quiet(t);
  const downs = [
    answer(500), answer(502), answer(429), { status: 0, data: null },
    answer(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0' }),
    answer(403, { message: 'You have exceeded a secondary rate limit' }),
  ];
  for (const down of downs) {
    // while reading the key, while listing, while reading the public key, while creating
    const at = [
      { [`GET ${P.variable}`]: down },
      { [`GET ${P.variables}`]: down },
      { [`GET ${P.variables}`]: answer(200), [`GET ${P.publicKey}`]: down },
      { [`GET ${P.variables}`]: answer(200), [`GET ${P.publicKey}`]: { status: 200, data: PUBLIC }, [`POST ${P.create}`]: down },
    ];
    for (const routes of at) {
      const io = fakeIo(routes);
      assert.deepEqual(await ensureChatKey(io, REPO), { state: 'down' }, `${down.status} ${JSON.stringify(Object.keys(routes))}`);
    }
  }
});

test('an expired token says so', async () => {
  const io = fakeIo({ [`GET ${P.variable}`]: answer(401, { message: 'Bad credentials' }) });
  assert.deepEqual(await ensureChatKey(io, REPO), { state: 'expired' });
});

test('a stale or missing secret is written again', async () => {
  const cases = [
    { [`GET ${P.secret}`]: answer(404) },
    { [`GET ${P.secret}`]: SECRET('2026-11-30T09:00:00Z') },
  ];
  for (const extra of cases) {
    const io = fakeIo({
      [`GET ${P.variable}`]: VARIABLE(OLD, '2026-12-01T10:00:00Z'),
      [`GET ${P.publicKey}`]: { status: 200, data: PUBLIC },
      [`PUT ${P.secret}`]: answer(204),
      [`POST ${P.dispatch}`]: answer(204),
      ...extra,
    });
    assert.deepEqual(await ensureChatKey(io, REPO), { state: 'ready', key: OLD });
    assert.deepEqual(writes(io), [
      ['PUT', P.secret, { encrypted_value: `sealed(${OLD})`, key_id: 'kid-1' }],
      ['POST', P.dispatch, { ref: 'main' }],
    ]);
  }
});

test('a secret as fresh as the variable is left alone', async () => {
  const io = fakeIo({ [`GET ${P.variable}`]: VARIABLE(OLD, '2026-12-01T10:00:00Z'), [`GET ${P.secret}`]: SECRET('2026-12-01T10:00:00Z') });
  assert.deepEqual(await ensureChatKey(io, REPO), { state: 'ready', key: OLD });
  assert.deepEqual(writes(io), []);
});

test('a secret GitHub cannot show right now is not a problem', async (t) => {
  quiet(t);
  for (const secret of [answer(502), answer(0)]) {
    const io = fakeIo({ [`GET ${P.variable}`]: VARIABLE(OLD), [`GET ${P.secret}`]: secret });
    assert.deepEqual(await ensureChatKey(io, REPO), { state: 'ready', key: OLD });
    assert.deepEqual(writes(io), []);
  }
});

// A token without the secrets right could never repair a stale secret: the card asks for a new token instead.
test('a token that may not see or write the secret gets no-right', async (t) => {
  quiet(t);
  const refused = answer(403, { message: 'Resource not accessible by personal access token' });
  const cases = [
    { [`GET ${P.secret}`]: refused },
    { [`GET ${P.secret}`]: answer(404), [`GET ${P.publicKey}`]: refused },
    { [`GET ${P.secret}`]: answer(404), [`GET ${P.publicKey}`]: { status: 200, data: PUBLIC }, [`PUT ${P.secret}`]: refused },
    { [`GET ${P.secret}`]: SECRET('2026-11-30T09:00:00Z'), [`GET ${P.publicKey}`]: { status: 200, data: PUBLIC }, [`PUT ${P.secret}`]: refused },
  ];
  for (const routes of cases) {
    const io = fakeIo({ [`GET ${P.variable}`]: VARIABLE(OLD, '2026-12-01T10:00:00Z'), ...routes });
    assert.deepEqual(await ensureChatKey(io, REPO), { state: 'no-right' }, JSON.stringify(Object.keys(routes)));
    assert.ok(!io.calls.some(([m, p]) => m === 'POST' && p === P.dispatch), 'no dispatch');
  }
  // the first device: the variable is created, the secret refused
  const io = fakeIo({
    [`GET ${P.variables}`]: answer(200, { total_count: 0, variables: [] }),
    [`GET ${P.publicKey}`]: { status: 200, data: PUBLIC },
    [`POST ${P.create}`]: answer(201),
    [`PUT ${P.secret}`]: refused,
  });
  assert.deepEqual(await ensureChatKey(io, REPO), { state: 'no-right' });
  assert.ok(!io.calls.some(([m, p]) => m === 'POST' && p === P.dispatch), 'no dispatch');
});

test('a failed repair still gives the key, and never dispatches without the secret', async (t) => {
  quiet(t);
  const fails = [
    { [`GET ${P.publicKey}`]: answer(502) },
    { [`GET ${P.publicKey}`]: { status: 200, data: PUBLIC }, [`PUT ${P.secret}`]: answer(500) },
  ];
  for (const routes of fails) {
    const io = fakeIo({ [`GET ${P.variable}`]: VARIABLE(OLD), [`GET ${P.secret}`]: answer(404), ...routes });
    assert.deepEqual(await ensureChatKey(io, REPO), { state: 'ready', key: OLD });
    assert.ok(!io.calls.some(([m, p]) => m === 'POST' && p === P.dispatch), 'no dispatch');
  }
  // a dispatch that fails after the secret is written: still ready
  const io = fakeIo({
    [`GET ${P.variable}`]: VARIABLE(OLD), [`GET ${P.publicKey}`]: { status: 200, data: PUBLIC },
    [`PUT ${P.secret}`]: answer(204), [`POST ${P.dispatch}`]: answer(500),
  });
  assert.deepEqual(await ensureChatKey(io, REPO), { state: 'ready', key: OLD });
});

test('an invalid stored value is replaced', async () => {
  const io = fakeIo({
    [`GET ${P.variable}`]: VARIABLE('not a key'),
    [`GET ${P.publicKey}`]: { status: 200, data: PUBLIC },
    [`PATCH ${P.variable}`]: answer(204),
    [`PUT ${P.secret}`]: answer(204),
    [`POST ${P.dispatch}`]: answer(204),
  });
  assert.deepEqual(await ensureChatKey(io, REPO), { state: 'ready', key: NEW });
  assert.deepEqual(writes(io), [
    ['PATCH', P.variable, { name: 'FACTORY_CHAT_KEY', value: NEW }],
    ['PUT', P.secret, { encrypted_value: `sealed(${NEW})`, key_id: 'kid-1' }],
    ['POST', P.dispatch, { ref: 'main' }],
  ]);
});

test('an invalid stored value the token cannot replace gives its state', async (t) => {
  quiet(t);
  const io = fakeIo({ [`GET ${P.variable}`]: VARIABLE('nope'), [`GET ${P.publicKey}`]: { status: 200, data: PUBLIC }, [`PATCH ${P.variable}`]: answer(403, { message: 'no' }) });
  assert.deepEqual(await ensureChatKey(io, REPO), { state: 'no-right' });
  assert.deepEqual(writes(io).map(([m]) => m), ['PATCH']);
});

test('ensureChatKey stops after a token change', async () => {
  let n = 0;
  const io = fakeIo({ [`GET ${P.variable}`]: VARIABLE(OLD) }, { alive: () => (n += 1) < 1 });
  assert.deepEqual(await ensureChatKey(io, REPO), { state: 'stopped' });
  assert.equal(io.calls.length, 1);
  // stopped in the middle of a creation: nothing more is written
  let calls = 0;
  const half = fakeIo({
    [`GET ${P.variables}`]: answer(200), [`GET ${P.publicKey}`]: { status: 200, data: PUBLIC }, [`POST ${P.create}`]: answer(201),
  }, { alive: () => calls < 5 });
  const call = half.call;
  half.call = (...a) => { calls += 1; return call(...a); };
  assert.deepEqual(await ensureChatKey(half, REPO), { state: 'stopped' });
  assert.equal(half.calls.length, 5);
  assert.deepEqual(half.calls.at(-1).slice(0, 2), ['POST', P.create]);
  assert.ok(!half.calls.some(([m]) => m === 'PUT'));
});

// Issue #737 security review: the variable is never masked, so only an environment limited to chosen or protected
// branches keeps other workflows (another branch, a fork's PR) from reading it. Without that limit nothing is written.
const EVERY_WRITE_PATH = {
  'first draw': {
    [`GET ${P.variables}`]: answer(200), [`GET ${P.publicKey}`]: { status: 200, data: PUBLIC },
    [`POST ${P.create}`]: answer(201), [`PUT ${P.secret}`]: answer(201), [`POST ${P.dispatch}`]: answer(204),
  },
  'invalid value replaced': {
    [`GET ${P.variable}`]: VARIABLE('not a key'), [`GET ${P.publicKey}`]: { status: 200, data: PUBLIC },
    [`PATCH ${P.variable}`]: answer(204), [`PUT ${P.secret}`]: answer(204), [`POST ${P.dispatch}`]: answer(204),
  },
  'stale secret repaired': {
    [`GET ${P.variable}`]: VARIABLE(OLD), [`GET ${P.secret}`]: answer(404), [`GET ${P.publicKey}`]: { status: 200, data: PUBLIC },
    [`PUT ${P.secret}`]: answer(204), [`POST ${P.dispatch}`]: answer(204),
  },
};

test('an environment open to every branch gets no key drawn nor rewritten', async (t) => {
  const warn = quiet(t);
  for (const [name, routes] of Object.entries(EVERY_WRITE_PATH)) {
    for (const open of [OPEN, { status: 200, data: { name: 'github-pages' } }, POLICY(false, false)]) {
      const io = fakeIo({ ...routes, [`GET ${P.environment}`]: open });
      assert.deepEqual(await ensureChatKey(io, REPO), { state: 'down' }, name);
      assert.deepEqual(writes(io), [], name);
      assert.ok(io.calls.some(([m, p]) => m === 'GET' && p === P.environment), name);
    }
  }
  const said = warn.mock.calls.map((c) => c.arguments.join(' '));
  assert.ok(said.some((l) => l.includes('github-pages')), 'the console says why');
  for (const l of said) for (const k of [NEW, OLD]) assert.ok(!l.includes(k), 'no key in the console');
});

test('an environment limited to chosen or protected branches lets the key be written', async () => {
  for (const [name, routes] of Object.entries(EVERY_WRITE_PATH)) {
    for (const limited of [POLICY(false, true), POLICY(true, false)]) {
      const io = fakeIo({ ...routes, [`GET ${P.environment}`]: limited });
      assert.equal((await ensureChatKey(io, REPO)).state, 'ready', name);
      assert.ok(writes(io).length >= 2, name);
      const env = io.calls.findIndex(([m, p]) => m === 'GET' && p === P.environment);
      const first = io.calls.findIndex(([m]) => WRITES.has(m));
      assert.ok(env >= 0 && env < first, `${name}: the environment is read before the first write`);
    }
  }
});

test('the environment read follows the usual answers: 403 is no-right, a broken GitHub is down', async (t) => {
  quiet(t);
  for (const [name, routes] of Object.entries(EVERY_WRITE_PATH)) {
    for (const [got, state] of [
      [answer(403, { message: 'Resource not accessible by personal access token' }), 'no-right'],
      [answer(404), 'no-right'],
      [answer(502), 'down'],
      [answer(0), 'down'],
      [answer(403, { message: 'You have exceeded a secondary rate limit' }), 'down'],
    ]) {
      const io = fakeIo({ ...routes, [`GET ${P.environment}`]: got });
      assert.deepEqual(await ensureChatKey(io, REPO), { state }, `${name} ${got.status}`);
      assert.deepEqual(writes(io), [], name);
    }
  }
});

test('the environment read stops after a token change', async () => {
  const io = fakeIo(EVERY_WRITE_PATH['first draw'], { alive: () => !io.calls.some(([m, p]) => m === 'GET' && p === P.environment) });
  assert.deepEqual(await ensureChatKey(io, REPO), { state: 'stopped' });
  assert.deepEqual(writes(io), []);
});

const USER = (login) => ({ status: 200, data: { login } });

test('checkNewToken refuses a token GitHub refuses', async () => {
  const io = fakeIo({ 'GET /user': answer(401, { message: 'Bad credentials' }) });
  assert.equal(await checkNewToken(io, 'marie', REPO), KEY_TOKEN_REFUSED);
});

test('checkNewToken throws when GitHub is down', async (t) => {
  quiet(t);
  for (const routes of [
    { 'GET /user': answer(502) },
    { 'GET /user': USER('marie'), [`GET ${P.variables}`]: answer(0) },
    { 'GET /user': USER('marie'), [`GET ${P.variables}`]: answer(200), [`GET ${P.publicKey}`]: answer(403, { message: 'You have exceeded a secondary rate limit' }) },
  ]) {
    await assert.rejects(checkNewToken(fakeIo(routes), 'marie', REPO), (e) => e.message === KEY_GITHUB_DOWN);
  }
});

test("checkNewToken refuses another account's token", async () => {
  const io = fakeIo({ 'GET /user': USER('paul'), [`GET ${P.variables}`]: answer(200), [`GET ${P.publicKey}`]: answer(200, PUBLIC) });
  assert.equal(await checkNewToken(io, 'marie', REPO), KEY_OTHER_ACCOUNT);
  assert.equal(await checkNewToken(fakeIo({ 'GET /user': USER('Marie'), [`GET ${P.variables}`]: answer(200), [`GET ${P.publicKey}`]: answer(200, PUBLIC) }), 'marie', REPO), null);
});

test('checkNewToken refuses a token without the new rights', async (t) => {
  quiet(t);
  for (const routes of [
    { [`GET ${P.variables}`]: answer(403, { message: 'Resource not accessible' }) },
    { [`GET ${P.variables}`]: answer(200), [`GET ${P.publicKey}`]: answer(403, { message: 'Resource not accessible' }) },
  ]) {
    assert.equal(await checkNewToken(fakeIo({ 'GET /user': USER('marie'), ...routes }), 'marie', REPO), KEY_NO_RIGHT);
  }
});

test('checkNewToken accepts a good token, and never writes', async () => {
  const io = fakeIo({ 'GET /user': USER('marie'), [`GET ${P.variables}`]: answer(200), [`GET ${P.publicKey}`]: answer(200, PUBLIC) });
  assert.equal(await checkNewToken(io, 'marie', REPO), null);
  assert.deepEqual(writes(io), []);
});

test('the messages are the spec copy', () => {
  assert.equal(KEY_OTHER_ACCOUNT, "Ce jeton est celui d'un autre compte GitHub : pour changer de compte, utilisez « Se déconnecter ».");
  assert.equal(KEY_NO_RIGHT, "Ce jeton n'a pas le droit de lire l'adresse du serveur : recréez-le avec le bouton ci-dessus.");
  assert.equal(KEY_TOKEN_REFUSED, 'GitHub refuse ce jeton : copiez-le de nouveau depuis GitHub.');
  assert.equal(KEY_GITHUB_DOWN, 'GitHub ne répond pas, réessayez dans un instant.');
});

test('panelTokenUrl carries the new rights and a new name', () => {
  assert.equal(TOKEN_RIGHTS, 'environments=write&secrets=write');
  assert.equal(newTokenName(new Date(2026, 11, 10)), 'factory panneau 2026-12-10');
  assert.equal(newTokenName(new Date(2027, 0, 5, 23, 59)), 'factory panneau 2027-01-05');
  const url = new URL(panelTokenUrl(false, new Date(2026, 11, 10, 12)));
  assert.equal(url.origin + url.pathname, 'https://github.com/settings/personal-access-tokens/new');
  const q = url.searchParams;
  assert.equal(q.get('name'), 'factory panneau 2026-12-10');
  for (const right of ['contents', 'issues', 'pull_requests', 'actions', 'workflows', 'environments', 'secrets']) assert.equal(q.get(right), 'write', right);
  assert.equal(q.get('expires_in'), '365');
});

// Issue #736: a phone has its own token, valid 90 days under a dated phone name; the card's link keeps that flavour.
test('on a phone the card asks for a 90-day phone token with the new rights', () => {
  const today = new Date('2026-12-10T10:00:00Z');
  const q = new URL(panelTokenUrl(true, today)).searchParams;
  assert.equal(q.get('expires_in'), '90');
  assert.equal(q.get('name'), new URL(tokenCreateUrl(true, today)).searchParams.get('name'));
  for (const right of ['contents', 'issues', 'pull_requests', 'actions', 'workflows', 'environments', 'secrets']) assert.equal(q.get(right), 'write', right);
});
