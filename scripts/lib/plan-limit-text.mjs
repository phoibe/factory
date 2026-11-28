// The owner's messages of a plan limit (issue #633): Claude refuses a model because the plan is full. Pure: the relay
// wraps them in say() (marker and footer). Always « limite du forfait atteinte », never « quota ». See docs/adr/0030.
import { MODEL_FAMILIES, MODEL_ROLES } from './models.mjs';
import { clockText, atText } from '../../panel/relaunch.mjs';

// Each role as it reads after « utilisé pour » / « pour », in the order of MODEL_ROLES.
export const ROLE_PHRASES = {
  plan: 'Plans et organisation',
  code: "l'Écriture du code",
  review: 'la Revue',
  audit: "les Relectures d'une review générale",
  simple: 'les Tâches simples',
};

// The roles whose model is `family`, from resolveModels() ({ plan: { model, effort }, … }).
export function rolesUsing(family, models) {
  if (!family || !models) return [];
  return MODEL_ROLES.map((r) => r.id).filter((id) => models[id]?.model === family);
}

// 'A', 'A et pour B', 'A, pour B et pour C'.
export function rolesText(ids) {
  const phrases = ids.map((id) => ROLE_PHRASES[id]).filter(Boolean);
  if (phrases.length <= 1) return phrases[0] || '';
  return `${phrases.slice(0, -1).join(', pour ')} et pour ${phrases[phrases.length - 1]}`;
}

const familyName = (family) => MODEL_FAMILIES.find((f) => f.id === family)?.name || family;
const RETRY = 'répondre ici (par exemple « réessaie ») : la carte repart tout de suite';
const PAUSE = "D'ici là, la factory ne prend plus de nouvelle demande et ne relance rien, sur tous vos projets.";

// The message of the first card of a pause. `scope`: 'model' (one family refused), 'all' (every model), 'pilot' (the
// model of the agent that drives the run, set on claude.ai). `until`: the announced end (ms) or null when unknown.
export function planLimitMessage({ scope, family, until, roles = [], now, timeZone = 'Europe/Paris' }) {
  const name = family ? familyName(family) : null;
  const R = rolesText(roles);
  let what;
  if (scope === 'all') what = 'tous les moteurs';
  else if (scope === 'pilot') what = name ? `**${name}**, le moteur de l'agent qui pilote` : "le moteur de l'agent qui pilote";
  else what = R ? `**${name}**, utilisé pour ${R}` : `**${name}**`;
  const first = `⏸️ **Limite du forfait atteinte** : Claude refuse pour l'instant de faire travailler ${what}. J'ai arrêté cette tâche ; le travail déjà fait est gardé.`;

  const known = until != null;
  const when = known ? atText(until, now, timeZone) : null;
  const ends = known ? (when.startsWith('à\u00a0') ? `vers **${clockText(until, timeZone)}**` : `**${when}**`) : null;
  const second = known
    ? `La limite se termine ${ends}, d'après Claude. ${PAUSE}`
    : `Claude n'a pas dit quand la limite se termine : la carte attend votre réponse. ${PAUSE}`;

  let third;
  if (scope === 'all' || scope === 'pilot') {
    const why = scope === 'all'
      ? "Tous les moteurs sont concernés : changer de moteur n'aidera pas, il faut attendre."
      : "C'est le moteur de l'agent qui pilote, qui se règle sur claude.ai et pas dans les Réglages généraux : changer de moteur ici n'aidera pas, il faut attendre.";
    third = known
      ? `${why} La carte repart toute seule ${when}, là où elle s'était arrêtée ; si vous répondez ici avant (par exemple « réessaie »), elle repart tout de suite.`
      : `${why} Quand la limite sera passée, répondez ici (par exemple « réessaie ») : la carte repart tout de suite.`;
  } else {
    const wait = known
      ? `- attendre : la carte repart toute seule ${when}, là où elle s'était arrêtée ;`
      : `- attendre la fin de la limite, puis ${RETRY} ;`;
    const change = `- choisir un autre moteur${R ? ` pour ${R}` : ''} dans les Réglages généraux, puis ${RETRY}.`;
    third = `Vous pouvez :\n${wait}\n${change}`;
  }
  return [first, second, third].join('\n\n');
}

// The short message of another card stopped by the same limit. The project is named by its repository name, as the
// phone alerts do.
export function otherCardMessage({ firstCard, repo }) {
  let see = '';
  if (firstCard) {
    see = firstCard.repo === repo
      ? ` (voir la carte #${firstCard.issue})`
      : ` (voir la [carte #${firstCard.issue} de ${firstCard.repo.split('/')[1] || firstCard.repo}](https://github.com/${firstCard.repo}/issues/${firstCard.issue}))`;
  }
  return `Limite du forfait atteinte${see} : j'ai arrêté cette tâche, elle reprendra avec les autres. Rien à faire de votre côté.`;
}

// One example of each message (criterion 2 of the spec), for the pull request and the tests.
export function examples(now) {
  const until = now + 3 * 3600_000;
  return [
    { name: 'Heure de fin connue', text: planLimitMessage({ scope: 'model', family: 'fable', until, roles: ['plan', 'review'], now }) },
    { name: 'Heure de fin inconnue', text: planLimitMessage({ scope: 'model', family: 'fable', until: null, roles: ['plan', 'review'], now }) },
    { name: 'Tous les moteurs', text: planLimitMessage({ scope: 'all', family: null, until, roles: [], now }) },
    { name: "Moteur de l'agent qui pilote", text: planLimitMessage({ scope: 'pilot', family: 'fable', until, roles: [], now }) },
    { name: 'Autre carte touchée', text: otherCardMessage({ firstCard: { repo: 'phoibe/pulsar-wheel', issue: 12 }, repo: 'phoibe/factory' }) },
  ];
}
