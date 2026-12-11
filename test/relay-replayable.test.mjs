// Hunt #813, family « un échec passager de GitHub est lu comme « rien », ou l'étape n'est pas rejouée » (rule
// « Une étape du relais doit survivre à un appel GitHub qui échoue une fois », came back in #791 and #804): the new
// commands suite-report and deploy-report had their « Rate limited » step in relay.yml but were missing from
// rateLimitHandled, so an outage lost the waiting release. The list and the workflow are now checked against each other.
// `CODE_ROOT` lets a past version be checked out and scanned again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = process.env.CODE_ROOT ? resolve(process.env.CODE_ROOT) : fileURLToPath(new URL('..', import.meta.url));
const { rateLimitHandled, RATE_LIMIT_STEP } = await import(pathToFileURL(join(ROOT, 'scripts', 'relay', 'shared.mjs')).href);

// Each job of relay.yml: the relay commands it runs, and whether it ends on the « Rate limited » step.
function jobs() {
  const yml = readFileSync(join(ROOT, '.github', 'workflows', 'relay.yml'), 'utf8');
  return yml.split(/\n(?= {2}[\w-]+:\n)/).slice(1).map((block) => ({
    name: block.trim().split(':')[0],
    commands: [...block.matchAll(/node \S*scripts\/relay\.mjs ([a-z-]+)\b/g)].map((m) => m[1]),
    replayed: block.includes(`name: '${RATE_LIMIT_STEP}'`),
  }));
}

test('every relay command a job replays after GitHub\'s limit or an outage is in rateLimitHandled, and only those', () => {
  const all = jobs();
  assert.ok(all.some((j) => j.replayed && j.commands.includes('decide')), 'relay.yml read');
  const replayed = new Set(all.filter((j) => j.replayed).flatMap((j) => j.commands));
  const bad = [
    ...[...replayed].filter((c) => !rateLimitHandled(c)).map((c) => `${c}: its job has the « ${RATE_LIMIT_STEP} » step, but rateLimitHandled does not know it (scripts/relay/shared.mjs): an outage ends it for good instead of being replayed.`),
    ...all.flatMap((j) => j.commands).filter((c) => rateLimitHandled(c) && !replayed.has(c)).map((c) => `${c}: in rateLimitHandled, but its job has no « ${RATE_LIMIT_STEP} » step in relay.yml: nothing replays it.`),
  ];
  assert.deepEqual([...new Set(bad)], []);
});
