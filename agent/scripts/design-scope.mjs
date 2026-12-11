#!/usr/bin/env node
// Issue #679: the agent declares, once it has read the request, whether it is a « petite retouche » (no design
// critique) or needs the design critique. Usage: node .factory/scripts/design-scope.mjs retouche|critique
// This script writes nothing: the journal hook (journal.mjs) and the transcript fallback (transcript.mjs) record the
// command as a { kind: 'design', scope } entry, which fabrication.mjs reads to expect, or not, the design pass.
const MESSAGES = {
  retouche: 'Classement noté : Petite retouche : pas de critique design.',
  critique: 'Classement noté : critique design à faire (`.factory/stages/design-pass.md`).',
};

const scope = process.argv[2];
if (Object.hasOwn(MESSAGES, scope ?? '')) {
  console.log(MESSAGES[scope]);
} else {
  console.error('usage: design-scope.mjs retouche|critique');
  process.exit(2);
}
