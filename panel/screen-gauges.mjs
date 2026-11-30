// The top plan gauges (issue #651): « Tous moteurs » and « Fable » right of the « Factory » logo, on every screen of a
// project. The numbers come from gauges.json on factory-runners, written by a GitHub machine (scripts/gauges.mjs); this
// screen asks for a new reading (the gauges.yml workflow) when the last one is 10 minutes old, never while the tab is
// hidden, and at most once per 10 minutes itself. A tap opens « Consommation ».
import { readRunnersFile } from './machine.mjs';
import { errorText } from './errors.mjs';
import { FACTORY_REPO, $, app, el, toast, onReset, onView, call } from './common.mjs';
import { api } from './github.mjs';
import { GAUGES_FILE, READ_EVERY, GAUGE_NAMES, parseGauges, needsReading, gaugeView, statusSentence } from './gauges.mjs';

const TICK = 60_000;
const WAIT_AT_MOST = 5 * 60_000; // a reading asked and not arrived after 5 minutes is not waited for any more

// `live`: the last reading read; `askedAt`: when this tab last asked for one; `waiting`: a reading asked, not arrived;
// `readAt`: when the file was last read.
const START = { live: null, askedAt: null, waiting: false, readAt: 0, timer: null, reading: null };
const state = { ...START };

// Figures in mono, words in the text font (Mono Numbers Rule).
const figures = (text) => String(text).split(/(\d+)/).filter(Boolean).map((p) => (/^\d+$/.test(p) ? el('span', { class: 'num' }, p) : p));

function buttons() {
  const box = $('gauges');
  if (!box.firstElementChild) {
    for (const key of Object.keys(GAUGE_NAMES)) {
      box.append(el('button', { type: 'button', class: 'gauge', 'data-gauge': key, onclick: (e) => openUsage(e.currentTarget) },
        el('span', { class: 'gauge-name' }, GAUGE_NAMES[key]),
        el('span', { class: 'gauge-bar', 'aria-hidden': 'true' }, el('span', { class: 'gauge-fill' })),
        el('span', { class: 'gauge-num' }),
        el('span', { class: 'gauge-reset' }),
        el('span', { class: 'gauge-age' })));
    }
  }
  return [...box.children];
}

export function drawGauges() {
  const now = new Date();
  for (const button of buttons()) {
    const v = gaugeView(button.dataset.gauge, state.live, now);
    button.dataset.level = v.level;
    button.setAttribute('aria-label', v.label);
    const fill = button.querySelector('.gauge-fill');
    fill.style.width = `${v.fill * 100}%`;
    fill.style.minWidth = v.fill > 0 ? '6px' : ''; // a small percent stays a bar, not a dot
    button.querySelector('.gauge-num').replaceChildren(...(v.percent == null ? [v.text] : figures(v.text)));
    button.querySelector('.gauge-reset').replaceChildren(...(v.reset ? [el('span', { class: 'gauge-sep' }, '· '),
      el('span', { class: 'gauge-when' }, ...figures(v.reset)), el('span', { class: 'gauge-when-tight' }, ...figures(v.resetTight))] : []));
    button.querySelector('.gauge-reset').hidden = !v.reset;
    // « il y a » drops in the tightest form: « 20 min » stays.
    const ago = v.age.match(/^(il y a )(.*)$/);
    button.querySelector('.gauge-age').replaceChildren(...(ago ? [el('span', { class: 'gauge-ago' }, ago[1]), ...figures(ago[2])] : figures(v.age)));
    button.querySelector('.gauge-age').hidden = !v.age;
    button.classList.toggle('aged', Boolean(v.age));
  }
  $('gauges').classList.toggle('aged', buttons().some((b) => b.classList.contains('aged')));
  // « Consommation » says in one sentence, under its title, why the gauges no longer update.
  const status = statusSentence(state.live, now);
  const line = $('usage-gauges-status');
  line.hidden = !status;
  line.className = `gauges-status${status ? ` ${status.tone}` : ''}`;
  line.replaceChildren(...(status ? [status.text, ...(status.link ? [' ', el('a', { href: status.link.href, target: '_blank', rel: 'noopener' }, status.link.text)] : [])] : []));
  fitGauges();
}

// The gauges sit on the logo's row when the room left by the logo and the right-hand buttons holds the form that room
// selects (style.css's container queries); otherwise they take a row of their own under it, and the buttons stay where
// they are. The tightest form has no room for an age: with one shown, it does not count. What a form needs is measured
// in the fonts the browser really has (a web font still loading, or a wider fallback, needs more), never guessed.
// Short of room, the gauges give way in this order before moving: their padding and inner gaps, then both bars alike.
const GIVE = [[], ['snug'], ['snug', 'short']];
const width = (n) => n.getBoundingClientRect().width;

// The width the gauges need in `room` px with `give` applied: a hidden copy laid out in that room, each gauge at its
// natural width, the gaps between them included; Infinity when that form hides an age that is shown.
function need(box, room, give) {
  const copy = box.cloneNode(true);
  copy.removeAttribute('id');
  copy.inert = true;
  copy.setAttribute('aria-hidden', 'true');
  copy.classList.remove(...GIVE.flat());
  copy.classList.add(...give);
  copy.style.cssText = `position: absolute; left: 0; top: 0; visibility: hidden; flex: none; width: ${room}px`;
  box.parentElement.append(copy);
  const gauges = [...copy.children];
  for (const g of gauges) g.style.flex = 'none';
  const lost = gauges.some((g) => g.classList.contains('aged') && !g.querySelector('.gauge-age').getClientRects().length);
  const total = gauges.reduce((sum, g) => sum + width(g), 0) + Math.max(0, gauges.length - 1) * (parseFloat(getComputedStyle(copy).columnGap) || 0);
  copy.remove();
  return lost ? Infinity : total;
}
// The first give that holds the gauges in `room`, -1 when none does.
const giveFor = (box, room) => GIVE.findIndex((give) => need(box, room, give) <= room);

function fitGauges() {
  const box = $('gauges');
  const top = box.parentElement;
  const settle = (below, give) => {
    top.classList.toggle('gauges-below', below);
    for (const name of GIVE.flat()) box.classList.toggle(name, GIVE[give].includes(name));
  };
  if (box.hidden || !box.firstElementChild) { settle(false, 0); return; }
  const css = getComputedStyle(top);
  const gap = parseFloat(css.columnGap) || 0;
  const row = top.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
  const beside = row - width(top.querySelector('.brand')) - gap;
  // A phone: the buttons are on a row below, the gauges always beside the logo, the last give if none holds them.
  if (matchMedia('(max-width: 600px)').matches) {
    const give = giveFor(box, beside);
    settle(false, give < 0 ? GIVE.length - 1 : give);
    return;
  }
  const nav = $('nav');
  const shown = [...nav.children].filter((n) => n.offsetWidth > 0);
  const navWidth = shown.reduce((sum, n) => sum + width(n), 0) + Math.max(0, shown.length - 1) * (parseFloat(getComputedStyle(nav).columnGap) || 0);
  const inline = giveFor(box, beside - navWidth - gap);
  if (inline >= 0) { settle(false, inline); return; }
  const below = giveFor(box, row);
  settle(true, below < 0 ? GIVE.length - 1 : below);
}
if ('ResizeObserver' in window) {
  const watch = new ResizeObserver(() => fitGauges());
  for (const n of [document.querySelector('header.top'), document.querySelector('.brand'), $('nav'), $('gauges')]) if (n) watch.observe(n);
}
// A web font arriving changes every width, the gauges' own too.
document.fonts?.addEventListener?.('loadingdone', () => fitGauges());

function openUsage(from) {
  Promise.resolve(call('openGeneral', from)).catch((err) => toast(errorText(err)));
  Promise.resolve(call('openUsage')).catch((err) => toast(errorText(err)));
}

function ask() {
  state.askedAt = Date.now();
  state.waiting = true;
  api(`/repos/${FACTORY_REPO}/actions/workflows/gauges.yml/dispatches`, { method: 'POST', body: JSON.stringify({ ref: 'main' }) }).catch(() => {});
}

async function read() {
  if (!app.token || document.hidden) return;
  if (state.reading) return state.reading;
  const session = app.token;
  state.reading = (async () => {
    const file = await readRunnersFile(api, GAUGES_FILE);
    if (app.token !== session) return;
    // A failed read (network, GitHub) keeps what is shown; a missing or broken file is no reading.
    const failed = file.unreadable && !file.sha;
    if (!failed) state.live = parseGauges(file.json);
    state.readAt = Date.now();
    if (state.waiting && state.live && Date.parse(state.live.at) > state.askedAt) state.waiting = false;
    drawGauges();
    if (!failed && needsReading(state.live, Date.now(), state.askedAt)) ask();
  })().finally(() => { state.reading = null; });
  return state.reading;
}

function tick() {
  if (!app.token || document.hidden) return;
  const now = Date.now();
  if (state.waiting && now - state.askedAt >= WAIT_AT_MOST) state.waiting = false;
  if (state.waiting || now - state.readAt >= READ_EVERY || needsReading(state.live, now, state.askedAt)) read().catch(() => {});
  else drawGauges(); // ages and passed resets move with the clock
}

// On login and on load: read now, then every minute while the tab is shown.
export async function refreshGauges() {
  if (!state.timer) state.timer = setInterval(tick, TICK);
  drawGauges();
  await read().catch(() => {});
}

document.addEventListener('visibilitychange', () => { if (!document.hidden && state.timer) read().catch(() => {}); });
onView((e) => { if (e.what === 'screen') { $('gauges').hidden = e.screen !== 'project-view'; fitGauges(); } });
onReset(() => {
  clearInterval(state.timer);
  Object.assign(state, START);
  $('gauges').hidden = true;
  $('gauges').replaceChildren();
  fitGauges();
  $('usage-gauges-status').hidden = true;
});
