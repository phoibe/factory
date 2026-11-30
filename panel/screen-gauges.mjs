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
    button.querySelector('.gauge-fill').style.width = `${v.fill * 100}%`;
    button.querySelector('.gauge-num').replaceChildren(...(v.percent == null ? [v.text] : figures(v.text)));
    button.querySelector('.gauge-reset').replaceChildren(...(v.reset ? [el('span', { class: 'gauge-sep' }, '· '), ...figures(v.reset)] : []));
    button.querySelector('.gauge-reset').hidden = !v.reset;
    button.querySelector('.gauge-age').replaceChildren(...figures(v.age));
    button.querySelector('.gauge-age').hidden = !v.age;
    button.classList.toggle('aged', Boolean(v.age));
  }
  // « Consommation » says in one sentence, under its title, why the gauges no longer update.
  const status = statusSentence(state.live, now);
  const line = $('usage-gauges-status');
  line.hidden = !status;
  line.className = `machine-status${status ? ` ${status.tone}` : ''}`;
  line.textContent = status?.text || '';
}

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
onView((e) => { if (e.what === 'screen') $('gauges').hidden = e.screen !== 'project-view'; });
onReset(() => {
  clearInterval(state.timer);
  Object.assign(state, START);
  $('gauges').hidden = true;
  $('gauges').replaceChildren();
  $('usage-gauges-status').hidden = true;
});
