// Issue #633: Claude refuses a model because the owner's plan is full. The factory recognises the refusal, reads its
// end time and pauses every project until then.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  planLimitOf, fromHook, pauseActive, claimPause, endPause, markPlanLimit, readPlanLimitNote,
  UNKNOWN_PAUSE_MS, PLAN_LIMIT_NOTE, projectKey,
} from '../agent/scripts/plan-limit.mjs';
import { aliveAt } from '../agent/scripts/alive.mjs';

const now = Date.parse('2026-11-28T14:30:00Z'); // Saturday, 15:30 in Paris
const H = 3600_000;

test('a model limit with a time in a named zone', () => {
  assert.deepEqual(planLimitOf("You've hit your Fable limit · resets 6pm (Europe/Paris)", now),
    { scope: 'model', family: 'fable', until: Date.parse('2026-11-28T17:00:00Z') });
});

test('a weekly limit with a date without a year', () => {
  assert.deepEqual(planLimitOf("You've hit your weekly limit · resets Nov 30, 9am (Europe/Paris)", now),
    { scope: 'all', family: null, until: Date.parse('2026-11-30T08:00:00Z') });
});

test('a time already passed today is tomorrow', () => {
  assert.deepEqual(planLimitOf("You've hit your 5-hour limit · resets 1:30am (UTC)", now),
    { scope: 'all', family: null, until: Date.parse('2026-11-29T01:30:00Z') });
});

test('the legacy wording with an epoch', () => {
  assert.deepEqual(planLimitOf('Claude AI usage limit reached|1764439200', now),
    { scope: 'all', family: null, until: 1764439200000 });
});

test('the refusal wrapped in an API error', () => {
  const text = 'API Error: 429 {"type":"error","error":{"type":"rate_limit_error","message":"You\'ve hit your Opus limit · resets 6:30pm (Europe/Paris)"}}';
  assert.deepEqual(planLimitOf(text, now), { scope: 'model', family: 'opus', until: Date.parse('2026-11-28T17:30:00Z') });
});

test('no readable time: the end is unknown', () => {
  assert.deepEqual(planLimitOf("You've hit your session limit", now), { scope: 'all', family: null, until: null });
  assert.deepEqual(planLimitOf("You've hit your limit · resets soon", now), { scope: 'all', family: null, until: null });
});

test('other shapes: relative, ISO, dated with a year, no zone, invalid zone', () => {
  assert.equal(planLimitOf("You've hit your limit · resets in 2 hours", now).until, now + 2 * H);
  assert.equal(planLimitOf("You've hit your limit · resets in 45 min", now).until, now + 45 * 60_000);
  assert.equal(planLimitOf('Sonnet limit reached, resets 2026-11-29T10:00:00Z', now).until, Date.parse('2026-11-29T10:00:00Z'));
  assert.equal(planLimitOf('Sonnet limit reached', now).family, 'sonnet');
  assert.equal(planLimitOf("You've reached your usage limit · resets at Dec 1, 2026, 7am (Europe/Paris)", now).until,
    Date.parse('2026-12-01T06:00:00Z'));
  assert.equal(planLimitOf("You've hit your limit · resets 6pm", now).until, Date.parse('2026-11-28T18:00:00Z'));
  assert.equal(planLimitOf("You've hit your limit · resets 6pm (Mars/Olympus)", now).until, Date.parse('2026-11-28T18:00:00Z'));
  assert.equal(planLimitOf("You've hit your limit · resets 2:30pm (UTC)", now).until, now, 'within the minute: today');
  assert.equal(planLimitOf("You've hit your limit · resets 12am (UTC)", now).until, Date.parse('2026-11-29T00:00:00Z'));
  assert.equal(planLimitOf("You've hit your limit · resets Nov 28, 2pm (UTC)", now).until, Date.parse('2026-11-28T14:00:00Z'),
    'less than a day in the past: this year');
  assert.equal(planLimitOf("You've hit your limit · resets Jan 2, 9am (UTC)", now).until, Date.parse('2027-01-02T09:00:00Z'));
  assert.deepEqual(planLimitOf("You've hit your Haiku limit", now), { scope: 'model', family: 'haiku', until: null });
});

test('not a plan limit', () => {
  for (const t of ['API Error: 529 Overloaded', "You've hit your monthly spend limit", "You're out of usage credits", 'ECONNRESET', '']) {
    assert.equal(planLimitOf(t, now), null, t);
  }
  assert.equal(planLimitOf(null, now), null);
});

test('the hook trusts Claude Code and blames the pilot model', () => {
  assert.equal(fromHook({ error: 'rate_limit', error_details: "You've hit your Opus limit · resets 6pm (Europe/Paris)" }, now).scope, 'pilot');
  assert.deepEqual(fromHook({ error: 'rate_limit', last_assistant_message: "You've hit your weekly limit" }, now),
    { scope: 'all', family: null, until: null });
  assert.deepEqual(fromHook({ error: 'rate_limit' }, now), { scope: 'all', family: null, until: null });
  assert.equal(fromHook({ error: 'overloaded', error_details: "You've hit your limit" }, now), null);
  assert.equal(fromHook(null, now), null);
});

test('a pause lasts until its end, or 24 h when unknown', () => {
  const since = new Date(now).toISOString();
  const until = now + 2 * H;
  assert.equal(UNKNOWN_PAUSE_MS, 86_400_000);
  assert.equal(pauseActive({ since, until }, now + H), true);
  assert.equal(pauseActive({ since, until }, until), false);
  assert.equal(pauseActive({ since, until, endedAt: since }, now + H), false);
  assert.equal(pauseActive({ since, until: null }, now + 23 * H), true);
  assert.equal(pauseActive({ since, until: null }, now + 24 * H), false);
  assert.equal(pauseActive(null, now), false);
});

test('the first card of a pause is the one that rings', () => {
  const card = { repo: 'phoibe/app', issue: 12 };
  const other = { repo: 'phoibe/site', issue: 3 };
  const limit = { scope: 'model', family: 'fable', until: now + 2 * H };
  const a = claimPause(null, limit, card, now);
  assert.equal(a.first, true);
  assert.equal(a.changed, true);
  assert.deepEqual(a.firstCard, card);
  assert.deepEqual(a.hub, { v: 1, since: new Date(now).toISOString(), until: now + 2 * H, scope: 'model', family: 'fable', first: { key: projectKey(card.repo), issue: 12 } });

  const b = claimPause(a.hub, limit, other, now + 60_000);
  assert.equal(b.first, false);
  assert.equal(b.changed, false);
  assert.deepEqual(b.firstCard, { key: projectKey(card.repo), issue: 12 }, 'another project\'s card, by its key only');
  assert.deepEqual(b.hub, a.hub);

  const c = claimPause(a.hub, { ...limit, until: now + 5 * H }, other, now + 60_000);
  assert.equal(c.first, false);
  assert.equal(c.changed, true);
  assert.equal(c.hub.until, now + 5 * H);
  assert.equal(c.hub.since, a.hub.since);

  const d = claimPause(a.hub, { ...limit, until: now + H }, other, now + 60_000);
  assert.equal(d.changed, false, 'an earlier end does not shorten the pause');
  assert.equal(d.hub.until, now + 2 * H);

  const e = claimPause(a.hub, { scope: 'all', family: null, until: null }, other, now + 60_000);
  assert.equal(e.changed, false);

  const f = claimPause(a.hub, limit, other, now + 3 * H);
  assert.equal(f.first, true);
  assert.deepEqual(f.firstCard, other);
  assert.equal(f.hub.since, new Date(now + 3 * H).toISOString());
});

test('only the matching pause is ended', () => {
  const { hub } = claimPause(null, { scope: 'all', family: null, until: null }, { repo: 'phoibe/app', issue: 1 }, now);
  const wrong = endPause(hub, '2026-01-01T00:00:00.000Z', now + H);
  assert.equal(wrong.changed, false);
  assert.equal(wrong.hub.endedAt, undefined);
  const right = endPause(hub, hub.since, now + H);
  assert.equal(right.changed, true);
  assert.equal(right.hub.endedAt, new Date(now + H).toISOString());
  assert.equal(pauseActive(right.hub, now + H), false);
  assert.equal(endPause(right.hub, hub.since, now + 2 * H).changed, false, 'already ended');
  assert.deepEqual(endPause(null, hub.since, now), { hub: null, changed: false });
});

test('the card note is written once, replaced in place, and read back', () => {
  const body = 'Dernier lancement…\n<!-- factory-alive 2026-11-28T14:00:00Z -->';
  const note = {
    at: '2026-11-28T14:30:00.000Z', stage: 'build', issue: 12, pr: null, scope: 'model', family: 'fable',
    until: Date.parse('2026-11-28T17:00:00Z'), first: true, firstCard: { repo: 'phoibe/app', issue: 12 },
    hubSince: '2026-11-28T14:30:00.000Z',
  };
  const once = markPlanLimit(body, note);
  assert.ok(once.includes(PLAN_LIMIT_NOTE));
  assert.deepEqual(readPlanLimitNote(once), note);
  assert.equal(aliveAt(once), Date.parse('2026-11-28T14:00:00Z'));
  const second = { ...note, stage: 'review<x>-->', first: false, firstCard: null, hubSince: null };
  const twice = markPlanLimit(once, second);
  assert.equal(twice.split(PLAN_LIMIT_NOTE).length, 2);
  assert.ok(!twice.includes('review<x>'), 'angle brackets escaped');
  assert.deepEqual(readPlanLimitNote(twice), second);
  assert.equal(readPlanLimitNote('nothing'), null);
  assert.equal(readPlanLimitNote(`${PLAN_LIMIT_NOTE} {broken -->`), null);
});
