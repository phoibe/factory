import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepsFor, progress, laneFor, actionFor, moves, agoText, statusText, pollDelay, timeLine, stepName, PHASE_WORDS, isIdle, cardChanges, yoursList, yesToAllRound, relaunchWaits, planLimitWaits, agentQuiet, lastSign, QUIET_MINUTES } from '../panel/live.mjs';
const offersYesToAll = (comments) => yesToAllRound(comments) != null;
import { writeRelaunch } from '../panel/relaunch.mjs';
import { all } from './panel-source.mjs';

test('a feature goes through six steps, a bug skips the questions and the spec', () => {
  assert.deepEqual(stepsFor(['factory:feature']).map((s) => s.id), ['grilling', 'spec', 'building', 'visual', 'checks', 'acceptance']);
  assert.deepEqual(stepsFor(['factory:bug']).map((s) => s.id), ['building', 'visual', 'checks', 'acceptance']);
});

test('progress places the card on its step', () => {
  assert.deepEqual(progress({ column: 'visual', labels: ['factory:feature', 'factory:visual-review'] }), { index: 3, total: 6, name: 'Captures' });
  assert.deepEqual(progress({ column: 'checks', labels: ['factory:bug', 'factory:checks'] }), { index: 2, total: 4, name: 'Contrôles' });
});

test('a queued feature sits before the build, a blocked one keeps its underlying step', () => {
  assert.equal(progress({ column: 'queued', labels: ['factory:feature', 'factory:queued'] }).index, 2);
  assert.deepEqual(progress({ column: 'blocked', labels: ['factory:feature', 'factory:building', 'factory:blocked'] }), { index: 2, total: 6, name: 'Construction' });
  assert.equal(progress({ column: 'blocked', labels: ['factory:blocked'] }), null);
});

test('laneFor sorts cards into what waits for the owner, what agents do, and the queue', () => {
  assert.equal(laneFor({ column: 'spec', labels: ['factory:spec-review'] }), 'yours');
  assert.equal(laneFor({ column: 'spec', labels: ['factory:spec-review', 'factory:running'] }), 'working');
  assert.equal(laneFor({ column: 'building', labels: ['factory:building'] }), 'working');
  assert.equal(laneFor({ column: 'queued', labels: ['factory:queued'] }), 'queued');
});

test('actionFor names what the owner has to do', () => {
  assert.equal(actionFor('grilling'), 'Répondez aux questions');
  assert.equal(actionFor('acceptance'), 'Testez l\'aperçu');
  assert.equal(actionFor('building'), null);
});

test('moves lists the cards that changed step since the previous refresh', () => {
  const prev = new Map([[1, 'building'], [2, 'checks']]);
  const cards = [{ number: 1, title: 'A', column: 'visual' }, { number: 2, title: 'B', column: 'checks' }, { number: 3, title: 'C', column: 'queued' }];
  assert.deepEqual(moves(prev, cards), [{ number: 1, title: 'A', from: 'building', to: 'visual' }]);
  assert.deepEqual(moves(null, cards), []);
});

test('agoText is short and in French', () => {
  assert.equal(agoText(3_000), "à l'instant");
  assert.equal(agoText(25_000), 'il y a 25 s');
  assert.equal(agoText(185_000), 'il y a 3 min');
});

test('pollDelay is 8 s when active, 30 s when idle, and backs off after failures, up to 5 min', () => {
  assert.equal(pollDelay(0), 8_000);
  assert.equal(pollDelay(0, true), 30_000);
  assert.equal(pollDelay(1), 16_000);
  assert.equal(pollDelay(1, true), 60_000);
  assert.equal(pollDelay(10), 300_000);
});

test('timeLine gives one short line per lane', () => {
  const clock = () => '00:17';
  assert.equal(timeLine({ status: 'working', nextLow: 20, nextHigh: 40, next: 28, total: 40, endAt: 1 }, clock), 'Entre 20 et 40 min avant la suite');
  const over = timeLine({ status: 'working', overrun: true, next: 70, nextLow: 70, nextHigh: 70 }, clock);
  assert.match(over, /^Plus long que prévu · encore environ \d/);
  assert.equal(over, 'Plus long que prévu · encore environ 1 h 10'); // fixed by spec #770
  assert.doesNotMatch(over, /nouvelle estimation/);
  assert.equal(timeLine({ status: 'working', nextLow: 5, nextHigh: 5, next: 5 }, clock), 'Environ 5 min avant la suite');
  assert.equal(timeLine({ status: 'yours', total: 61 }, clock), 'Ensuite ~1 h 01 de travail des agents');
  assert.equal(timeLine({ status: 'queued' }, clock), "Démarre dès qu'une place se libère");
});

test('isIdle is true after 2 minutes without activity', () => {
  assert.equal(isIdle(1_000, 1_000 + 119_999), false);
  assert.equal(isIdle(1_000, 1_000 + 120_000), true);
});

test('cardChanges tells added, removed and changed cards, and nothing when identical', () => {
  const prev = new Map([[1, 'a'], [2, 'b'], [3, 'c']]);
  assert.deepEqual(cardChanges(prev, new Map([[1, 'a'], [3, 'x'], [4, 'd']])), { added: [4], removed: [2], changed: [3] });
  assert.deepEqual(cardChanges(prev, new Map(prev)), { added: [], removed: [], changed: [] });
  assert.deepEqual(cardChanges(null, prev).added, [1, 2, 3]);
});

test('yoursList puts the oldest wait first: the spec step is a plain « go », the captures and the recette a plain « ok »', () => {
  const item = (number, column, updated_at, labels = []) => ({ number, column, updated_at, labels });
  const list = yoursList([
    item(3, 'acceptance', '2026-11-04T12:00:00Z'),
    item(1, 'spec', '2026-11-04T09:00:00Z'),
    item(2, 'visual', '2026-11-04T10:00:00Z', ['factory:running']),
    item(4, 'building', '2026-11-04T08:00:00Z'),
    item(5, 'grilling', '2026-11-04T11:00:00Z'),
  ]);
  assert.deepEqual(list.map((c) => [c.number, c.reply]), [[1, 'go'], [5, 'open'], [3, 'ok']]);
  assert.equal(yoursList([item(6, 'visual', '2026-11-04T10:00:00Z')])[0].reply, 'ok');
  assert.equal(yoursList([item(7, 'blocked', '2026-11-04T10:00:00Z', ['factory:blocked'])])[0].reply, 'open');
});

test('the live status line is never empty, so the cards do not jump when its text arrives', () => {
  assert.equal(statusText(0, 2000), "En direct · à jour à l'instant");
  assert.match(statusText(2, 0), /Connexion à GitHub perdue/);
});

test('a project never read yet does not say « à jour » (issue #397)', () => {
  assert.equal(statusText(0, null), 'En direct · mise à jour…');
  assert.match(statusText(1, null), /Connexion à GitHub perdue/);
});

test('the « À vous » card is drawn with its status text already filled (no growth after the cards are measured)', async () => {
  const src = all;
  const line = src.split('\n').find((l) => l.includes("class: 'live-text'"));
  assert.match(line, /liveText\(\)/);
  assert.match(src, /const liveText = \(\) => statusText\(/);
});

test('a card only slides when it really moved: a few pixels of text reflow stay still', async () => {
  const { shouldSlide, SLIDE_MIN_PX } = await import('../panel/live.mjs');
  const r = (top, left = 0) => ({ top, left });
  assert.equal(shouldSlide(r(100), r(101)), false);
  assert.equal(shouldSlide(r(100), r(100 + SLIDE_MIN_PX - 1)), false);
  assert.equal(shouldSlide(r(100, 5), r(103, 5)), false);
  assert.equal(shouldSlide(r(100), r(100 + SLIDE_MIN_PX)), true);
  assert.equal(shouldSlide(r(100, 0), r(100, 300)), true);
});

test('flip uses shouldSlide, so no card is animated for a tiny shift', async () => {
  const src = all;
  const body = src.slice(src.indexOf('function flip('), src.indexOf('const rectsOf'));
  assert.match(body, /shouldSlide\(a, b\)/);
});

test('withoutTimes ignores the text of time elements but not other changes', async () => {
  const { withoutTimes } = await import('../panel/live.mjs');
  const a = '<article><span class="since" data-time="">depuis 2 min</span><h3>T</h3><p class="eta" data-time="">~5 min restantes</p></article>';
  const b = '<article><span class="since" data-time="">depuis 10 min</span><h3>T</h3><p class="eta" data-time="">~4 min restantes</p></article>';
  assert.equal(withoutTimes(a), withoutTimes(b));
  assert.notEqual(withoutTimes(a), withoutTimes(b.replace('<h3>T', '<h3>U')));
  assert.notEqual(withoutTimes(a), withoutTimes(a.replace('data-time=""', '')));
});

test('syncTimes copies time texts in place and leaves other nodes alone', async () => {
  const { syncTimes } = await import('../panel/live.mjs');
  const mk = (...t) => ({ querySelectorAll: () => t });
  const a = { textContent: 'depuis 2 min' }, b = { textContent: '~5 min' };
  syncTimes(mk(a, b), mk({ textContent: 'depuis 3 min' }, { textContent: '~5 min' }));
  assert.equal(a.textContent, 'depuis 3 min');
  assert.equal(b.textContent, '~5 min');
});

test('a hidden browser tab counts as idle, so it polls every 30 s instead of stopping', () => {
  assert.equal(isIdle(1_000, 1_000 + 5_000, true), true);
  assert.equal(isIdle(1_000, 1_000 + 5_000, false), false);
  assert.equal(isIdle(1_000, 1_000 + 5_000), false);
});

// #211: the board reads a card's comments only when the card may have changed.
import { cardSig, commentsStale } from '../panel/live.mjs';

test('a card that did not change is not read again', () => {
  const c = { number: 1, updated_at: '2026-11-06T10:00:00Z', comments: 4, labels: ['factory:spec-review'] };
  assert.equal(commentsStale(c, cardSig(c), { preview: null }), false);
});

test('a card with a new message is read again', () => {
  const c = { number: 1, updated_at: '2026-11-06T10:00:00Z', comments: 4, labels: [] };
  assert.equal(commentsStale({ ...c, comments: 5, updated_at: '2026-11-06T10:05:00Z' }, cardSig(c), { preview: null }), true);
  assert.equal(commentsStale(c, undefined, { preview: null }), true); // never read
});

test('a card an agent works on is always read: its session note is edited, not added', () => {
  const c = { number: 1, updated_at: '2026-11-06T10:00:00Z', comments: 4, labels: ['factory:running'] };
  assert.equal(commentsStale(c, cardSig(c), { preview: null }), true);
});

test('a PR card still waiting for its preview link is always read: the bot edits its comment', () => {
  const c = { number: 2, pull_request: {}, updated_at: '2026-11-06T10:00:00Z', comments: 2, labels: [] };
  assert.equal(commentsStale(c, cardSig(c), { preview: null }), true);
  assert.equal(commentsStale(c, cardSig(c), { preview: 'https://preview.example' }), false);
});

test('a stack sheet card has no questions and no spec, like a bug', async () => {
  const { stepsFor } = await import('../panel/live.mjs');
  assert.deepEqual(stepsFor(['factory:stack']), stepsFor(['factory:bug']));
});

// Issue #708: the repeated-error hunt card asks nothing and writes no spec, like a review générale.
test('a repeated-error hunt card has no questions and no spec, like a bug', async () => {
  const { stepsFor } = await import('../panel/live.mjs');
  assert.deepEqual(stepsFor(['factory:hunt']), stepsFor(['factory:bug']));
});

// Issue #298: a card blocked only while it waits for another request's merge asks nothing of the owner.
import { waitsParts, handedBackAt, waitsEta, stillWaited } from '../panel/live.mjs';
const waitsText = (waits, titles = new Map()) => waitsParts(waits, titles).map((p) => (typeof p === 'string' ? p : p.text)).join('');
test('a blocked card that waits for a merge sits in the queue lane, not in « À vous »', () => {
  const c = { labels: ['factory:feature', 'factory:building', 'factory:blocked'], column: 'blocked', waits: [12] };
  assert.equal(laneFor(c), 'queued');
  assert.equal(laneFor({ ...c, waits: [] }), 'yours');
  assert.equal(laneFor({ ...c, labels: [...c.labels, 'factory:running'] }), 'working');
  assert.deepEqual(yoursList([{ ...c, updated_at: '2026-11-08T10:00:00Z' }]), []);
});
// Issue #722: the board's words for a wait, each number a link to the awaited request.
const titled = new Map([[622, 'Ajouter un compte'], [630, 'Exporter']]);
test('waitsText says « En attente de la n° … », with the title of a single one when known', () => {
  assert.equal(waitsText([622]), 'En attente de la n° 622');
  assert.equal(waitsText([622], titled), 'En attente de la n° 622 · Ajouter un compte');
  assert.equal(waitsText([622, 630], titled), 'En attente des n° 622 et 630');
  assert.equal(waitsText([622, 630, 641], titled), 'En attente des n° 622, 630 et 641');
});
test('waitsParts gives each awaited number as a link, its texts joined give the label', () => {
  for (const waits of [[622], [622, 630], [622, 630, 641]]) {
    const parts = waitsParts(waits, titled);
    assert.deepEqual(parts.filter((p) => typeof p !== 'string').map((p) => p.number), waits);
    assert.equal(parts.map((p) => (typeof p === 'string' ? p : p.text)).join(''), waitsText(waits, titled));
  }
  assert.deepEqual(waitsParts([622], titled).find((p) => typeof p !== 'string'), { number: 622, text: 'n° 622' });
  assert.deepEqual(waitsParts([622, 630]).filter((p) => typeof p !== 'string').map((p) => p.text), ['622', '630']);
});
test("handedBackAt gives the time of the agent's last real message", () => {
  const c = (min, body, extra = {}) => ({ created_at: new Date(Date.UTC(2026, 11, 9, 10, min)).toISOString(), body, ...extra });
  const t = (min) => Date.UTC(2026, 11, 9, 10, min);
  const question = c(10, '<!-- factory-agent -->\nQuelle couleur ?');
  assert.equal(handedBackAt([question]), t(10));
  assert.equal(handedBackAt([question, c(20, 'ok pour moi')]), t(10)); // the owner's answer
  assert.equal(handedBackAt([question, c(21, '<!-- factory-agent -->\nFaux', { untrusted: true })]), t(10));
  assert.equal(handedBackAt([question, c(22, '<!-- factory-agent -->\n<!-- factory-session -->\nsession')]), t(10));
  assert.equal(handedBackAt([question, c(23, '<!-- factory-agent -->\n<!-- factory-notified -->\nalerte')]), t(10));
  assert.equal(handedBackAt([question, c(24, '<!-- factory-agent -->\n<!-- factory-estimate size=small min=5 max=10 -->\nPetite demande.')]), t(10));
  assert.equal(handedBackAt([question, c(25, '<!-- factory-agent -->\n<!-- factory-spec -->\n<!-- factory-estimate size=small min=5 max=10 -->\nSpec')]), t(25));
  assert.equal(handedBackAt([]), null);
  assert.equal(handedBackAt(undefined), null);
});
test('waitsEta says when the card starts again, and that it is about to once everything is merged', () => {
  assert.equal(waitsEta({ waits: [12] }), 'Repart seule dès sa fusion');
  assert.equal(waitsEta({ waits: [12, 15] }), 'Repart seule dès leur fusion');
  assert.equal(waitsEta({ waits: [12], waitsMerged: true }), 'Reprise imminente');
});
test('stillWaited drops the requests already merged', () => {
  assert.deepEqual(stillWaited([12, 15], [{ number: 30, issue: 12, reason: null }]), [15]);
  assert.deepEqual(stillWaited([12], [{ number: 12, issue: 12, reason: 'Déjà réglée' }]), [12]);
  assert.deepEqual(stillWaited([30], [{ number: 30, issue: 12, reason: null }]), []);
});

test('a card whose launch waits for its relaunch sits with the work in progress, not with what waits for you (#383)', () => {
  assert.equal(laneFor({ column: 'spec', labels: ['factory:feature', 'factory:spec-review', 'factory:relaunch'] }), 'working');
  const givenUp = '\n\n<!-- factory-relaunch {"stage":"build","blocked":true,"next":null} -->';
  assert.equal(laneFor({ column: 'blocked', body: givenUp, labels: ['factory:feature', 'factory:blocked', 'factory:relaunch'] }), 'yours', 'blocked after 3 hours: the owner answers');
  assert.equal(yoursList([{ column: 'grilling', labels: ['factory:grilling', 'factory:relaunch'], updated_at: '2026-11-13' }]).length, 0);
});

test('a card set aside by the plan limit: only the first one waits for you, the others wait in the queue (#633)', () => {
  const blockedLabels = ['factory:feature', 'factory:building', 'factory:blocked', 'factory:relaunch'];
  const first = { column: 'blocked', labels: blockedLabels, body: writeRelaunch('Ma demande', { stage: 'build', issue: 1, planLimit: { until: null, first: true, place: null } }) };
  const other = { column: 'blocked', labels: blockedLabels, body: writeRelaunch('Ma demande', { stage: 'build', issue: 2, planLimit: { until: null, first: false, place: { repo: 'o/r', number: 1 } } }) };
  const heldFix = { column: 'checks', pull_request: {}, labels: ['factory:checks', 'factory:relaunch'], body: writeRelaunch('Closes #3', { of: 3, held: true, planLimit: { until: null, first: false } }) };
  assert.equal(laneFor(first), 'yours', 'the first card rings and waits for your answer');
  assert.equal(laneFor(other), 'queued', 'nothing asked of you: it starts again with the others');
  assert.equal(laneFor(heldFix), 'working', 'a held fix stays with the work in progress');
  for (const c of [first, other, heldFix]) {
    assert.equal(relaunchWaits(c), false, 'no « Relance prévue à … »');
    assert.ok(planLimitWaits(c)?.planLimit);
  }
  assert.equal(planLimitWaits({ column: 'blocked', labels: ['factory:blocked'], body: first.body }), null, 'without factory:relaunch');
  assert.equal(planLimitWaits({ column: 'blocked', labels: blockedLabels, body: writeRelaunch('x', { stage: 'build', next: 1 }) }), null, 'a plain #383 relaunch');
  assert.equal(yoursList([{ ...other, updated_at: '2026-11-28' }]).length, 0);
});

test('an « Amélioration UI » card has no questions and no spec, like a general review (issue #462)', async () => {
  const { stepsFor } = await import('../panel/live.mjs');
  assert.deepEqual(stepsFor(['factory:ui-polish']), stepsFor(['factory:audit']));
});

test('issue #620: a questions card whose agent round proposes « oui à tout » is answered by a plain « oui à tout »', () => {
  const item = (number, column, extra = {}) => ({ number, column, updated_at: '2026-11-04T10:00:00Z', labels: [], ...extra });
  // `offersAll` is the id of the round's message, as yesToAllRound gives it.
  assert.equal(yoursList([item(1, 'grilling', { offersAll: '3546210987' })])[0].reply, 'all');
  assert.equal(yoursList([item(2, 'grilling')])[0].reply, 'open');
  assert.equal(yoursList([item(3, 'spec', { offersAll: '3546210987' })])[0].reply, 'go');
  assert.equal(yoursList([item(4, 'blocked', { offersAll: '3546210987', labels: ['factory:blocked'] })])[0].reply, 'open');
});

test('issue #620: only the last agent message counts to propose « oui à tout »', () => {
  const AGENT = '<!-- factory-agent -->';
  const round = { body: `${AGENT}\n1. Une liste ? ➡️ oui\n\nRépondez par numéro (ex. « 1 oui, 2 non : … »), ou « oui à tout ».`, user: { login: 'o' } };
  const plain = { body: `${AGENT}\nLa spec est prête.`, user: { login: 'o' } };
  assert.equal(offersYesToAll([round]), true);
  assert.equal(offersYesToAll([round, plain]), false, 'a later agent message without it');
  assert.equal(offersYesToAll([plain]), false);
  assert.equal(offersYesToAll([]), false);
  assert.equal(offersYesToAll(undefined), false);
  // The phone alert the factory adds after a round is not a new round.
  const notified = { body: `<!-- factory-notified -->\n${AGENT}\n🔔 Une alerte a été envoyée sur votre téléphone.`, user: { login: 'github-actions[bot]' } };
  assert.equal(offersYesToAll([round, notified]), true);
  // Someone else's message never makes it appear: without the agent's marker, or written by a stranger.
  assert.equal(offersYesToAll([plain, { body: 'Répondez par numéro, ou « oui à tout ».', user: { login: 'x' } }]), false);
  assert.equal(offersYesToAll([plain, { ...round, user: { login: 'x' }, untrusted: true }]), false);
  // A stranger's message after the round does not hide it either: it is not the agent's.
  assert.equal(offersYesToAll([round, { body: 'hello', user: { login: 'x' }, untrusted: true }]), true);
});

test('issue #620: each round of questions is told apart, so that a new round gets a fresh « Oui pour tout »', () => {
  const round = (id) => ({ id, body: '<!-- factory-agent -->\n1. Oui ?\n\nRépondez par numéro, ou « oui à tout ».', user: { login: 'o' } });
  assert.equal(yesToAllRound([round(7)]), '7');
  assert.equal(yesToAllRound([round(7), { id: 8, body: 'oui à tout', user: { login: 'o' } }, round(9)]), '9');
  assert.equal(yesToAllRound([{ id: 3, body: 'rien', user: { login: 'o' } }]), null);
});

test('issue #620: the factory\'s session note and a lone estimate are not a new message of the agent', () => {
  const AGENT = '<!-- factory-agent -->';
  const round = { id: 7, body: `${AGENT}\n1. Une liste ? ➡️ oui\n\nRépondez par numéro (ex. « 1 oui, 2 non : … »), ou « oui à tout ».`, user: { login: 'o' } };
  // The relay creates or edits this note at each launch of the agent (scripts/relay/launches.mjs).
  const session = { id: 8, body: `<!-- factory-session -->\n${AGENT}\nDernier lancement de l'agent : **Questions**, à 10:02. [Voir ce qu'il fait](https://claude.ai/code/x)`, user: { login: 'github-actions[bot]' } };
  assert.equal(yesToAllRound([round, session]), '7');
  // The size of the request, posted alone (agent/stages/grilling.md: « dans le message de ce run ou seule »).
  const estimate = { id: 9, body: `${AGENT}\n<!-- factory-estimate size=medium min=40 max=90 -->\nTaille estimée : moyenne (construction 40 à 90 min).`, user: { login: 'o' } };
  assert.equal(yesToAllRound([round, estimate]), '7');
  assert.equal(yesToAllRound([round, session, estimate]), '7');
  // A round that carries the estimate in the same message is still a round.
  const both = { id: 10, body: `${round.body}\n<!-- factory-estimate size=small min=10 max=20 -->`, user: { login: 'o' } };
  assert.equal(yesToAllRound([round, both]), '10');
  // The spec carries an estimate too: it is a new message of the agent, the round is over.
  const spec = { id: 11, body: `${AGENT}\n<!-- factory-spec -->\n<!-- factory-estimate size=medium min=40 max=90 -->\n## Spec\nL'écran liste les comptes.`, user: { login: 'o' } };
  assert.equal(yesToAllRound([round, spec]), null);
  // An agent message with an estimate and a new question is a new message too.
  const asks = { id: 12, body: `${AGENT}\n<!-- factory-estimate size=small min=10 max=20 -->\nUne dernière question : quelle couleur ?`, user: { login: 'o' } };
  assert.equal(yesToAllRound([round, asks]), null);
});

// Issue #674: an agent that handed its card to the owner and stopped without taking off its lock. Past QUIET_MINUTES
// without a sign of life, the board shows the owner's turn instead of « Un agent travaille ».
import { ALIVE_MINUTES } from '../scripts/relay/shared.mjs';
const at = (hhmm) => Date.parse(`2026-12-02T${hhmm}:00Z`);
const recette = { number: 570, column: 'acceptance', labels: ['factory:acceptance', 'factory:running'] };

test('agentQuiet: a card waiting for the owner whose agent went quiet for 30 min (issue #674)', () => {
  assert.equal(agentQuiet(recette, at('10:08'), at('10:40')), true);
  assert.equal(agentQuiet(recette, at('10:08'), at('10:30')), false);
  for (const [column, label] of [['grilling', 'factory:grilling'], ['spec', 'factory:spec-review'], ['visual', 'factory:visual-review']]) {
    assert.equal(agentQuiet({ column, labels: [label, 'factory:running'] }, at('10:08'), at('10:40')), true, column);
  }
  assert.equal(agentQuiet({ column: 'building', labels: ['factory:building', 'factory:running'] }, at('10:08'), at('10:40')), false, 'a build');
  assert.equal(agentQuiet({ column: 'checks', labels: ['factory:fixing', 'factory:running'] }, at('10:08'), at('10:40')), false, 'a fix');
  assert.equal(agentQuiet(recette, null, at('10:40')), false, 'no sign known: as before');
  assert.equal(agentQuiet({ ...recette, labels: ['factory:acceptance'] }, at('10:08'), at('10:40')), false, 'no lock');
  assert.equal(QUIET_MINUTES, ALIVE_MINUTES, 'the board and the relay wait as long for a sign of life');
});

test('lastSign: the later of the sign of life and the lock, only when the card has a sign of life (issue #674)', () => {
  const events = [
    { issue: { number: 570 }, event: 'labeled', label: { name: 'factory:running' }, created_at: '2026-12-02T09:40:00Z' },
    { issue: { number: 571 }, event: 'labeled', label: { name: 'factory:running' }, created_at: '2026-12-02T10:39:00Z' },
  ];
  assert.equal(lastSign(at('10:08'), events, 570), at('10:08'));
  assert.equal(lastSign(at('09:00'), events, 571), at('10:39'), 'a new run started after an old note');
  assert.equal(lastSign(null, events, 570), null);
  assert.equal(lastSign(at('10:08'), [], 570), at('10:08'));
});

// Issue #770: the step line names the agent's phase during a build.
test('stepName names the phase of the build when known', () => {
  const p = { index: 2, total: 6, name: 'Construction' };
  assert.equal(stepName(p, { phase: 'relecture' }), 'Étape 3/6 · Construction · relecture');
  assert.equal(stepName(p, { phase: 'ecriture' }), 'Étape 3/6 · Construction · écriture');
  assert.equal(stepName(p), 'Étape 3/6 · Construction');
  assert.equal(stepName(p, { phase: 'nope' }), 'Étape 3/6 · Construction');
  assert.equal(stepName(p, { upcoming: true }), 'Étape 3/6 · Construction à venir');
  assert.deepEqual(Object.keys(PHASE_WORDS), ['plan', 'ecriture', 'relecture', 'captures']);
});
