// Every main screen of the panel on phones from 320 to 390 px wide (hunt #732, family F5: #635, #647, #624, #692).
// A phone layout tried at 390 px only cut texts at 375, 360 or 320 px: the engine name beside the effort list (#635),
// « Très élevé » in a narrow effort list (#647), the project name in the switch button (#692). Here, at each width and on
// each screen of SCREENS: no sideways scroll, no list too narrow for its longest name, and no text ended by « … »
// unless its element carries data-may-cut (a long name the owner typed may end with « … » at the screen's edge).
// A new screen (panel/screen-*.mjs) is added to SCREENS: test/phone-widths.test.mjs refuses a screen left out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPanel, issue } from './fixture.mjs';
import { repoKey } from '../panel/machine.mjs';

export const WIDTHS = [320, 360, 375, 390];
// A project name of ordinary length (the owner's own, cut by 8 px in bug #692), beside the fixture's project « o/r ».
const NAMED = 'o/Atlasnord';
const MIN = 60_000;
const HOUR = 60 * MIN;
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const later = (ms) => new Date(Date.now() + ms).toISOString();
const GAUGES = { v: 1, at: ago(2 * MIN), error: null, all: { used: 0.43, reset: later(50 * HOUR), at: ago(2 * MIN) }, fable: { used: 0.12, reset: later(100 * HOUR), at: ago(2 * MIN) } };
// Every role on the longest engine and effort names.
const ROLES = ['think', 'execute'];
const SETTINGS = { machine: 'dev-server', models: Object.fromEntries(ROLES.map((r) => [r, 'opus'])), efforts: Object.fromEntries(ROLES.map((r) => [r, 'xhigh'])) };
// « o/r » on the dev server.
const STATUS = { key: 'ok', checkedAt: ago(MIN), projects: { [await repoKey(1)]: { machine: 'dev-server', reason: 'online', deploy: 'missing' } } }; // issue #958: its deploy runner's banner
const hourKey = (ms) => new Date(ms).toISOString().slice(0, 13);
const RUN_AT = Date.now() - 2 * HOUR;
const USAGE = { 'o/r': { [new Date(RUN_AT).toISOString().slice(0, 7)]: { v: 1, runs: { s0: {
  at: new Date(RUN_AT).toISOString(), issue: 1, stage: 'build', size: 'medium',
  tasks: [{ type: 'pilot', kind: 'build', model: 'claude-opus-5-5', effort: 'xhigh' }, { type: 'review', kind: 'final-review', model: 'claude-fable-5-2', effort: 'high' }],
  use: [[hourKey(RUN_AT), 0, 'claude-opus-5-5', 0, 0, 0, 1_000_000, 100_000], [hourKey(RUN_AT), 1, 'claude-fable-5-2', 0, 0, 0, 0, 100_000]],
} } } } };
const ISSUES = [
  issue(1, 'Afficher la météo de la semaine sur la page d\'accueil', ['factory:feature', 'factory:queued']),
  issue(2, 'Le bouton Envoyer reste grisé après une erreur', ['factory:bug', 'factory:blocked']),
  // Issue #792: a card the stuck-card detector turned red, « Bloquée depuis 1 h 20 : … » on its card (STUCK below).
  issue(3, 'Exporter la liste des courses en PDF', ['factory:feature', 'factory:checks'], {
    body: 'Corrige #9',
    pull_request: { url: 'https://api.github.com/repos/o/r/pulls/3' }, html_url: 'https://github.com/o/r/pull/3', head: { sha: 'f'.repeat(40) },
  }),
  // Issue #770: a build past its expected end, in « relecture »: both lines wrap at 320 px, never cut.
  issue(4, 'Recalculer les estimations de temps du tableau', ['factory:feature', 'factory:building', 'factory:running'], { comments: 1 }),
];
// Issue #834: « o/r » holds the machine with PR #3, and waits with its main suite and PR #4 (long titles).
const turnJob = (name, done) => ({ id: 1, status: 'in_progress', started_at: ago(HOUR), steps: [{ name, status: done ? 'completed' : 'in_progress', conclusion: done ? 'success' : null, started_at: ago(80 * MIN), completed_at: done ? ago(70 * MIN) : null }] });
const ACTIONS = { 'o/r': {
  runs: [5, 6, 7].map((id) => ({ id, run_attempt: 1, status: 'in_progress', head_branch: id === 6 ? 'main' : `claude/issue-${id}` })),
  jobs: { 5: [turnJob('Machine turn (PR #3)', true)], 6: [turnJob('Machine turn (suite complète)')], 7: [turnJob('Machine turn (PR #4)')] },
} };
const STUCK = { 3: { sig: 's', since: Date.now() - 80 * MIN, red: true, reason: 'not-started', told: true } };
// Its label history (opened 5 h ago) and the factory's comment with the agent's phase.
const EVENTS = [
  { id: 1, event: 'labeled', label: { name: 'factory:building' }, issue: { number: 4 }, created_at: ago(5 * HOUR) },
  { id: 2, event: 'labeled', label: { name: 'factory:running' }, issue: { number: 4 }, created_at: ago(5 * HOUR) },
];
const COMMENTS = { 4: [{ id: 1, user: { login: 'github-actions[bot]' }, author_association: 'NONE', created_at: ago(5 * HOUR), updated_at: ago(MIN), html_url: 'u',
  body: `<!-- factory-session -->\n<!-- factory-agent -->\nDernier lancement de l'agent : **Construction**.\n<!-- factory-alive ${ago(MIN)} -->\n<!-- factory-phase relecture ${ago(2 * MIN)} -->` }] };

const tab = (page, name) => page.getByRole('tab', { name, exact: true });
async function home(page, url) {
  await page.goto(url);
  await tab(page, 'Suivi').waitFor();
}
async function plus(page, url) {
  await home(page, url);
  await page.getByText('Plus', { exact: true }).click();
  await page.locator('#more[open] #more-menu').waitFor();
}
async function general(page, url) {
  await plus(page, url);
  await page.getByRole('button', { name: 'Réglages généraux' }).click();
  await page.locator('#general:not([aria-busy]) select').first().waitFor();
}

// The screens, each with the panel/screen-*.mjs files it shows and how to open it from the panel's address.
// `login`: shown without a token; `project`: the project opened (« o/r » otherwise); `chatKey`: the chat key's state
// (e2e/fixture.mjs) the screen needs.
export const SCREENS = [
  { name: 'Connexion', files: ['screen-login.mjs'], login: true, open: async (page, url) => {
    await page.goto(url);
    await page.evaluate(() => localStorage.removeItem('factory.phone'));
    await page.reload();
    await page.locator('#login').waitFor();
  } },
  // Issue #736: the phone's login screen, with its sentence about its own 90-day token.
  { name: 'Connexion sur un téléphone', files: ['screen-login.mjs'], login: true, open: async (page, url) => {
    await page.goto(`${url}#telephone`);
    await page.reload();
    await page.locator('#login-phone').waitFor();
  } },
  { name: 'Suivi', files: ['screen-board.mjs', 'screen-header.mjs', 'screen-gauges.mjs'], open: async (page, url) => {
    await home(page, url);
    await page.locator('.ticket', { hasText: 'Le bouton Envoyer' }).waitFor();
    await page.locator('#more-alerts').click(); // issue #993: the deploy runner's warning is folded behind the first one
    await page.locator('#deploy-alert pre').waitFor();
    await page.locator('.ticket[data-number="3"] .eta.stuck', { hasText: 'Bloquée depuis' }).waitFor();
    await page.locator('.ticket[data-number="4"] .eta', { hasText: 'Plus long que prévu' }).waitFor();
    await page.locator('.ticket[data-number="4"] .step-name', { hasText: 'relecture' }).waitFor();
    await page.locator('#traversal-detail').click();
    await page.locator('#traversal-stages li', { hasText: "File d'attente" }).waitFor();
  } },
  { name: 'Suivi d\'un projet au nom ordinaire', files: ['screen-header.mjs'], project: NAMED, open: async (page, url) => {
    await home(page, url);
    await page.waitForFunction((n) => document.getElementById('project-switch-name')?.textContent === n, NAMED.slice(2));
  } },
  { name: 'Liste des projets', files: ['screen-projects.mjs'], open: async (page, url) => {
    await home(page, url);
    await page.locator('#project-switch').click();
    await page.locator('#projects-dialog .project-item', { hasText: NAMED.slice(2) }).waitFor();
  } },
  { name: 'Menu Plus', files: ['screen-header.mjs'], open: plus },
  // The button is hidden under 600 px: the window is opened as a wider screen would, then checked at the phone's width.
  { name: 'Fenêtre « Sur mon téléphone »', files: ['screen-header.mjs'], open: async (page, url) => {
    await home(page, url);
    await page.evaluate(() => document.getElementById('phone-open').click());
    await page.locator('#phone[open] #phone-qr svg').waitFor();
  } },
  { name: 'Agent', files: ['screen-chat.mjs'], open: async (page, url) => {
    await home(page, url);
    await tab(page, 'Agent').click();
    await page.locator('#chat-new').waitFor();
  } },
  // Issue #737: the card « Refaites votre jeton », shown above the conversations to a token that cannot read the key.
  { name: 'Carte « Refaites votre jeton »', files: ['screen-chat-key.mjs'], chatKey: { right: false }, open: async (page, url) => {
    await home(page, url);
    await tab(page, 'Agent').click();
    await page.locator('#chat-key-card').waitFor();
    await page.locator('#chat-new').waitFor();
  } },
  { name: 'Paramètres', files: ['screen-rules.mjs'], open: async (page, url) => {
    await home(page, url);
    await tab(page, 'Paramètres').click();
    await page.locator('#stage-plan').waitFor();
    await page.locator('#contract-box button').waitFor();
  } },
  { name: 'Réglages généraux', files: ['screen-general.mjs'], open: general },
  // Issue #834: the pile, with a pass holding the machine and two waiting (ACTIONS below).
  { name: 'Pile des contrôles', files: ['screen-pile.mjs'], open: async (page, url) => {
    await plus(page, url);
    await page.getByRole('button', { name: 'Contrôles', exact: true }).click();
    await page.locator('.pile-row').first().waitFor({ timeout: 30_000 });
  } },
  { name: 'Consommation', files: ['screen-usage.mjs'], open: async (page, url) => {
    await general(page, url);
    await page.getByRole('button', { name: 'Voir la consommation' }).click();
    await page.locator('#usage:not([aria-busy])').waitFor();
  } },
];

// What is cut on the page: sideways scroll, a list narrower than its longest name, a visible text ended by « … ».
// Each list is measured on its longest name (chosen for the measure, then put back, without any change event).
function cuts(width) {
  const shown = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const label = (e) => (e.id ? `#${e.id}` : e.className ? `.${String(e.className).trim().split(/\s+/).join('.')}` : e.tagName.toLowerCase());
  const out = [];
  const scroll = document.documentElement.scrollWidth;
  if (scroll > width) out.push({ what: 'la page', text: '', need: scroll, has: width });
  const ctx = document.createElement('canvas').getContext('2d');
  for (const s of document.querySelectorAll('select')) {
    if (!shown(s) || !s.options.length) continue;
    const cs = getComputedStyle(s);
    ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const longest = [...s.options].reduce((a, o) => (ctx.measureText(o.text).width > ctx.measureText(a.text).width ? o : a));
    const before = s.selectedIndex;
    s.selectedIndex = longest.index;
    const need = Math.ceil(ctx.measureText(longest.text).width + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + 20);
    const has = Math.floor(s.getBoundingClientRect().width);
    s.selectedIndex = before;
    if (need > has && !s.closest('[data-may-cut]')) out.push({ what: label(s), text: longest.text, need, has });
  }
  for (const e of document.querySelectorAll('body *')) {
    if (getComputedStyle(e).textOverflow !== 'ellipsis' || !shown(e) || e.closest('[data-may-cut]')) continue;
    if (e.scrollWidth > e.clientWidth) out.push({ what: label(e), text: e.textContent.trim(), need: e.scrollWidth, has: e.clientWidth });
  }
  // Hunt #865 (#829, #864, #791): a group of words that must stay on one line broken by the wrap: a number and its unit
  // (« 30 / min », « 1 h / 17 »), or a line that starts with « : », « ; », « ? », « ! », « » » or « ↗ ». Fix: a
  // non-breaking space (\u00a0) in the text, never a style on the whole line.
  const rectOf = (node, i) => { const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + 1); return r.getClientRects()[0]; };
  const GROUPS = /(\d)[ \t]+(?=(?:min|h|j|jours?|s|%)(?![\p{L}\d]))|(\bh)[ \t]+(?=\d)|(\S)[ \t\u00a0]*?[ \t]+(?=[:;?!»↗])/gu;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    if (!el || !shown(el) || el.closest('[data-may-cut], .visually-hidden, script, style, select, textarea')) continue;
    for (const m of node.data.matchAll(GROUPS)) {
      const before = rectOf(node, m.index);
      const after = rectOf(node, m.index + m[0].length);
      if (before && after && after.top >= before.bottom - 1) out.push({ what: label(el), text: node.data.trim(), broken: node.data.slice(m.index, m.index + m[0].length + 3).trim() });
    }
  }
  return out;
}

async function sweep({ login = false, screens }) {
  const failures = [];
  const options = login ? { token: false } : {
    issues: ISSUES, events: EVENTS, comments: COMMENTS, repos: ['o/r', NAMED], config: { commands: { deploy: './deploy.sh' } }, factoryFiles: { 'settings.json': SETTINGS, 'gauges.json': GAUGES, 'status.json': STATUS }, usage: USAGE,
    chatServer: { answer: 'Bien reçu.' }, wake: { minutes: 9 * 24 * 60 }, actions: ACTIONS, device: { hasTouch: true, isMobile: true }, stuck: STUCK,
    // Issue #801: the longest line, « 12 h 34 »; issue #903: its « Détail », opened on the board, with the longest stage name.
    traversal: { entries: [{ issue: 1, mergedAt: '2026-12-01T10:00:00Z', minutes: 754, stages: { queue: 600, build: 100, checks: 44, merge: 10 } }] },
  };
  await withPanel({ ...options, viewport: { width: WIDTHS[0], height: 800 } }, async ({ page, url, chatKey }) => {
    const keyAsUsual = { ...chatKey };
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      for (const screen of screens) {
        // `chatKey`: the chat key's state that screen needs (the fixture reads it at each request), the usual one otherwise.
        Object.assign(chatKey, keyAsUsual, screen.chatKey);
        await page.goto(url);
        if (!login) await page.evaluate((p) => localStorage.setItem('factory.project', p), screen.project || 'o/r');
        await screen.open(page, url);
        await page.evaluate(() => document.fonts.ready);
        for (const c of await page.evaluate(cuts, width)) {
          failures.push(c.broken ? `${screen.name} at ${width} px: ${c.what} « ${c.text.slice(0, 60)} » breaks « ${c.broken} » across two lines: join it with a non-breaking space.`
            : `${screen.name} at ${width} px: ${c.what} « ${c.text.slice(0, 60)} » is cut (needs ${c.need} px, has ${c.has} px).`);
        }
      }
    }
  });
  assert.deepEqual(failures, [], `${failures.join('\n')}\nPhones go down to 320 px: let the row wrap or stack under that width (DESIGN.md « Sur téléphone »), never a fixed width; if this text may legitimately be cut (a long name the owner typed), mark its element data-may-cut.`);
}

test('sur téléphone, de 320 à 390 px, l\'écran de connexion ne coupe aucun texte et ne défile pas de côté', () => sweep({ login: true, screens: SCREENS.filter((s) => s.login) }));
test('sur téléphone, de 320 à 390 px, aucun écran ne coupe un texte ni une liste et aucun ne défile de côté', () => sweep({ screens: SCREENS.filter((s) => !s.login) }));
