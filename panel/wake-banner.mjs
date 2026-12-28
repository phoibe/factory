// The banner that says the factory's regular wake-up has stopped (issue #959), above whichever project is open: the
// hour of the last one and « Relancer ». GitHub not answering changes nothing on screen.
import { $, app, el, toast, onReset, boardFirst, FACTORY_REPO } from './common.mjs';
import { api } from './github.mjs';
import { errorText } from './errors.mjs';
import { WAKE_RUNS, lastWake, wakeStopped, wakeText } from './wake.mjs';

const RESTART_MS = 10 * 60_000; // a wake-up just started counts once it has worked, about 5 minutes later
const RELAUNCHED = 'Réveil régulier relancé. Il repart dans quelques minutes.';
const START = { timer: null, asked: 0, busy: false, text: '' };
const wake = { ...START };

export async function refreshWake() {
  clearTimeout(wake.timer);
  wake.timer = setTimeout(() => refreshWake().catch(() => {}), wake.asked ? 60_000 : 5 * 60_000);
  if (!app.token) return;
  const session = app.token;
  await boardFirst(); // the board's cards first (review #556)
  if (app.token !== session) return;
  const last = lastWake(await api(`/repos/${FACTORY_REPO}${WAKE_RUNS}`));
  if (app.token !== session || !last) return;
  const stopped = wakeStopped(last);
  if (!stopped || Date.now() - wake.asked > RESTART_MS) wake.asked = 0;
  draw(!stopped ? '' : wake.asked ? RELAUNCHED : wakeText(last));
}

// Rebuilt only when the text changes: a screen reader does not hear it again, a focused button keeps the focus.
function draw(text) {
  if (text === wake.text) return;
  wake.text = text;
  const box = $('wake-alert');
  const focused = box.contains(document.activeElement);
  box.hidden = !text;
  box.replaceChildren(...(text ? [el('div', { class: 'runner-alert' }, el('p', { class: 'runner-alert-text', tabindex: '-1' }, text),
    wake.asked ? null : el('button', { type: 'button', class: 'secondary', onclick: relaunch }, 'Relancer'))] : []));
  if (focused) box.querySelector('p')?.focus();
}

async function relaunch() {
  if (wake.busy) return;
  const session = app.token;
  wake.busy = true; // the button stays enabled: a disabled one would lose the focus
  try {
    await api(`/repos/${FACTORY_REPO}/actions/workflows/wake.yml/dispatches`, { method: 'POST', body: JSON.stringify({ ref: 'main' }) });
    if (app.token !== session) return;
    wake.asked = Date.now();
    draw(RELAUNCHED);
    refreshWake().catch(() => {}); // reads again every minute from now on
  } catch (e) {
    if (app.token === session) toast(`Le réveil n'a pas pu être relancé. ${errorText(e)}`);
  } finally { if (app.token === session) wake.busy = false; }
}

document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshWake().catch(() => {}); });
onReset(() => {
  clearTimeout(wake.timer);
  Object.assign(wake, START);
  $('wake-alert').hidden = true; $('wake-alert').replaceChildren();
});
