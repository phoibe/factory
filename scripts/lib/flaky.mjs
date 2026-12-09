// An unstable check (« contrôle instable », issue #706): red on the first pass, green on the relance with nothing
// changed. The relay tells the owner on the PR and opens, or adds a line to, a bug issue that makes it reliable.
// Pure texts and markers; report() in scripts/relay/events.mjs does the GitHub side.
import { AGENT_MARKER } from './labels.mjs';

// The bug issue's title.
export const flakyTitle = (label) => `Rendre fiable le contrôle « ${label} » : il échoue par moments`;

// Marks the open bug issue of one check, so a new case of the same check finds it again.
export const flakyIssueMark = (label) => `<!-- factory-flaky-check ${encodeURIComponent(label)} -->`;

// Marks the PR message for one check in one checks run, so a replayed report says nothing twice.
export const flakySeenMark = (runId, label) => `<!-- factory-flaky-seen ${runId} ${encodeURIComponent(label)} -->`;

const detail = (url) => (url ? ` ([détail](${url}))` : '');

// The bug issue's body: the agent's instructions (« tu »).
export function flakyIssueBody({ label, request, url }) {
  return [
    AGENT_MARKER,
    flakyIssueMark(label),
    `Le contrôle automatique « ${label} » a échoué puis est passé à la relance, sans que rien n'ait changé dans le code : il est instable.`,
    '',
    `Vu dans la demande #${request}${detail(url)}.`,
    '',
    "Trouve le test exact dans le détail de l'échec, rends-le fiable sans le désactiver ni le rendre moins strict.",
  ].join('\n');
}

// The line added to an open bug issue when the same check is unstable again.
export const flakySeenLine = ({ request, url }) => `Vu de nouveau dans la demande #${request}${detail(url)}.`;

// The owner's message on the PR. `proceeds`: the other checks are green, the request goes on.
// `opened` / `existing`: the issue just opened / already open (`noted`: this case was added to it); neither: it could not be opened.
export function flakyMessage({ label, issue, existing = false, noted = true, opened = false, proceeds = false, url = null }) {
  let text = `Le contrôle « ${label} » a échoué puis est passé à la relance, sans que rien n'ait changé : il est instable.`;
  if (proceeds) text += ' La demande continue normalement.';
  if (issue && opened) text += ` J'ai ouvert la demande #${issue} pour le rendre fiable.`;
  else if (issue && existing && noted) text += ` Je l'ai noté dans la demande #${issue}, déjà ouverte pour le rendre fiable.`;
  else if (issue && existing) text += ` La demande #${issue} est déjà ouverte pour le rendre fiable.`;
  else text += " Je n'ai pas pu ouvrir de demande pour le rendre fiable.";
  return text + detail(url);
}
