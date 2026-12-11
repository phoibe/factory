// Part of the relay engine (scripts/relay.mjs): the alignment card of a project whose own branch suites take the dev
// server without their turn (issue #783). Opened once by the tick (state ref `machine-suites`), or again when the owner
// asks from the panel (`{"alignSuites":true}`); it starts alone (`<!-- factory-decided -->`, agent/stages/grilling.md).
// Its functions reach the other parts through the shared context `ctx` built by createRelay.
import { L, AGENT_MARKER } from '../lib/labels.mjs';
import { ALIGN_MARKER, DECIDED_MARKER, ALIGN_TITLE, unqueuedSuites, suiteWarning, alignCard } from '../lib/machine-suites.mjs';
import { trustedAuthor, trustedCard } from '../lib/trust.mjs';
import { framingUnderWay } from './delivery.mjs';
import { errorCode, names, linkedIssue, branchIssue, ownFingerprint, projectFingerprint } from './shared.mjs';

const STATE = 'machine-suites';
// A check that found nothing is made again after this long (the panel's ask always looks).
const RECHECK_MS = 3600_000;
const ownerOf = (repo) => String(repo || '').split('/')[0];

// The card's description: the owner's part in French (which suites, what changes in this project), then the agent's.
// It never names the project: only « ce projet », the suites' own names and their workflow files.
// The suite's name, file and branch come from the project (a workflow's `name:`): in the factory's own card they
// carry no hidden note, no mention, no code span nor line of their own.
import { plainField } from './shared.mjs';

export function alignBody(suites) {
  const list = (Array.isArray(suites) ? suites : []).map((s) => ({ ...s, name: plainField(s?.name), file: plainField(s?.file), branch: plainField(s?.branch) }));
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
    '- The job gets `permissions: actions: write` (keeping the permissions it needs, `contents: read` at least), and `GITHUB_TOKEN: ${{ github.token }}` goes in the `env` of the `Machine turn` step only: never in the job\'s `env` nor in a test step, and the job\'s `actions/checkout` gets `with: persist-credentials: false`, so the tested code finds no token.',
    '- If this project has its own lock for its suites, keep it as a memory guard but skip waiting on it when `FACTORY_MACHINE_RESERVED=1`.',
    '- Acceptance: the next run of each suite shows the `Machine turn` step, and the warning in « Paramètres » is gone.'].join('\n');
}

// The start of a card the factory opened by itself, remembered in the state ref `stateName` (the suites' card, the
// contract's card): `start` hands it to the relay's own decision, `startIfBare` starts again one whose start was lost.
export function cardStarter(ctx, stateName, what) {
  const { gh, repo, log } = ctx;
  const handle = (...a) => ctx.handle(...a);
  const fromFork = (...a) => ctx.fromFork(...a);
  const planPause = (...a) => ctx.planPause(...a);
  // Started through the relay's own decision; remembered as started only once that returned.
  async function start(n, labels) {
    await handle({ kind: 'issue', event: 'issues', action: 'opened', number: n, labels, fromOwner: true, fromAgent: false, openedRecently: false });
    await gh.setState(stateName, { card: n, started: true });
  }

  // A card opened but whose start was lost (a GitHub call failing once during it), told from what GitHub shows, like
  // the hunt's stranded card: open, no factory label but feature and kept, no message from a trusted author and no PR naming it. Started
  // again then; anything else means it moved (or a failed launch said why on it): only remembered as started.
  async function startIfBare(n) {
    const issue = await gh.getIssue(n);
    const labels = names(issue?.labels || []);
    const bare = issue?.state === 'open' && labels.every((l) => !l.startsWith('factory:') || l === L.feature || l === L.kept);
    if (bare && (await planPause()).active) return; // started once the plan limit pause is over
    const pulls = bare ? [...((await gh.listPulls()) || []), ...((await gh.listClosedPulls()) || [])] : [];
    const linked = pulls.filter((p) => !fromFork(p)).some((p) => linkedIssue(p.body) === n || branchIssue(p) === n);
    // Only a trusted author's message (the factory's, the owner's, a writer's) means it moved: anyone can comment.
    const spoken = ((await gh.listComments(n)) || []).some((c) => trustedAuthor(c, ownerOf(repo)));
    if (!bare || linked || spoken) return gh.setState(stateName, { card: n, started: true });
    log(`${what}: card #${n} never started, started now`);
    await start(n, labels);
  }

  return { start, startIfBare };
}

export function suitesPart(ctx) {
  const { gh, repo, config, log } = ctx;
  const liveLabels = (...a) => ctx.liveLabels(...a);
  const { start, startIfBare } = cardStarter(ctx, STATE, 'machine suites');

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

  // The card asks the agent for the project's own copy of .factory (machine-turn.mjs with `--kind deploy`, grilling.md
  // that starts a card the factory decided): opened and started only once the project's last sync is this version's.
  // Not yet: nothing changes this pass (the guard has started the sync, or holds it on purpose), looked at next pass.
  async function suitesSynced(what = 'machine suites') {
    if (!gh.getContent) return false;
    let mine;
    try { mine = ownFingerprint(); } catch { return false; }
    const ok = (await projectFingerprint(gh)) === mine;
    if (!ok) log(`${what}: waiting for the project's sync`);
    return ok;
  }

  // A project on the dev server whose suites take it without their turn gets the card once (decisions 8 and 10). A card
  // closed is never reopened, nor opened again by the tick; `asked` (the panel's button) opens a new one unless one is
  // open. An ask made before the project's sync is remembered (`asked: true` in the state) and done once it is synced.
  async function ensureSuitesCard({ asked = false } = {}) {
    if (!gh.getState || !gh.setState || !gh.createIssue || !gh.recentRuns || !gh.runJobs) return;
    // Excluded by its settings alone: not a single GitHub call.
    if (config.reserveMachine === false || config.machine === 'github') return;
    const state = asked ? null : await gh.getState(STATE);
    const pending = state?.asked === true;
    if (!pending) {
      if (Number.isInteger(state?.card)) return state.started || !(await suitesSynced()) ? undefined : startIfBare(state.card);
      if (state?.card === 'opening') {
        // A pass stopped while opening it: GitHub may have opened it all the same.
        const found = (await alignCards())[0];
        if (found) { await gh.setState(STATE, { card: found.number }); return (await suitesSynced()) ? startIfBare(found.number) : undefined; }
      }
      if (state?.card === null && ctx.now() - (Date.parse(state.checked) || 0) < RECHECK_MS) return;
    }
    // An ask kept for later, done now: what was remembered before it comes back (a closed card stays known, never
    // opened by the tick).
    const { asked: _ask, ...before } = pending ? state : {};
    const checked = { card: null, checked: new Date(ctx.now()).toISOString() };
    // Nothing to align: the tick remembers its check, so the next one waits an hour; the panel's ask leaves it.
    const nothing = async () => {
      if (asked) return;
      await gh.setState(STATE, pending && Number.isInteger(before.card) ? before : checked);
    };
    const project = await gh.getRepo();
    if (project?.private !== true) return nothing();
    if (await framingUnderWay(gh, repo)) return;
    if (!(await suitesSynced())) {
      if (asked) {
        // Kept for later, over what is remembered (a closed card stays known).
        const known = (await gh.getState(STATE)) || {};
        if (known.asked !== true) await gh.setState(STATE, { ...known, asked: true });
      }
      return;
    }
    const nonTest = Array.isArray(config.nonTestWorkflows) ? config.nonTestWorkflows : [];
    const where = { defaultBranch: project.default_branch, nonTest };
    const suites = await unqueuedSuites(await gh.recentRuns(where), (id) => gh.runJobs(id), where);
    if (!suites.length) {
      await nothing();
      log('machine suites: every suite takes its turn');
      return;
    }
    const open = asked || pending ? alignCard(await alignCards(), ownerOf(repo)) : null;
    if (open) {
      if (pending) await gh.setState(STATE, before.card === open.number ? before : { card: open.number });
      log('machine suites: the card is already open');
      return;
    }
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
    await start(card.number, await liveLabels(card.number));
  }

  return { ensureSuitesCard, suitesSynced, alignCards, start, startIfBare };
}
