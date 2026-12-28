// Part of the relay engine (scripts/relay.mjs): the request that brings a project back to the factory's contract
// (issue #794). Opened once in every followed project by the heartbeat (state ref `contract`) once the project's sync is
// this factory version, or by the panel's « Mettre ce projet au contrat » (`{"contractCard":true}`); it starts alone
// (`<!-- factory-decided -->`). A card already there, open or closed, is never doubled, whoever asks.
import { L, AGENT_MARKER } from '../lib/labels.mjs';
import { CONTRACT_TITLE, CONTRACT_MARKER, CONTRACT_STATE, EARLIER_MARKERS, DECIDED_MARKER, contractCard } from '../lib/contract.mjs';
import { trustedAuthor } from '../lib/trust.mjs';
import { framingUnderWay } from './delivery.mjs';
import { FACTORY_REPO } from './launches.mjs';
import { errorCode, names, ownerOf, linkedIssue, branchIssue, ownFingerprint, projectFingerprint } from './shared.mjs';

const STATE = CONTRACT_STATE; // one per revision of the contract (CONTRACT_MARKER)

// The card's description: the same for every project, it names none (nothing the project controls goes into it); the
// owner's part in French, then the agent's.
const OWNER_PART = [
  'La factory a des règles communes à tous les projets : ce projet y est ramené une fois pour toutes, de la même façon que les autres.', '',
  'Ce qui change dans ce projet :',
  '- ses trois commandes sont déclarées : « Contrôles rapides » (moins de 5 minutes visées), « Suite complète », et « Déployer la version X » s\'il se met en ligne lui-même ;',
  '- tout ce qui refait le travail de la factory part : ses propres tests après chaque fusion, la vérification des fusions et ses alertes, un second verrou de machine, ses propres aperçus, les verdicts de préproduction, les tests planifiés (les essais d\'intégration rejoignent la suite complète). Les alertes de l\'application elle-même restent ;',
  '- la mise en ligne continue de marcher de bout en bout, avec son arrêt d\'urgence ; elle ne rejoue plus des tests déjà verts sur la version exacte qu\'elle met en ligne, et dit pourquoi quand elle les rejoue ;',
  '- sur le serveur de production, la clé du projet passe par un garde-fou : elle peut seulement livrer ce projet et lire sa version en service. Son arrêt d\'urgence agit sur le compte de mise en ligne, celui qui déploie vraiment ;',
  '- avant chaque mise en ligne, la factory essaie votre déploiement sans rien publier : s\'il échoue, rien ne part en ligne ;',
  '- si le projet se met en ligne lui-même, il décrit son serveur de production et sa fiche de déploiement est corrigée : ses clés vivent dans son propre compte de mise en ligne, et la factory les y prépare avec vous. Cette demande vous donnera la commande à relancer ;',
  '- la « Suite complète » joue tout ce que demande votre déploiement, navigateurs compris (Chromium, WebKit et Firefox, ces deux-là seulement quand un fichier d\'interface a changé depuis leur dernier passage vert) : rien n\'est plus sauté parce que la machine des contrôles ne l\'aurait pas. Ce qui ne peut vraiment pas y tourner est écrit dans la fiche du projet, et rappelé à chaque mise en production ;',
  '- ses consignes tiennent en 300 lignes au plus : les leçons sont rangées dans son journal, pas supprimées ;',
  '- si le projet semble sensible (argent, ordres, données personnelles, secrets), la PR vous le dit : c\'est vous qui cochez l\'interrupteur « Projet sensible ».', '',
  'Ce qu\'une modification ne peut pas retirer (une tâche installée sur une machine) vous sera donné en commandes à lancer, une par ligne.', '',
  'Rien à faire de votre côté : cette demande démarre seule.',
];

const AGENT_PART = [
  '### For the agent',
  'Bring this project to the factory\'s contract. Measure before and after; change nothing of what the application itself does.',
  '- **Commands.** Declare them in `factory.config.json` under `commands`: `"quick"` (the checks every PR runs; aim under 5 minutes, measured on this project), `"full"` (the complete suite: integration, end-to-end, anything slow), `"deploy"` only if the project deploys itself (run by bash with the version as `$1` and in `FACTORY_VERSION`), and then `"deployCheck"` too (see Deployment). A command the project does not need stays out (or empty).',
  '- **Remove every CI, merge or deploy mechanism that duplicates the factory**: the project\'s own test workflow (above all one on push to main), merge verification and its alerts, a second machine lock, its own preview system, preprod verdicts, scheduled test jobs (mutation, nightly integration: the integration tests go into the `full` command). Keep the application\'s own alerts (monitoring of the live app, its users\' notifications).',
  '- **Deployment.** If the project deploys itself, its script is started by the `deploy` command (or by the current signal: the release request closed and its tag), keeps its emergency stop, and no longer reads a preprod verdict nor a workflow removed here. Deploying a version must keep working end to end: show how you checked it. It skips the project\'s own tests only when `FACTORY_TESTED_SHA` is set, equals `git rev-parse HEAD` and `git status --porcelain` is empty (the factory sets it only after a complete green full suite on that exact commit); otherwise, by hand included, it runs them as before. It prints which, and why it replays them. Declare `"deployCheck"`, the dry run the factory runs just before `deploy` on the same deploy runner, with the same `$1` and environment: it prepares the version, checks its keys and credentials and that the target answers, publishes nothing and leaves the checkout clean (a failure stops the release before anything goes live). Show it passing, and failing on a missing key.',
  '- **Production server** (only if the project deploys itself to a server over SSH; on a private project the factory then prepares the keys in the project\'s own deploy account, `factory-ml-` and the repository number, on the dev server). Declare `deployServer` in `factory.config.json`: `"address"` (`account@host` or `account@host:port`, never an administrator account: not root, no sudo group; a docker group is accepted, only behind the guard), `"repository"` (absolute path of the bare production repository the deployment pushes to) and `"versionFile"` (absolute path of the file there that says the version online): both are required, plain paths with no space, no `..` and no hidden folder, `"prepare"` if the server needs something before the first release (production repository, published address), `"oldKeys"` (the key files the deployment used until now under the shared code account, as paths relative to its home, never their content). `prepare` runs once on the dev server under the deploy account, in a checkout, with a terminal, and is safe to run again: for a step that needs the administrator it prints the exact command to paste and fails until the result is there; a password is asked with `read -s`, stored in the deploy account only, never printed. On the production server the key only works through a guard that the factory installs. It lets through exactly `git push`, `git fetch` and `git ls-remote` on `account@host:` followed by `repository`, and `ssh account@host cat` followed by `versionFile`, written with the same strings as in `factory.config.json`; everything else is refused: a session, any other command, `scp`, port forwarding, the repository of another project. So `deploy` and `deployCheck` use nothing else on that server (the release itself is started there by the repository\'s `post-receive` hook), and `prepare` prints the exact command to paste for whatever needs more (creating the repository, installing its hook). Every command that changes a file already on the production server first makes a dated copy beside it, and changes nothing when the copy fails. The account\'s SSH configuration already holds the keys: use plain `ssh account@host` and `git@` addresses, no `-i`. The emergency stop acts on the deploy account (`factory-ml-` and the repository number), the one that really deploys, no longer on the code account: show that it blocks a release started from there. The installation runs `deployCheck` on the head of the default branch with the number of the last release (`0.0.0` before the first one): it must accept that. Rewrite the deployment sheet: keys under the deploy account, never under the code account, and no manual step the factory now does. In the PR, give the owner the command to run once it is merged: the factory\'s tool `scripts/factory.sh` (its `stable` branch, started as its header shows) followed by `mise-en-ligne` and this repository\'s full name; the old keys are only removed after a passed dry run and the owner\'s « oui ».',
  '- **Full suite.** The `full` command plays everything the deploy check requires (`deployCheck`, and the tests the deploy command runs when `FACTORY_TESTED_SHA` is not set): a release must never discover a test that never ran. It never skips anything because the checks machine would lack it: that machine has Chromium, WebKit and Firefox, so remove every declared absence of a browser. When `FACTORY_BROWSERS` is set (engine names separated by spaces), it plays its browser tests on those engines only: the factory adds WebKit and Firefox only when an interface file changed since their last green pass, the interface files being the folders and files listed in `STACK.md` under `## Fichiers d\'interface` (list them: without that section the three engines always run). What truly cannot run there (production credentials, a paid service…) is listed in `STACK.md` under `## Hors suite complète`, one line each with why; the factory repeats it on each release. Compare the deploy check with `full` and say in the PR what differs and why (this is the contract\'s conformity check).',
  '- **Sensitive project** (money, orders, personal data, secrets): the `full` command also runs secret scanning and image vulnerability scanning. Say in the PR whether the project looks sensitive to you; the owner flips the switch, never you.',
  '- **CLAUDE.md of 300 lines at most**: working rules and an index. Lessons and pitfalls move to `docs/journal/` (moved, not deleted). A test of the project that imposed another cap is adjusted.',
  '- **What lives on the dev or production machine** (cron lines, services) cannot be removed by a PR: give the owner the exact commands to run, one per line, each with what it removes.',
  '- **The PR lists** what is removed, what replaces it, the lines added and removed, and the measured duration of the quick checks.',
];

export function contractBody() {
  return [CONTRACT_MARKER, DECIDED_MARKER, ...OWNER_PART, '', ...AGENT_PART].join('\n');
}


// The start of the contract card, remembered in its state ref: `start` hands it to the relay's own decision,
// `startIfBare` starts again one whose start was lost.
function cardStarter(ctx, stateName, what) {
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

// The card asks for this version's agent (grilling.md that starts a card the factory decided): opened and started only
// once the project's last sync is this version's. Not yet: nothing changes this pass, looked at next pass.
async function synced({ gh, log }) {
  if (!gh.getContent) return false;
  let mine;
  try { mine = ownFingerprint(); } catch { return false; }
  const ok = (await projectFingerprint(gh)) === mine;
  if (!ok) log('contract: waiting for the project\'s sync');
  return ok;
}

export function contractPart(ctx) {
  const { gh, repo, log } = ctx;
  const liveLabels = (...a) => ctx.liveLabels(...a);
  const { start, startIfBare } = cardStarter(ctx, STATE, 'contract');

  // Every contract card of the project, open or closed, by a trusted author (the client already downgraded the members
  // who cannot write, #738). All pages: the reading stops on an empty page only.
  async function contractCards(marker = CONTRACT_MARKER, state = 'all') {
    const cards = [];
    for (let page = 1; ; page++) {
      const list = (await gh.listIssues({ labels: L.feature, state, page: String(page) })) || [];
      if (!list.length) break;
      const found = contractCard(list, ownerOf(repo), marker);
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
    if (Number.isInteger(state?.card)) return state.started || !(await synced(ctx)) ? undefined : startIfBare(state.card);
    if (await framingUnderWay(gh, repo)) return;
    if (!(await synced(ctx))) return;
    // An earlier revision's card still under way: the new one waits for it (both would change the same files).
    for (const m of EARLIER_MARKERS) if ((await contractCards(m, 'open')).length) return log('contract: the earlier card is still open');
    // A card already there (the state was lost, a pass stopped while opening it, or an earlier one closed): remembered.
    const known = (await contractCards())[0];
    if (known) {
      await gh.setState(STATE, { card: known.number });
      return startIfBare(known.number);
    }
    // Issues #906, #929 and #962: revisions 3 to 5 only concern a project that deploys itself (the dry run of a deployment,
    // a full suite that plays everything the deploy check requires, the production server). One brought to an earlier revision that does not
    // deploy itself has nothing to change: its earlier card stands for this one.
    if (!ctx.config?.commands?.deploy) {
      for (const m of EARLIER_MARKERS) {
        const earlier = (await contractCards(m))[0];
        if (earlier) return gh.setState(STATE, { card: earlier.number, started: true });
      }
    }
    // Issue #976: revision 6 only changes what a project says of its production server. One at revision 5 without any keeps its card.
    if (!ctx.config?.deployServer) {
      const earlier = (await contractCards(EARLIER_MARKERS[0]))[0];
      if (earlier) return gh.setState(STATE, { card: earlier.number, started: true });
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
