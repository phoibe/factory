// Part of the relay engine (scripts/relay.mjs): the answer of an agent at the « Répondre » level (review of #735, ADR
// 0054). That agent holds no write right on GitHub at all: a deceived one could otherwise put one label (factory:queued)
// and start a build. It writes its answer in a file its job hands over as an artifact; relay.yml's answer-save job, a key
// job the agent never touches, posts it here on the issue of the payload the factory wrote, never anywhere else.
import { lstatSync, openSync, readSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { AGENT_MARKER } from '../lib/labels.mjs';
import { stripNotes } from '../lib/trust.mjs';

// What fits in one GitHub comment (65 536 characters), the marker included.
export const ANSWER_MAX = 60_000;
export const ANSWER_FILE = 'answer.md';
const CUT = '\n\n…';

// The comment the factory posts for an answer the agent wrote: none of the factory's notes (only the factory writes
// them), the agent marker first, cut to a comment's size. null when nothing is left to say.
export function answerBody(text) {
  const clean = stripNotes(String(text ?? '')).trim();
  if (!clean) return null;
  const room = ANSWER_MAX - AGENT_MARKER.length - 1;
  return `${AGENT_MARKER}\n${clean.length > room ? `${clean.slice(0, room - CUT.length)}${CUT}` : clean}`;
}

// The answer file of the downloaded artifact: a plain file only (no symlink, no folder), read up to a bounded size.
export function readAnswer(dir) {
  const path = join(String(dir || ''), ANSWER_FILE);
  try {
    if (!lstatSync(path).isFile()) return null;
    const fd = openSync(path, 'r');
    try {
      const buf = Buffer.alloc(ANSWER_MAX * 4);
      return buf.subarray(0, readSync(fd, buf, 0, buf.length, 0)).toString('utf8');
    } finally { closeSync(fd); }
  } catch { return null; }
}

export function answerSavePart(ctx) {
  const { gh, log } = ctx;

  // `issue`: from the payload the factory wrote, never from the artifact. Nothing was written before the comment: a
  // GitHub failure is thrown, and the job ends on its rate limit step for the tick to re-run it.
  async function answerSave({ dir, issue }) {
    if (!Number.isInteger(issue) || issue <= 0) { log('answer save: no issue in the payload'); return { posted: false }; }
    const body = answerBody(readAnswer(dir));
    if (!body) { log(`answer save: no answer for #${issue}`); return { posted: false }; }
    await gh.comment(issue, body);
    log(`answer save: answer posted on #${issue}`);
    return { posted: true };
  }

  return { answerSave };
}
