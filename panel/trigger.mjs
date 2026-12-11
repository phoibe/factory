// The project's trigger: its own .github/workflows/factory.yml, copied from the template at install. The factory's
// sync cannot update it (GitHub never lets a workflow's token write workflow files), so a project keeps the filter
// it was installed with, and an old one drops label events the factory now relies on, like « Garder » (issue #427).
// The panel, with the owner's token, adds the missing labels to that filter. Pure helpers, tested in
// test/panel-trigger.test.mjs.

export const TRIGGER_FILE = '.github/workflows/factory.yml';

// Labels whose arrival on an issue must wake the factory (same list as the factory's own trigger, checked by the test).
export const WAKE_LABELS = ['factory:feature', 'factory:bug', 'factory:project', 'factory:question', 'factory:audit', 'factory:stack', 'factory:kept', 'factory:blocked', 'factory:ui-polish'];

const clause = (label) => `github.event.label.name == '${label}'`;
const OPENING = "github.event_name != 'issues' || github.event.action != 'labeled'";

// Where the filter of labeled issue events sits: from its opening parenthesis to the matching closing one.
function issuesClause(text) {
  const t = String(text || '');
  const at = t.indexOf(OPENING);
  const open = at < 0 ? -1 : t.lastIndexOf('(', at);
  if (open < 0) return null;
  for (let i = open, depth = 0; i < t.length; i++) {
    if (t[i] === '(') depth++;
    else if (t[i] === ')' && --depth === 0) return { open, close: i, body: t.slice(open, i) };
  }
  return null;
}

// The waking labels this trigger drops. None when the panel does not recognise the file.
export function missingWakeLabels(text) {
  const c = issuesClause(text);
  return c ? WAKE_LABELS.filter((l) => !c.body.includes(clause(l))) : [];
}

// A trigger the panel recognises (it has the filter of labeled issue events).
export const knownTrigger = (text) => issuesClause(text) != null;

// The trigger without its own `schedule:` (issue #792: the heartbeat comes from the factory's wake.yml, never from a
// project's cron), with its cron lines and one comment line right above it.
function dropSchedule(text) {
  const lines = text.split('\n');
  const at = lines.findIndex((l) => /^ {2}schedule:\s*$/.test(l));
  if (at < 0) return text;
  let end = at + 1;
  while (end < lines.length && /^ {4,}\S/.test(lines[end])) end++;
  const start = at > 0 && /^ {2}#/.test(lines[at - 1]) ? at - 1 : at;
  return [...lines.slice(0, start), ...lines.slice(end)].join('\n');
}

// The trigger with the missing labels added to its filter and its own schedule dropped, nothing else changed; null
// when there is nothing to do.
export function upgradeTrigger(text) {
  if (!knownTrigger(text)) return null;
  const missing = missingWakeLabels(text);
  const { close } = /** @type {{ close: number }} */ (issuesClause(text));
  const labelled = `${text.slice(0, close)}${missing.map((l) => ` || ${clause(l)}`).join('')}${text.slice(close)}`;
  const out = dropSchedule(labelled);
  return out === text ? null : out;
}

// What the owner reads when the token may not update the trigger (it lacks the « Workflows » right).
export const TRIGGER_REFUSED = 'Ce projet n\'est pas à jour : « Garder » n\'y démarre rien tout de suite. Reconnectez-vous avec un nouveau jeton.';

// What the owner reads when the board could not wake the factory itself: one cause, one action, then when the card starts.
export function wakeErrorText(err) {
  if (err?.status === 403 || (err?.status === 404 && err?.write)) {
    return 'La carte démarrera plus tard : votre jeton n\'a pas le droit « Actions ». Reconnectez-vous avec un nouveau jeton.';
  }
  if (err?.status) return `GitHub n'a pas répondu (erreur ${err.status}) : la carte démarrera un peu plus tard.`;
  return 'Pas de connexion : la carte démarrera un peu plus tard.';
}
