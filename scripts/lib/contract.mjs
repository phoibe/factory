// The request that brings a project back to the factory's contract (issue #794): opened once in every followed project
// by the relay (scripts/relay/contract.mjs), or asked from the panel's « Mettre ce projet au contrat ». Pure and shared
// by the relay and the panel (copied next to it by SHARED in scripts/stamp-panel.mjs); the text itself is the relay's.
import { trustedCard } from './trust.mjs';

export const CONTRACT_TITLE = 'Se conformer au contrat de la factory';
// Its revision (issue #859): a project brought to an earlier one gets one new card for the rules that came after.
// Revision 3 (issue #906): the dry run of a deployment. Revision 4 (issue #929): the full suite plays everything the
// deploy check requires, browsers included. Revision 5 (issue #962): the project describes its production server.
// Revision 6 (issue #976): its key only works there through a guard. The relay keeps the card's number in the state CONTRACT_STATE.
export const CONTRACT_MARKER = '<!-- factory-contract-6 -->';
export const CONTRACT_STATE = 'contract-6';
// The cards of the earlier revisions: one still open is finished before the new one opens (issue #859).
export const EARLIER_MARKERS = ['<!-- factory-contract-5 -->', '<!-- factory-contract-4 -->', '<!-- factory-contract-3 -->', '<!-- factory-contract-2 -->', '<!-- factory-contract -->'];
export const CONTRACT_PAYLOAD = '{"contractCard":true}';
// A card the factory opened already decided: it starts alone, without questions (agent/stages/grilling.md).
export const DECIDED_MARKER = '<!-- factory-decided -->';

// The project's contract card, open or closed (a card done or refused is never opened again), by a trusted author only:
// anyone can open an issue with the note in a public project.
export function contractCard(issues, owner, marker = CONTRACT_MARKER) {
  for (const issue of Array.isArray(issues) ? issues : []) {
    if (!issue || issue.pull_request) continue;
    if (!String(issue.body ?? '').includes(marker)) continue;
    if (trustedCard(issue, owner)) return issue;
  }
  return null;
}
