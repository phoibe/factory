// Issue #735 (ADR 0054): on the « GitHub Actions » engine, each agent run gets one of three fixed rights levels, chosen by
// the factory from the stage alone. Répondre (answer) reads the project and writes on requests; Préparer (prepare) also
// leaves documents in a local commit that the factory saves; Construire (build) writes code and pull requests.
// An unknown stage gets the lowest level. A continuation stage (resume, feedback) takes the level of the card's phase.
import { L } from './labels.mjs';

export const LEVELS = ['answer', 'prepare', 'build'];

export const STAGE_LEVELS = Object.freeze({
  question: 'answer',
  grilling: 'prepare', spec: 'prepare', framing: 'prepare', stack: 'prepare', docs: 'prepare',
  build: 'build', bugfix: 'build', 'fix-checks': 'build', audit: 'build', hunt: 'build', foundation: 'build',
  'ui-polish': 'build', 'visual-fix': 'build', 'acceptance-fix': 'build', 'update-branch': 'build', 'skills-fix': 'build',
  screenshots: 'build', 'code-review': 'build', 'design-pass': 'build', readme: 'build',
  resume: 'phase', feedback: 'phase',
});

const BUILD_PHASE = [L.building, L.resumeQueued, L.checks, L.fixing, L.visualReview, L.acceptance];
const PREPARE_PHASE = [L.grilling, L.specReview];

export function levelOf(stage, labels = [], hasPr = false) {
  const level = typeof stage === 'string' && Object.hasOwn(STAGE_LEVELS, stage) ? STAGE_LEVELS[stage] : 'answer';
  if (level !== 'phase') return level;
  const on = Array.isArray(labels) ? labels : [];
  if (hasPr === true || BUILD_PHASE.some((l) => on.includes(l))) return 'build';
  if (PREPARE_PHASE.some((l) => on.includes(l))) return 'prepare';
  return 'answer';
}
