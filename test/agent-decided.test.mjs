// Issues #783 and #794: a card whose description carries `<!-- factory-decided -->` (the contract card the relay opens) starts
// alone: no questions, a short spec published for information, never one to validate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DECIDED_MARKER } from '../scripts/lib/contract.mjs';

const read = (name) => readFileSync(new URL(`../agent/stages/${name}`, import.meta.url), 'utf8');
// The paragraph that names the note: from its numbered step to the next one.
const paragraph = (text) => {
  const at = text.indexOf(DECIDED_MARKER);
  if (at < 0) return '';
  const start = text.lastIndexOf('\n', text.lastIndexOf('**', at - 1));
  const next = text.slice(at).search(/\n\d+( bis| ter| quater)?\. /);
  return text.slice(start, next < 0 ? undefined : at + next);
};

test('une demande déjà décidée part sans questions ni validation', () => {
  for (const file of ['grilling.md', 'spec.md']) {
    const part = paragraph(read(file));
    assert.ok(part, `${file} names ${DECIDED_MARKER}`);
    assert.match(part, /aucune question|pas de questions/i, file);
    assert.match(part, /jamais à valider/i, file);
    assert.match(part, /validation de chaque spec/, file);
    assert.match(part, /factory:auto-go/, file);
  }
});
