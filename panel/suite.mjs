// « Suite complète » (issue #790): the line under the project's name and its button. The relay keeps the result in a
// factory state (refs/factory/state-suite, whose commit message is { sha, state, at }): read here, never written.
// Issue #801: under it, the mean traversal of the latest delivered requests (refs/factory/state-traversal), and its
// folded « Détail » per stage (issue #903).
import { suiteLine } from './suite-line.mjs';
import { traversalLine, stageLines, TRAVERSAL_STATE } from './traversal.mjs';
import { $, app, onReset, toast } from './common.mjs';
import { api } from './github.mjs';
import { errorText } from './errors.mjs';

// The project the line was read for, its state, main's head when it was read, and the minute timer while a pass runs.
const suite = { repo: null, state: null, head: null, timer: null, traversal: null };
const POLL_MS = 60_000;

async function readState(repo, name = 'suite') {
  const ref = await api(`/repos/${repo}/git/ref/factory/state-${name}`, { cache: 'no-store' }).catch((e) => { if (e?.status === 404) return null; throw e; });
  if (!ref?.object?.sha) return null;
  const commit = await api(`/repos/${repo}/git/commits/${ref.object.sha}`);
  try { return JSON.parse(commit?.message || 'null'); } catch { return null; }
}
// Main's head now, to say whether the result is for the current version (null when it cannot be read).
const readHead = (repo, branch) => api(`/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`).then((r) => r?.object?.sha || null, () => null);

export function drawSuite() {
  const line = $('suite-line');
  const project = app.current;
  if (!project) return;
  const mine = suite.repo === project.repo.full_name;
  line.hidden = !mine;
  const view = suiteLine(mine ? suite.state : null, { head: mine ? suite.head : null });
  $('suite-state').textContent = view.text;
  line.dataset.tone = view.tone;
  // A red suite: « Voir » opens the run that failed.
  $('suite-why').hidden = !view.run;
  if (view.run) $('suite-why').href = `https://github.com/${project.repo.full_name}/actions/runs/${view.run}`;
  $('suite-run').disabled = view.tone === 'busy';
  // The traversal line: hidden until read, and while no request was delivered.
  const crossing = mine ? traversalLine(suite.traversal) : null;
  $('traversal-line').hidden = !crossing;
  $('traversal-line').textContent = crossing?.text || '';
  $('traversal-line').dataset.tone = crossing?.tone || 'none';
  const stages = crossing ? stageLines(suite.traversal) : null;
  const detail = $('traversal-detail');
  detail.hidden = !stages;
  if (!stages) openStages(false);
  $('traversal-stages').replaceChildren(...(stages || []).map((s) => Object.assign(document.createElement('li'), { textContent: s.text })));
}

// Issue #985: a button and its list, so « Détail » stays under the finger that opens it.
const openStages = (open) => { $('traversal-stages').hidden = !open; $('traversal-detail').setAttribute('aria-expanded', String(open)); };
$('traversal-detail').addEventListener('click', () => openStages($('traversal-stages').hidden));

export async function refreshSuite() {
  const project = app.current;
  if (!project) return;
  const repo = project.repo.full_name;
  clearTimeout(suite.timer);
  // While the suite runs, a read that failed is tried again too (review #990).
  const again = () => { if (suite.state?.state === 'running') suite.timer = setTimeout(() => { if (app.current === project) refreshSuite().catch(() => {}); }, POLL_MS); };
  let state;
  // A failed read never shows a false « jamais lancée »: the line stays hidden until it is read.
  try { state = await readState(repo); } catch { if (app.current === project && suite.repo === repo) again(); return; }
  const head = state?.sha ? await readHead(repo, project.repo.default_branch || 'main') : null;
  // An unreadable traversal only hides its line.
  const traversal = await readState(repo, TRAVERSAL_STATE).catch(() => null);
  if (app.current !== project) return;
  suite.repo = repo;
  suite.state = state;
  suite.head = head;
  suite.traversal = traversal;
  drawSuite();
  again();
}

$('suite-run').addEventListener('click', async () => {
  const project = app.current;
  if (!project || $('suite-run').disabled) return;
  const repo = project.repo;
  $('suite-run').disabled = true;
  try {
    await api(`/repos/${repo.full_name}/actions/workflows/factory.yml/dispatches`, {
      method: 'POST', body: JSON.stringify({ ref: repo.default_branch, inputs: { payload: '{"suite":true}' } }),
    });
    if (app.current !== project) return;
    suite.repo = repo.full_name;
    suite.state = { state: 'running' };
    drawSuite();
    toast('Suite complète lancée sur la version actuelle.');
    clearTimeout(suite.timer);
    suite.timer = setTimeout(() => { if (app.current === project) refreshSuite().catch(() => {}); }, POLL_MS);
  } catch (e) {
    if (app.current === project) { toast(`La suite complète n'a pas pu partir. ${errorText(e)}`); drawSuite(); }
  }
});

onReset(() => {
  clearTimeout(suite.timer);
  suite.repo = null; suite.state = null; suite.head = null; suite.timer = null; suite.traversal = null;
  $('traversal-detail').hidden = true; openStages(false);
});
