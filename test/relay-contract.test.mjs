// Issue #794: every followed project gets, once, the request « Se conformer au contrat de la factory », opened by the
// heartbeat once the project's sync is this factory version, or by the panel's button (`{"contractCard":true}`). A card
// already there, open or closed, means none is opened, even when the button is pressed again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRelay, eventFromPayload } from '../scripts/relay.mjs';
import { L, AGENT_MARKER } from '../scripts/lib/labels.mjs';
import { CONTRACT_MARKER, CONTRACT_PAYLOAD, CONTRACT_STATE, CONTRACT_TITLE, DECIDED_MARKER } from '../scripts/lib/contract.mjs';
import { contractBody } from '../scripts/relay/contract.mjs';
import { syncFingerprint } from '../scripts/lib/fingerprint.mjs';
import { ROOT } from '../scripts/relay/shared.mjs';
import { FACTORY_REPO } from '../scripts/relay/launches.mjs';

const REPO = 'acme/secret-app';
const config = { runner: 'claude-cloud', maxParallel: 2, stages: { grilling: true, acceptance: true }, review: { maxLoops: 3 }, checks: {}, machine: 'github', reserveMachine: false };
const env = { FACTORY_ROUTINE_URL: 'https://api.anthropic.com/v1/claude_code/routines/trig_x/fire', FACTORY_ROUTINE_TOKEN: 'tok' };
const FINGERPRINT = syncFingerprint(ROOT);
const started = (w, n) => w.sent.some((s) => JSON.parse(JSON.parse(s.init.body).text.split('\n\n').slice(1).join('\n\n')).issue === n);
const card = (number, extra = {}) => ({ number, title: CONTRACT_TITLE, body: `${AGENT_MARKER}\n${contractBody()}`, labels: [L.feature, L.kept], user: { login: 'github-actions[bot]' }, author_association: 'NONE', ...extra });

function world({ repo = REPO, issues = [], state = null, synced = true, loseCreate = false, isPrivate = true, commands = null, deployServer } = {}) {
  const w = { issues: [...issues], states: { [CONTRACT_STATE]: state }, calls: [], logs: [], sent: [], comments: {}, fail: null, count: 0, synced };
  const counted = (name, fn) => async (...args) => {
    w.count += 1;
    w.calls.push([name, ...args]);
    if (w.fail === w.count) throw new Error(`${name} -> 502`);
    return fn(...args);
  };
  const find = (n) => w.issues.find((i) => i.number === n);
  const asGh = (i) => ({ ...i, state: i.open === false ? 'closed' : 'open', labels: i.labels.map((name) => ({ name })) });
  const raw = {
    getRepo: async () => ({ default_branch: 'main', private: isPrivate, full_name: repo }),
    getIssue: async (n) => (find(n) ? asGh(find(n)) : null),
    getPr: async () => null,
    listPulls: async () => [],
    listClosedPulls: async () => [],
    listIssues: async ({ labels, state: st = 'open', page = '1' } = {}) => {
      if (Number(page) > 1) return [];
      return w.issues.filter((i) => (st === 'all' || i.open !== false) && (!labels || i.labels.includes(labels))).map(asGh);
    },
    listOpenIssues: async () => w.issues.filter((i) => i.open !== false).map(asGh),
    listComments: async (n) => w.comments[n] || [],
    listEvents: async () => [],
    comment: async (n, body) => { (w.comments[n] ||= []).push({ body, user: { login: 'github-actions[bot]' } }); },
    react: async () => {},
    addLabels: async (n, ls) => { const i = find(n); if (i) i.labels.push(...ls); },
    removeLabel: async (n, l) => { const i = find(n); if (i) i.labels = i.labels.filter((x) => x !== l); },
    closeIssue: async () => {},
    dispatch: async () => {},
    deployments: async () => [],
    recentDeployments: async () => [],
    deploymentStatuses: async () => [],
    getState: async (name) => w.states[name] ?? null,
    setState: async (name, value) => { w.states[name] = value ?? null; },
    createIssue: async (title, body, labels) => {
      const number = 100 + w.issues.length;
      w.issues.push({ number, title, body, labels: [...labels], user: { login: 'github-actions[bot]' }, author_association: 'NONE' });
      if (loseCreate) { loseCreate = false; throw new Error('POST /issues -> 502'); }
      return { number };
    },
    getContent: async (path) => {
      if (path !== '.factory/synced.json') return { content: '' };
      return { content: Buffer.from(JSON.stringify({ fingerprint: w.synced ? FINGERPRINT : 'an-older-one' })).toString('base64') };
    },
  };
  const gh = Object.fromEntries(Object.entries(raw).map(([k, fn]) => [k, counted(k, fn)]));
  const fetchImpl = async (url, init) => { w.sent.push({ url, init }); return { ok: true, json: async () => ({ claude_code_session_url: 'https://claude.ai/code/s' }) }; };
  const relay = () => createRelay({ gh, repo, config: { ...config, ...(commands ? { commands } : {}), ...(deployServer ? { deployServer } : {}) }, env, fetchImpl, now: () => Date.parse('2026-12-11T10:00:00Z'), log: (m) => w.logs.push(String(m)), sleep: async () => {} });
  w.tick = () => relay().handle({ kind: 'tick', event: 'schedule', labels: [], fromOwner: false });
  w.ask = () => relay().handle(eventFromPayload('workflow_dispatch', { inputs: { payload: CONTRACT_PAYLOAD }, repository: { owner: { login: 'acme' } } }));
  w.created = () => w.calls.filter((c) => c[0] === 'createIssue' && c[1] === CONTRACT_TITLE);
  return w;
}

test('un projet suivi reçoit la demande de mise au contrat, une seule fois, et elle démarre', async () => {
  const w = world();
  await w.tick();
  await w.tick();
  const created = w.created();
  assert.equal(created.length, 1);
  const [, , body, labels] = created[0];
  assert.deepEqual(labels, [L.feature, L.kept]);
  for (const marker of [AGENT_MARKER, CONTRACT_MARKER, DECIDED_MARKER]) assert.ok(body.includes(marker), marker);
  assert.ok(!body.includes('secret-app') && !body.includes('acme'), 'no project name');
  assert.ok(started(w, 100), 'card started');
  assert.deepEqual(w.states[CONTRACT_STATE], { card: 100, started: true });
});

test('un projet public la reçoit aussi', async () => {
  const w = world({ isPrivate: false });
  await w.tick();
  assert.equal(w.created().length, 1);
});

test("jamais deux fois : une demande fermée suffit, même si l'état est perdu", async () => {
  const w = world({ issues: [card(7, { open: false })] });
  await w.tick();
  await w.ask();
  assert.equal(w.created().length, 0);
  assert.equal(w.states[CONTRACT_STATE]?.card, 7);
  assert.ok(!started(w, 7), 'a closed card is not started');
});

// Issue #859: a project brought to the first contract (its card closed, its state remembered under the old name) gets
// exactly one card for the revised contract.
test('un projet déjà mis au contrat précédent reçoit une seule nouvelle demande', async () => {
  const old = card(7, { open: false, body: `${AGENT_MARKER}\n<!-- factory-contract -->\nancien contrat` });
  const w = world({ issues: [old], commands: { deploy: './deploy.sh' } });
  w.states.contract = { card: 7, started: true };
  await w.tick();
  await w.tick();
  await w.ask();
  assert.equal(w.created().length, 1);
});

// Issue #906: the third revision only adds the dry run of a deployment. A project already brought to an earlier
// revision that does not deploy itself has nothing to do: its earlier card stands for this one, no card is opened.
test('un projet déjà au contrat qui ne se déploie pas lui-même ne reçoit pas de nouvelle demande', async () => {
  const old = card(7, { open: false, body: `${AGENT_MARKER}\n<!-- factory-contract-2 -->\ncontrat précédent` });
  const w = world({ issues: [old] });
  await w.tick();
  await w.tick();
  await w.ask();
  assert.equal(w.created().length, 0);
  assert.equal(w.states[CONTRACT_STATE]?.card, 7);
});

test('un projet déjà au contrat qui se déploie lui-même reçoit une seule nouvelle demande, qui demande l\'essai du déploiement', async () => {
  const old = card(7, { open: false, body: `${AGENT_MARKER}\n<!-- factory-contract-2 -->\ncontrat précédent` });
  const w = world({ issues: [old], commands: { deploy: './deploy.sh' } });
  await w.tick();
  await w.tick();
  assert.equal(w.created().length, 1);
  assert.match(w.created()[0][2], /deployCheck/);
});

// Issue #929: revision 4 asks that the full suite plays everything the deploy check requires. Like revision 3, it
// only concerns a project that deploys itself.
test('un projet au contrat 3 qui ne se déploie pas lui-même ne reçoit pas la révision 4', async () => {
  const old = card(7, { open: false, body: `${AGENT_MARKER}\n<!-- factory-contract-3 -->\ncontrat précédent` });
  const w = world({ issues: [old] });
  await w.tick();
  await w.tick();
  assert.equal(w.created().length, 0);
  assert.equal(w.states[CONTRACT_STATE]?.card, 7);
});

test('un projet au contrat 3 qui se déploie lui-même reçoit une seule demande, qui demande une suite complète sans rien sauter', async () => {
  const old = card(7, { open: false, body: `${AGENT_MARKER}\n<!-- factory-contract-3 -->\ncontrat précédent` });
  const w = world({ issues: [old], commands: { deploy: './deploy.sh' } });
  await w.tick();
  await w.tick();
  assert.equal(w.created().length, 1);
  assert.match(w.created()[0][2], /## Hors suite complète/);
});

// Issue #976: revision 6 corrects what a project says of its production server; without one, nothing to correct.
test('un projet au contrat 5 ne reçoit la révision 6 que s\'il décrit un serveur de production', async () => {
  for (const deployServer of [undefined, { address: 'deploy@prod.example' }]) {
    const old = card(7, { open: false, body: `${AGENT_MARKER}\n<!-- factory-contract-5 -->\ncontrat précédent` });
    const w = world({ issues: [old], commands: { deploy: './deploy.sh' }, deployServer });
    await w.tick();
    await w.tick();
    assert.equal(w.created().length, deployServer ? 1 : 0);
    if (!deployServer) assert.equal(w.states[CONTRACT_STATE]?.card, 7);
  }
});

test('une demande de la révision 2 encore en cours fait attendre la nouvelle', async () => {
  const old = card(7, { body: `${AGENT_MARKER}\n<!-- factory-contract-2 -->\ncontrat précédent` });
  const w = world({ issues: [old], commands: { deploy: './deploy.sh' } });
  await w.tick();
  assert.equal(w.created().length, 0);
});

test('une demande du contrat précédent encore en cours fait attendre la nouvelle', async () => {
  const old = card(7, { body: `${AGENT_MARKER}\n<!-- factory-contract -->\nancien contrat` });
  const w = world({ issues: [old], commands: { deploy: './deploy.sh' } });
  await w.tick();
  await w.ask();
  assert.equal(w.created().length, 0);
  w.issues[0].open = false;
  await w.tick();
  assert.equal(w.created().length, 1);
});

test('jamais deux fois : le bouton pressé de nouveau n\'ouvre rien', async () => {
  const w = world();
  await w.ask();
  assert.equal(w.created().length, 1);
  await w.ask();
  w.issues[0].open = false;
  w.states[CONTRACT_STATE] = null;
  await w.ask();
  await w.tick();
  assert.equal(w.created().length, 1);
});

test("la demande d'un inconnu portant le repère ne compte pas", async () => {
  const w = world({ issues: [card(9, { user: { login: 'stranger' }, author_association: 'NONE' })] });
  await w.tick();
  assert.equal(w.created().length, 1);
});

test('le message d\'un inconnu sur une demande jamais démarrée ne la fait pas passer pour démarrée', async () => {
  for (const author of [{ user: { login: 'mallory' }, author_association: 'NONE' }, { user: { login: 'reader' }, author_association: 'READ_ONLY' }]) {
    const w = world({ state: { card: 100 }, issues: [card(100)] });
    w.comments[100] = [{ body: 'hello', ...author }];
    await w.tick();
    assert.ok(started(w, 100), `${author.user.login}: the card is started`);
    assert.deepEqual(w.states[CONTRACT_STATE], { card: 100, started: true });
  }
  // A message of the factory (or the owner) means it moved: only remembered as started.
  const moved = world({ state: { card: 100 }, issues: [card(100)] });
  moved.comments[100] = [{ body: 'Session', user: { login: 'acme' }, author_association: 'OWNER' }];
  await moved.tick();
  assert.ok(!started(moved, 100));
  assert.deepEqual(moved.states[CONTRACT_STATE], { card: 100, started: true });
});

test('elle attend que le projet ait reçu cette version de la factory', async () => {
  const w = world({ synced: false });
  await w.tick();
  await w.ask();
  assert.equal(w.created().length, 0);
  w.synced = true;
  await w.tick();
  assert.equal(w.created().length, 1);
});

test('rien dans le dépôt de la factory elle-même', async () => {
  const w = world({ repo: FACTORY_REPO });
  await w.tick();
  await w.ask();
  assert.equal(w.created().length, 0);
});

test('rien pendant le cadrage du projet', async () => {
  const w = world({ issues: [{ number: 3, title: 'Cadrage', body: 'x', labels: [L.project], user: { login: 'acme' }, author_association: 'OWNER' }] });
  await w.tick();
  assert.equal(w.created().length, 0);
});

test("une réponse perdue à l'ouverture n'en ouvre jamais une deuxième, et la demande démarre au passage suivant", async () => {
  const w = world({ loseCreate: true });
  await w.tick().catch(() => {});
  assert.equal(w.created().length, 1);
  assert.equal(w.states[CONTRACT_STATE]?.card, 100);
  await w.tick();
  await w.tick();
  assert.equal(w.created().length, 1);
  assert.ok(started(w, 100));
  assert.equal(w.states[CONTRACT_STATE]?.started, true);
});

test('si GitHub échoue une fois, la factory réessaie sans jamais en ouvrir deux', async () => {
  const clean = world();
  await clean.tick();
  for (let k = 1; k <= clean.count; k++) {
    const w = world();
    w.fail = k;
    await w.tick().catch(() => {});
    await w.tick().catch(() => {});
    await w.tick();
    assert.equal(w.issues.filter((i) => i.title === CONTRACT_TITLE).length, 1, `call #${k}`);
    assert.equal(w.states[CONTRACT_STATE]?.started, true, `call #${k}`);
  }
});

test('le bouton du panneau devient un événement à lui', () => {
  const ev = eventFromPayload('workflow_dispatch', { inputs: { payload: CONTRACT_PAYLOAD }, repository: { owner: { login: 'acme' } } });
  assert.equal(ev.kind, 'contract-card');
});
