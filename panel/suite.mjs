// « Suite complète » (issue #790): the line under the project's name and its button. The relay keeps the result in a
// factory state (refs/factory/state-suite, whose commit message is { sha, state, at }): read here, never written.
import { suiteLine } from './suite-line.mjs';
import { $, app, onReset, toast } from './common.mjs';
import { api } from './github.mjs';
import { errorText } from './errors.mjs';

// The project the line was read for, its state, and the minute timer while a pass runs.
const suite = { repo: null, state: null, timer: null };
const POLL_MS = 60_000;

async function readState(repo) {
  const ref = await api(`/repos/${repo}/git/ref/factory/state-suite`, { cache: 'no-store' }).catch((e) => { if (e?.status === 404) return null; throw e; });
  if (!ref?.object?.sha) return null;
  const commit = await api(`/repos/${repo}/git/commits/${ref.object.sha}`);
  try { return JSON.parse(commit?.message || 'null'); } catch { return null; }
}

export function drawSuite() {
  const line = $('suite-line');
  const project = app.current;
  if (!project) return;
  const view = suiteLine(suite.repo === project.repo.full_name ? suite.state : null);
  $('suite-state').textContent = view.text;
  line.dataset.tone = view.tone;
  $('suite-run').disabled = view.tone === 'busy';
}

export async function refreshSuite() {
  const project = app.current;
  if (!project) return;
  const repo = project.repo.full_name;
  clearTimeout(suite.timer);
  let state;
  try { state = await readState(repo); } catch { return; } // the next open or press reads it again
  if (app.current !== project) return;
  suite.repo = repo;
  suite.state = state;
  drawSuite();
  if (state?.state === 'running') suite.timer = setTimeout(() => { if (app.current === project) refreshSuite().catch(() => {}); }, POLL_MS);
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
  suite.repo = null; suite.state = null; suite.timer = null;
});
