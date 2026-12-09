import { toBase64 } from './lib.mjs';
import { errorText } from './errors.mjs';
import { readRunnersFile, ensureRunnersBranch } from './machine.mjs';
import { MODEL_ROLES, MODEL_FAMILIES, EFFORT_LEVELS, MODES, familyLabel, roleModel, roleEffort, economyOn, modeOf, hasFable, withoutFable } from './models.mjs';
import { frenchSpaces } from './stack.mjs';
import { DEFAULT_NIGHT, isHour, readNight } from './settings.mjs';
import { FACTORY_REPO, MACHINE_CHOICES, $, app, el, toast, machineRadios, onReset, onUnsaved, onView, shown, setGeneralOpen, provide, call } from './common.mjs';
import { api } from './github.mjs';
import { WAKE_GUIDE_URL, readWake, wakeLine } from './wake.mjs';

provide('openGeneral', openGeneral);
provide('closeGeneral', closeGeneral);

// The general setting and the dev server check live on a branch of the factory (written by scripts/runners.mjs).
const RUNNERS_BRANCH = 'factory-runners';
const runnersFile = (path) => readRunnersFile(api, path);

// Writes the general settings (machine, models, efforts and « Revues allégées », the `economy` field) on the factory's branch (created if it does not exist yet).
async function writeGeneral({ machine: choice, models, efforts, economy, night }) {
  await ensureRunnersBranch(api);
  const fresh = await runnersFile('settings.json');
  // Keeps what changed there since the page loaded (runner labels, the « Consommation » page's `quota`): only the machine
  // and the models, efforts, economy mode and night (issue #740) are written from here (always, so a reset effort leaves the file).
  const body = JSON.stringify({ ...(fresh.json || call('machineSettings') || {}), machine: choice, models, efforts, economy, night }, null, 2) + '\n';
  const res = await api(`/repos/${FACTORY_REPO}/contents/settings.json`, {
    method: 'PUT',
    body: JSON.stringify({ message: 'chore(factory): general settings from the panel', content: toBase64(body), branch: RUNNERS_BRANCH, ...(fresh.sha ? { sha: fresh.sha } : {}) }),
  });
  call('generalWritten', { settings: JSON.parse(body), sha: res?.content?.sha || null, general: choice });
}

// ---- « Réglages généraux » (issue #544): a page of its own, for every project ----------------------------------------
// `saved` is what the factory's branch holds, as text, to know when something changed.
// `read`: the read on its way, with the session and the project it was started for.
// `wake`: the newest run of the regular wake-up (issue #754), read each time the page opens.
const GENERAL_START = { machine: 'dev-server', models: {}, efforts: {}, economy: true, night: { ...DEFAULT_NIGHT }, saved: '', unreadable: false, from: null, read: null, shown: null, wake: null };
const general = { ...GENERAL_START };
const generalValue = () => JSON.stringify({ machine: general.machine, models: general.models, efforts: general.efforts, economy: general.economy, night: general.night });
const generalDirty = () => !general.unreadable && general.saved !== '' && generalValue() !== general.saved;
const generalFrom = (raw) => ({
  machine: raw?.machine === 'github' ? 'github' : 'dev-server',
  models: Object.fromEntries(MODEL_ROLES.map((r) => [r.id, roleModel(raw, r.id)])),
  efforts: Object.fromEntries(MODEL_ROLES.map((r) => [r.id, roleEffort(raw, r.id)])), // issue #630
  economy: economyOn(raw),
  night: readNight(raw?.night), // issue #740
});

// `from` is the element to give the focus back to on closing (the top button, or the Paramètres link). The page opens
// at once, with « Chargement… » inside it while the settings are read (review #556): on a phone the top button lives in
// « Plus », which closes on the tap.
async function openGeneral(from = $('general-open')) {
  const open = !$('general-view').hidden;
  if (!open) general.from = from;
  call('closeUsage'); // the top button, from the « Consommation » page: back to the general page itself
  const session = app.token, project = app.current;
  // What was edited stays while the page is dirty: it is read again only when clean (or when it could not be read).
  const clean = !generalDirty() || general.unreadable;
  const read = clean && general.read?.session === session && general.read.project === project ? general.read : null;
  const mine = clean && !read ? { session, project } : null;
  general.shown = { session, project };
  // The full screen removes the page's side margins: the general page never opens in it (review #556).
  setGeneralOpen(true);
  $('project-view').classList.add('on-general');
  $('general-view').hidden = false;
  $('general-open').setAttribute('aria-pressed', 'true');
  if (read || mine) {
    $('general').setAttribute('aria-busy', 'true');
    $('general').replaceChildren(el('p', { class: 'muted' }, 'Chargement…'));
  } else renderGeneral();
  $('general-title').focus();
  window.scrollTo(0, 0);
  readWakeLine().catch(() => {});
  if (!mine) return; // nothing to read, or a read already on its way fills the page
  general.read = mine;
  let settings;
  try { settings = await runnersFile('settings.json'); } finally { if (general.read === mine) general.read = null; }
  // Logged out, or another screen or project meanwhile: the late answer is dropped, and a page still shown for that
  // session or project is closed (review #556).
  if (app.token !== session || app.current !== project || shown().screen !== 'project-view') {
    if (general.shown?.session !== app.token || general.shown?.project !== app.current || shown().screen !== 'project-view') closeGeneral();
    return;
  }
  Object.assign(general, generalFrom(settings.json), { unreadable: settings.unreadable });
  general.saved = generalValue();
  renderGeneral(); // also when hidden: the « Consommation » page, opened meanwhile, comes back to a filled page
}
// The regular wake-up is the factory's, not the project's: only the session is checked after the read.
async function readWakeLine() {
  const session = app.token;
  const wake = await readWake(api);
  if (app.token !== session) return;
  general.wake = wake;
  // Drawn now only when the page is filled: a page still loading gets the line with its settings.
  if (!$('general-view').hidden && !$('general').hasAttribute('aria-busy')) renderGeneral();
}
function closeGeneral(giveFocusBack = false) {
  const wasOpen = !$('general-view').hidden || !$('usage-view').hidden;
  call('closeUsage');
  $('project-view').classList.remove('on-general');
  $('general-view').hidden = true;
  $('general-open').setAttribute('aria-pressed', 'false');
  setGeneralOpen(false);
  if (wasOpen && giveFocusBack) {
    let target = general.from?.isConnected ? general.from : $('general-open');
    // On a phone the top button sits inside the closed « Plus » menu: its summary takes the focus instead.
    const menu = target.closest('details');
    if (menu && !menu.open) target = menu.querySelector('summary');
    target.focus();
  }
}

// Issue #754: under the machine setting, when the regular wake-up has not run for 20 minutes (or never).
function wakeAlert() {
  const line = general.wake && !general.wake.unreadable ? wakeLine({ at: general.wake.at }) : null;
  if (!line) return [];
  return [el('p', { class: 'machine-status machine-alert warn wake-alert', role: 'status' }, line, ' ',
    el('a', { href: WAKE_GUIDE_URL, target: '_blank', rel: 'noopener' }, 'Créer la clé de réveil', el('span', { 'aria-hidden': 'true' }, ' ↗')))];
}

function renderGeneral() {
  // The page is rebuilt on every change: the control that had the focus gets it back, or « Mode » when it is now
  // greyed (« Se passer de Fable » after its click).
  const focused = $('general').contains(document.activeElement) ? document.activeElement.id : '';
  $('general').removeAttribute('aria-busy');
  const modelRows = MODEL_ROLES.map((r) => el('div', { class: 'row model-row' }, el('div', {},
    el('label', { for: `model-${r.id}` }, r.name),
    el('p', { id: `model-${r.id}-help` }, frenchSpaces(r.help)), // « Revue » never splits from its guillemets on a phone
    // Issue #630: the effort of the role beside its engine, with a small visible label « Effort » (before it on a computer, above it on a phone).
    el('div', { class: 'model-choice' },
      el('select', { id: `model-${r.id}`, disabled: general.unreadable, 'aria-describedby': `model-${r.id}-help`, onchange: (e) => { general.models[r.id] = e.target.value; renderGeneral(); } },
        ...MODEL_FAMILIES.map((f) => el('option', { value: f.id, selected: general.models[r.id] === f.id }, familyLabel(f)))),
      el('div', { class: 'effort-choice' },
        el('span', { class: 'effort-label', 'aria-hidden': 'true' }, 'Effort'),
        el('select', { id: `effort-${r.id}`, disabled: general.unreadable, 'aria-label': `Effort, ${r.name}`, onchange: (e) => { general.efforts[r.id] = e.target.value; renderGeneral(); } },
          ...EFFORT_LEVELS.map((l) => el('option', { value: l.id, selected: general.efforts[r.id] === l.id }, l.name))))))));
  // Issue #643: the « Mode » list fills the five roles; it is never saved, it is read back from the lists (« Personnalisé »
  // when they match no mode). « Se passer de Fable » swaps Fable for Opus once. Neither touches « Revues allégées » nor
  // « Machine des tâches » (docs/adr/0033, 0034).
  const current = modeOf(general.models, general.efforts);
  const modeRow = el('div', { class: 'row mode-row' }, el('div', {},
    el('label', { for: 'mode' }, 'Mode'),
    el('select', { id: 'mode', disabled: general.unreadable, onchange: (e) => {
      const chosen = MODES.find((m) => m.id === e.target.value);
      if (!chosen) return;
      for (const r of MODEL_ROLES) { general.models[r.id] = chosen.grid[r.id].model; general.efforts[r.id] = chosen.grid[r.id].effort; }
      renderGeneral();
    } },
    ...(current ? [] : [el('option', { value: 'custom', disabled: true, selected: true }, 'Personnalisé')]),
    ...MODES.map((m) => el('option', { value: m.id, selected: current === m.id }, m.name))),
    el('button', { type: 'button', id: 'without-fable', class: 'secondary small-btn', 'aria-describedby': 'without-fable-help',
      disabled: general.unreadable || !hasFable(general.models),
      onclick: () => { Object.assign(general, withoutFable(general.models, general.efforts)); renderGeneral(); } }, 'Se passer de Fable'),
    el('p', { id: 'without-fable-help' }, frenchSpaces('Remplace Fable par Opus, un cran d’effort plus haut'))));
  const economy = el('div', { class: 'row economy-row' },
    el('input', { type: 'checkbox', id: 'economy', checked: general.economy, disabled: general.unreadable, 'aria-describedby': 'economy-help', onchange: (e) => { general.economy = e.target.checked; renderGeneral(); } }),
    el('div', {},
      el('label', { for: 'economy' }, 'Revues allégées'),
      el('p', { id: 'economy-help' }, frenchSpaces('Relecture finale d’une petite demande et relectures après correction à l’effort moyen au plus.')))); // « moyen au plus » never splits: no « au plus. » alone on a phone
  const models = el('fieldset', {}, el('legend', {}, 'Modèles'), modeRow, ...modelRows, economy,
    el('p', { class: 'models-note' }, frenchSpaces('L’agent qui pilote chaque lancement garde le modèle de la routine du projet sur claude.ai : la factory ne peut pas le changer, choisissez-le dans la routine. Il confie toujours le plan et l’écriture du code aux rôles ci-dessus, même pour une petite retouche.')));
  // The « Consommation » page (issue #628): it replaces this page and leaves its unsaved choices as they are.
  const usageLink = el('p', { class: 'usage-link' }, el('button', { type: 'button', id: 'usage-open', class: 'link-button', onclick: () => call('openUsage').catch((err) => toast(errorText(err))) }, 'Voir la consommation'));
  const tasks = el('fieldset', { class: 'machine' }, el('legend', {}, 'Machine des tâches'),
    ...machineRadios('machine-general', MACHINE_CHOICES, general.machine, (v) => { general.machine = v; renderGeneral(); }, general.unreadable),
    ...wakeAlert());
  // Issue #740: the hours a branch suite takes the machine in its turn of arrival. An hour out of 0–23, or both ends
  // equal, is refused and the previous one comes back.
  const hour = (end, label) => el('div', {},
    el('label', { for: `night-${end}` }, label),
    el('input', { type: 'number', id: `night-${end}`, min: '0', max: '23', inputmode: 'numeric', disabled: general.unreadable, value: String(general.night[end]),
      onchange: (e) => {
        const v = e.target.value.trim() === '' ? NaN : Number(e.target.value);
        const other = general.night[end === 'from' ? 'to' : 'from'];
        if (isHour(v) && v !== other) { general.night = { ...general.night, [end]: v }; return renderGeneral(); }
        e.target.value = String(general.night[end]);
        toast(isHour(v) ? 'Le début et la fin doivent différer.' : 'Entre 0 et 23.');
      } }));
  const night = el('fieldset', { class: 'night' }, el('legend', {}, 'Nuit des suites de branche'),
    el('div', { class: 'row night-row' }, hour('from', 'De'), hour('to', 'à'), el('span', { class: 'muted' }, 'heure de Paris')));
  const dirty = generalDirty();
  const failed = general.unreadable ? [el('p', { class: 'machine-status machine-alert warn', role: 'alert' }, 'Impossible de lire les réglages actuels. Réessayez dans un instant.')] : [];
  $('general').replaceChildren(...failed, models, usageLink, tasks, night, el('div', { class: 'savebar' },
    el('button', { type: 'submit', class: 'secondary', disabled: !dirty || general.unreadable }, 'Enregistrer'),
    el('span', { class: 'muted' }, general.unreadable ? '' : dirty ? 'Modifications non enregistrées' : 'Tout est enregistré')));
  if (focused) { const back = $(focused); (back && !back.disabled ? back : $('mode'))?.focus(); }
}

let savingGeneral = false;
async function saveGeneral(e) {
  e.preventDefault();
  if (savingGeneral || general.unreadable) return;
  savingGeneral = true;
  try {
    const machineChanged = general.machine !== JSON.parse(general.saved).machine;
    await writeGeneral({
      machine: general.machine,
      models: Object.fromEntries(MODEL_ROLES.filter((r) => general.models[r.id] !== r.default).map((r) => [r.id, general.models[r.id]])),
      efforts: Object.fromEntries(MODEL_ROLES.filter((r) => general.efforts[r.id] !== r.effort).map((r) => [r.id, general.efforts[r.id]])),
      economy: general.economy,
      night: general.night,
    });
    general.saved = generalValue();
    // The dev server check applies the change now instead of at its next run (15 minutes at most).
    if (machineChanged) api(`/repos/${FACTORY_REPO}/actions/workflows/runners.yml/dispatches`, { method: 'POST', body: JSON.stringify({ ref: 'main' }) }).catch(() => {});
    renderGeneral();
    if (app.current) call('renderRules');
    toast(`Réglages généraux enregistrés : ils servent dès le prochain lancement.${machineChanged ? ' Le changement de machine s\'applique dans une minute environ.' : ''}`);
  } finally { savingGeneral = false; }
}

onReset(() => {
  Object.assign(general, GENERAL_START, { models: {}, efforts: {}, night: { ...DEFAULT_NIGHT } }); closeGeneral();
});
onView((e) => {
  if (e.what !== 'screen') return;
  if (e.screen !== 'project-view') closeGeneral();
  $('general-open').hidden = e.screen !== 'project-view'; // the page lives inside the project screen
});
onUnsaved('settings', () => generalDirty());

$('general-open').addEventListener('click', () => openGeneral($('general-open')).catch((err) => toast(errorText(err))));
$('general-back').addEventListener('click', () => closeGeneral(true));
$('general').addEventListener('submit', (e) => saveGeneral(e).catch((err) => toast(`Échec de l'enregistrement. ${errorText(err)}`)));
