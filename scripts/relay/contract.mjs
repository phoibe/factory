// Part of the relay engine (scripts/relay.mjs): the request that brings a project back to the factory's contract
// (issue #794). Opened once in every followed project by the heartbeat (state ref `contract`) once the project's sync is
// this factory version, or by the panel's « Mettre ce projet au contrat » (`{"contractCard":true}`); it starts alone
// (`<!-- factory-decided -->`). A card already there, open or closed, is never doubled, whoever asks.
import { L, AGENT_MARKER } from '../lib/labels.mjs';
import { CONTRACT_TITLE, CONTRACT_MARKER, contractCard } from '../lib/contract.mjs';
import { DECIDED_MARKER } from '../lib/machine-suites.mjs';
import { framingUnderWay } from './delivery.mjs';
import { cardStarter } from './suites.mjs';
import { FACTORY_REPO } from './launches.mjs';
import { errorCode } from './shared.mjs';

const STATE = 'contract';
const ownerOf = (repo) => String(repo || '').split('/')[0];

// The card's description: the same for every project, it names none (nothing the project controls goes into it); the
// owner's part in French, then the agent's.
const OWNER_PART = [
  'La factory a des règles communes à tous les projets : ce projet y est ramené une fois pour toutes, de la même façon que les autres.', '',
  'Ce qui change dans ce projet :',
  '- ses trois commandes sont déclarées : « Contrôles rapides » (moins de 5 minutes visées), « Suite complète », et « Déployer la version X » s\'il se met en ligne lui-même ;',
  '- tout ce qui refait le travail de la factory part : ses propres tests après chaque fusion, la vérification des fusions et ses alertes, un second verrou de machine, ses propres aperçus, les verdicts de préproduction, les tests planifiés (les essais d\'intégration rejoignent la suite complète). Les alertes de l\'application elle-même restent ;',
  '- la mise en ligne continue de marcher de bout en bout, avec son arrêt d\'urgence ;',
  '- ses consignes tiennent en 300 lignes au plus : les leçons sont rangées dans son journal, pas supprimées ;',
  '- si le projet semble sensible (argent, ordres, données personnelles, secrets), la PR vous le dit : c\'est vous qui cochez l\'interrupteur « Projet sensible ».', '',
  'Ce qu\'une modification ne peut pas retirer (une tâche installée sur une machine) vous sera donné en commandes à lancer, une par ligne.', '',
  'Rien à faire de votre côté : cette demande démarre seule.',
];

const AGENT_PART = [
  '### For the agent',
  'Bring this project to the factory\'s contract. Measure before and after; change nothing of what the application itself does.',
  '- **Commands.** Declare them in `factory.config.json` under `commands`: `"quick"` (the checks every PR runs; aim under 5 minutes, measured on this project), `"full"` (the complete suite: integration, end-to-end, anything slow), and `"deploy"` only if the project deploys itself (run by bash with the version as `$1` and in `FACTORY_VERSION`). A command the project does not need stays out (or empty).',
  '- **Remove every CI, merge or deploy mechanism that duplicates the factory**: the project\'s own test workflow (above all one on push to main), merge verification and its alerts, a second machine lock, its own preview system, preprod verdicts, scheduled test jobs (mutation, nightly integration: the integration tests go into the `full` command). Keep the application\'s own alerts (monitoring of the live app, its users\' notifications).',
  '- **Deployment.** If the project deploys itself, its script is started by the `deploy` command (or by the current signal: the release request closed and its tag), keeps its emergency stop, and no longer reads a preprod verdict nor a workflow removed here. Deploying a version must keep working end to end: show how you checked it.',
  '- **Sensitive project** (money, orders, personal data, secrets): the `full` command also runs secret scanning and image vulnerability scanning. Say in the PR whether the project looks sensitive to you; the owner flips the switch, never you.',
  '- **CLAUDE.md of 300 lines at most**: working rules and an index. Lessons and pitfalls move to `docs/journal/` (moved, not deleted). A test of the project that imposed another cap is adjusted.',
  '- **What lives on the dev or production machine** (cron lines, services) cannot be removed by a PR: give the owner the exact commands to run, one per line, each with what it removes.',
  '- **The PR lists** what is removed, what replaces it, the lines added and removed, and the measured duration of the quick checks.',
];

export function contractBody() {
  return [CONTRACT_MARKER, DECIDED_MARKER, ...OWNER_PART, '', ...AGENT_PART].join('\n');
}


export function contractPart(ctx) {
  const { gh, repo, log } = ctx;
  const liveLabels = (...a) => ctx.liveLabels(...a);
  const { start, startIfBare } = cardStarter(ctx, STATE, 'contract');

  // Every contract card of the project, open or closed, by a trusted author (the client already downgraded the members
  // who cannot write, #738). All pages: the reading stops on an empty page only.
  async function contractCards() {
    const cards = [];
    for (let page = 1; ; page++) {
      const list = (await gh.listIssues({ labels: L.feature, state: 'all', page: String(page) })) || [];
      if (!list.length) break;
      const found = contractCard(list, ownerOf(repo));
      if (found) cards.push(found);
    }
    return cards;
  }

  // The heartbeat and the panel's button run the same steps: a card found in any state wins, so pressing the button
  // again never opens a second one. Before the project's sync nothing opens (the card asks for this version's agent).
  async function ensureContractCard() {
    if (!gh.getState || !gh.setState || !gh.createIssue) return;
    if (String(repo || '').toLowerCase() === FACTORY_REPO) return; // the factory follows its own contract
    const state = await gh.getState(STATE);
    if (Number.isInteger(state?.card)) return state.started || !(await ctx.suitesSynced('contract')) ? undefined : startIfBare(state.card);
    if (await framingUnderWay(gh, repo)) return;
    if (!(await ctx.suitesSynced('contract'))) return;
    // A card already there (the state was lost, a pass stopped while opening it, or an earlier one closed): remembered.
    const known = (await contractCards())[0];
    if (known) {
      await gh.setState(STATE, { card: known.number });
      return startIfBare(known.number);
    }
    // Remembered first: a failure once the card exists must never open another one at each pass.
    await gh.setState(STATE, { card: 'opening' });
    let card;
    try { card = await gh.createIssue(CONTRACT_TITLE, [AGENT_MARKER, contractBody()].join('\n'), [L.feature, L.kept]); } catch (e) {
      // GitHub may have opened it all the same (the answer was lost): kept if so, otherwise opened again next pass.
      const found = (await contractCards())[0];
      await gh.setState(STATE, found ? { card: found.number } : null);
      throw e;
    }
    await gh.setState(STATE, { card: card.number }).catch((e) => log(`contract: card not remembered (${errorCode(e)})`));
    log(`contract: card #${card.number} opened`);
    await start(card.number, await liveLabels(card.number));
  }

  return { ensureContractCard, contractCards };
}
