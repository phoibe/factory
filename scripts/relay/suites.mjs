// Part of the relay engine (scripts/relay.mjs): the alignment card of a project whose own branch suites take the dev
// server without their turn (issue #783). Opened once by the tick (state ref `machine-suites`), or again when the owner
// asks from the panel (`{"alignSuites":true}`); it starts alone (`<!-- factory-decided -->`, agent/stages/grilling.md).
// Its functions reach the other parts through the shared context `ctx` built by createRelay.
import { L, AGENT_MARKER } from '../lib/labels.mjs';
import { ALIGN_MARKER, DECIDED_MARKER, ALIGN_TITLE, unqueuedSuites, suiteWarning, alignCard } from '../lib/machine-suites.mjs';
import { trustedCard } from '../lib/trust.mjs';
import { framingUnderWay } from './delivery.mjs';

const STATE = 'machine-suites';
const ownerOf = (repo) => String(repo || '').split('/')[0];

// The card's description: the owner's part in French (which suites, what changes in this project), then the agent's.
// It never names the project: only « ce projet », the suites' own names and their workflow files.
export function alignBody(suites) {
  const list = Array.isArray(suites) ? suites : [];
  return [AGENT_MARKER, ALIGN_MARKER, DECIDED_MARKER,
    'Le serveur de dev fait passer les tests un par un. Dans ce projet, des suites de tests lancées sur la branche principale ou à heure fixe prennent le serveur sans attendre leur tour, et retardent les modifications en cours :', '',
    ...list.map((s) => `- ${suiteWarning(s)}`), '',
    'Ce qui change dans ce projet : ces suites attendront leur tour sur le serveur, comme les modifications. Une suite qui attend n\'échoue jamais à cause de l\'attente. Si deux lancements de la même suite attendent, seul le plus récent teste : l\'ancien apparaît annulé, jamais réussi. Les tests qui précèdent une mise en ligne passent au même rang qu\'une modification ; une mise en ligne, un aperçu ou la remise à jour d\'un environnement de dev partent aussitôt.', '',
    'Rien à faire de votre côté : cette demande démarre seule.', '',
    '### For the agent',
    `- The suites to align (workflow file, branch): ${list.map((s) => `\`${s.file}\` on \`${s.branch}\``).join(', ') || 'none listed'}. Look at every workflow of \`.github/workflows/\` that runs tests on the dev server (\`runs-on\` with \`self-hosted\`) on \`main\`, \`preprod\` or on a schedule: align them all, not only these.`,
    '- In each such job, add the two steps described in the factory\'s `docs/serveur-de-dev.md` (the branch suites part): first, a step named exactly `Machine turn` that runs `node .factory/scripts/machine-turn.mjs reserve --kind branch --label "suite de <branch>"`; last, a step with `if: always()` that runs `node .factory/scripts/machine-turn.mjs release`.',
    '- The suite a deployment waits on (the tests that run before going live) uses `--kind deploy` instead of `--kind branch`.',
    '- A workflow that tests nothing (a deployment, a preview, a dev environment refresh) is left unchanged: add its file name to `nonTestWorkflows` in `factory.config.json` (for example `"nonTestWorkflows": ["deploy.yml"]`).',
    '- The job gets `timeout-minutes: 2880` (the wait for the turn has no limit); the test steps keep their own limits (`timeout-minutes` on the steps).',
    '- The job gets `permissions: actions: write` (keeping the permissions it needs, `contents: read` at least), and `GITHUB_TOKEN: ${{ github.token }}` goes in the `env` of the `Machine turn` step only.',
    '- If this project has its own lock for its suites, keep it as a memory guard but skip waiting on it when `FACTORY_MACHINE_RESERVED=1`.',
    '- Acceptance: the next run of each suite shows the `Machine turn` step, and the warning in « Paramètres » is gone.'].join('\n');
}

export function suitesPart(ctx) {
  const { gh, repo, config, log } = ctx;
  const liveLabels = (...a) => ctx.liveLabels(...a);
  const handle = (...a) => ctx.handle(...a);

  // Every alignment card of the project, open or closed, by a trusted author (the client already downgraded the
  // members who cannot write, #738). All pages: the reading stops on an empty page only.
  async function alignCards() {
    const cards = [];
    for (let page = 1; ; page++) {
      const list = (await gh.listIssues({ labels: L.feature, state: 'all', page: String(page) })) || [];
      if (!list.length) break;
      cards.push(...list.filter((i) => !i.pull_request && String(i.body ?? '').includes(ALIGN_MARKER) && trustedCard(i, ownerOf(repo))));
    }
    return cards;
  }

  // A project on the dev server whose suites take it without their turn gets the card once (decisions 8 and 10). A card
  // closed is never reopened, nor opened again by the tick; `asked` (the panel's button) opens a new one unless one is open.
  async function ensureSuitesCard({ asked = false } = {}) {
    if (!gh.getState || !gh.setState || !gh.createIssue || !gh.recentRuns || !gh.runJobs) return;
    const state = asked ? null : await gh.getState(STATE);
    if (state?.card && state.card !== 'opening') return;
    if (state?.card === 'opening') {
      // A pass stopped while opening it: GitHub may have opened it all the same.
      const found = (await alignCards())[0];
      if (found) { await gh.setState(STATE, { card: found.number }); return; }
    }
    if (config.reserveMachine === false || config.machine === 'github') return;
    const project = await gh.getRepo();
    if (project?.private !== true) return;
    if (await framingUnderWay(gh, repo)) return;
    const nonTest = Array.isArray(config.nonTestWorkflows) ? config.nonTestWorkflows : [];
    const suites = await unqueuedSuites(await gh.recentRuns(), (id) => gh.runJobs(id), { defaultBranch: project.default_branch, nonTest });
    if (!suites.length) {
      if (!asked && (!state || state.card !== null)) await gh.setState(STATE, { card: null, checked: new Date(ctx.now()).toISOString() });
      log('machine suites: every suite takes its turn');
      return;
    }
    if (asked && alignCard(await alignCards(), ownerOf(repo))) { log('machine suites: the card is already open'); return; }
    // Remembered first: a failure once the card exists must never open another one at each tick.
    await gh.setState(STATE, { card: 'opening' });
    let card;
    try { card = await gh.createIssue(ALIGN_TITLE, alignBody(suites), [L.feature, L.kept]); } catch (e) {
      // GitHub may have opened it all the same (the answer was lost): kept if so, otherwise tried again next pass. A
      // failed look leaves « opening », which the next pass looks at again.
      const found = (await alignCards()).find((i) => !asked || i.state === 'open');
      await gh.setState(STATE, found ? { card: found.number } : null);
      throw e;
    }
    await gh.setState(STATE, { card: card.number }).catch((e) => log(`machine suites: card not remembered (${errorCode(e)})`));
    log(`machine suites: card #${card.number} opened for ${suites.length} suite(s)`);
    const labels = await liveLabels(card.number);
    await handle({ kind: 'issue', event: 'issues', action: 'opened', number: card.number, labels, fromOwner: true, fromAgent: false, openedRecently: false });
  }

  return { ensureSuitesCard, alignCards };
}

// What a log may say of a failure: its HTTP status, never the path (it names the repository and the workflows).
export function errorCode(e) {
  return /\b[1-5]\d\d\b/.exec(String(e?.message || e))?.[0] || 'error';
}
