// Issue #817: the relay now asks who last added a label that unlocks a step (queue, close, auto-go, kept). The fakes
// of older tests hold labels without their history: they come as added by the factory, before the test's own events.
import { L } from '../scripts/lib/labels.mjs';
import { STEP_LABELS } from '../scripts/relay/stuck.mjs';

// Issue #872: the step labels the stuck detector acts on too.
const STICKY = [...new Set([L.queued, L.close, L.autoGo, L.kept, ...STEP_LABELS])];
export const withLabelEvents = (labels, events = []) => [
  ...(labels || []).map((l) => (typeof l === 'string' ? l : l?.name)).filter((l) => STICKY.includes(l))
    .map((name) => ({ event: 'labeled', label: { name }, actor: { login: 'github-actions[bot]' } })),
  ...(events || []),
];
