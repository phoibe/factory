// Part of the relay engine (scripts/relay.mjs): the factory-wide pause on Claude's plan limit (issue #633, docs/adr/0030).
// A card whose agent Claude refused is set aside (« bloquée », its launch saved with a `planLimit` field, see
// panel/relaunch.mjs), the owner is told once, and no automatic launch starts while the pause lasts.
// Its functions reach the other parts through the shared context `ctx` built by createRelay.
import { L, SESSION_MARKER } from '../lib/labels.mjs';
import { readRelaunch, writeRelaunch } from '../lib/relaunch.mjs';
import { resolveModels } from '../lib/models.mjs';
import { trustedAuthor } from '../lib/trust.mjs';
import { rolesUsing, planLimitMessage, otherCardMessage } from '../lib/plan-limit-text.mjs';
import { pauseActive, readPlanLimitNote, firstCardFor, UNKNOWN_PAUSE_MS } from '../../agent/scripts/plan-limit.mjs';
import { say, names } from './shared.mjs';

// The hub every project's relay reads (only the agent writes it): phoibe/factory, branch claude/factory-pause.
export const PAUSE_HUB_PATH = '/repos/phoibe/factory/contents/pause.json?ref=claude/factory-pause';
const SETTINGS_PATH = '/repos/phoibe/factory/contents/settings.json?ref=factory-runners';

const readJson = async (gh, path) => {
  const file = await gh.request('GET', path);
  return file?.content ? JSON.parse(Buffer.from(file.content, 'base64').toString('utf8')) : null;
};
// Whether a moment (ISO) comes at or after `t` (ms; null: no bound): a refusal in the same instant as the owner's
// answer belongs to the new pause.
const after = (at, t) => t == null || Date.parse(at) >= t;
// When a hub's pause that no longer holds ended (ms): its `endedAt`, else its end time, else the 24 h cap.
const hubEnd = (hub) => (hub.endedAt ? Date.parse(hub.endedAt) : hub.until ?? Date.parse(hub.since) + UNKNOWN_PAUSE_MS);

export function pausePart(ctx) {
  const { gh, repo, now, log } = ctx;
  const lockStart = (...a) => ctx.lockStart(...a);
  const copyOnPr = (...a) => ctx.copyOnPr(...a);
  ctx.pauseEndedAt = null; // set when the owner's answer on a set-aside card ended the pause during this relay run

  // Read once per relay run; any failure (404, 403, no network, bad JSON) reads as no hub.
  let hubRead = null;
  function readHub() {
    hubRead ||= readJson(gh, PAUSE_HUB_PATH).then((h) => (h && typeof h.since === 'string' ? h : null)).catch((e) => {
      log(`plan limit hub not read (${String(e?.message || e).slice(0, 80)})`);
      return null;
    });
    return hubRead;
  }

  // The cards of this project set aside by a limit that still holds (not a held fix: it was not stopped by the limit).
  async function setAsideCards(except = null) {
    const t = now();
    return ((await gh.listIssues({ labels: L.relaunch })) || [])
      .filter((i) => !i.pull_request && i.number !== except)
      .map((item) => ({ item, saved: readRelaunch(item.body) }))
      .filter(({ saved }) => saved?.planLimit && !saved.of && !saved.planLimit.held
        && pauseActive({ since: saved.planLimit.at, until: saved.planLimit.until ?? null }, t)
        && after(saved.planLimit.at, ctx.pauseEndedAt));
  }

  // The pause: the hub's when it is active and began after the owner last ended a pause in this run, else this
  // project's own set-aside cards (the hub may be unreadable). `except`: a card left out (its own new refusal).
  // A hub read and over (ended by the owner's answer in any project, its end time or the 24 h cap) ends the pause for
  // the whole factory: only the cards set aside since its end (a new limit the agent could not record) still count.
  async function planPause({ except = null } = {}) {
    const hub = await readHub();
    const hubActive = hub && pauseActive(hub, now());
    if (hubActive && after(hub.since, ctx.pauseEndedAt)) return { active: true, until: hub.until ?? null, hub, first: firstCardFor(hub.first, repo) };
    const over = hub && !hubActive ? hubEnd(hub) : null;
    const local = (await setAsideCards(except)).filter(({ saved }) => after(saved.planLimit.at, over));
    if (!local.length) return { active: false, until: null, hub, first: null };
    const untils = local.map(({ saved }) => saved.planLimit.until ?? null);
    const until = untils.includes(null) ? null : Math.max(...untils);
    const firstOne = local.find(({ saved }) => saved.planLimit.first) || local[0];
    return { active: true, until, hub, first: firstOne.saved.planLimit.firstCard || { repo, issue: firstOne.item.number } };
  }

  async function rolesNow(family) {
    let settings = null;
    try { settings = await readJson(gh, SETTINGS_PATH); } catch (e) { log(`models settings not read (${String(e?.message || e).slice(0, 80)})`); }
    return rolesUsing(family, resolveModels(settings));
  }

  // Sets card `card` aside for the limit of `note`, with `launch` saved to start again. Idempotent on the note's `at`.
  async function setAside(card, note, launch = { stage: note.stage, issue: note.issue, pr: note.pr, extra: { relaunch: true } }) {
    const item = await gh.getIssue(card);
    if (!item) return false;
    const existing = readRelaunch(item.body);
    if (existing?.planLimit?.at === note.at && !existing.planLimit.held) return false;
    const labels = names(item.labels);
    const planLimit = { at: note.at, scope: note.scope, family: note.family ?? null, until: note.until ?? null, first: Boolean(note.first), firstCard: note.firstCard || null };
    const since = Number.isFinite(Date.parse(note.at)) ? Date.parse(note.at) : now();
    const { stage, issue = null, pr = null, extra = {}, then, owner } = launch;
    const state = {
      stage, issue, pr, extra: { ...extra, planLimit: note.hubSince || note.at },
      ...(then ? { then } : {}), ...(owner ? { owner: true } : {}),
      since, next: planLimit.until,
      ...(labels.includes(L.building) && !labels.includes(L.project) ? { place: true } : {}),
      planLimit,
    };
    await gh.updateIssue(card, { body: writeRelaunch(item.body, state) });
    if (pr && pr !== card) await copyOnPr(pr, card, state);
    for (const n of new Set([card, pr].filter(Boolean))) {
      const live = n === card ? labels : names((await gh.getIssue(n))?.labels);
      for (const l of [L.running, L.pending]) if (live.includes(l)) await gh.removeLabel(n, l);
      // A first card already blocked (refused again after the owner's answer): blocked anew, so that its alert rings
      // for this new pause (one alert per « blocked » event, see notifyWaiting).
      if (n === card && planLimit.first && live.includes(L.blocked)) await gh.removeLabel(n, L.blocked);
      await gh.addLabels(n, n === card ? [L.relaunch, L.blocked] : [L.relaunch]);
    }
    const text = planLimit.first
      ? planLimitMessage({ scope: planLimit.scope, family: planLimit.family, until: planLimit.until, roles: await rolesNow(planLimit.family), now: now(), timeZone: 'Europe/Paris' })
      : otherCardMessage({ firstCard: planLimit.firstCard, repo });
    await gh.comment(card, say(text));
    log(`plan limit: #${card} (${stage}) set aside${planLimit.first ? ', owner told' : ''}`);
    return true;
  }

  // The agent stopped on the limit leaves a note on its trusted « Dernier lancement » comment (agent/scripts/plan-limit.mjs).
  // Only a note of the current lock counts: an older one belongs to a run that has since been started again.
  async function setAsideIfNoted(n) {
    const owner = String(repo || '').split('/')[0];
    const mine = ((await gh.listComments(n)) || []).find((c) => (c.body || '').includes(SESSION_MARKER) && trustedAuthor(c, owner));
    const note = readPlanLimitNote(mine?.body);
    if (!note?.at || !Number.isFinite(Date.parse(note.at))) return false;
    const start = await lockStart(n);
    if (start !== null && Date.parse(note.at) < start) return false;
    const card = note.issue || note.pr || n;
    // The agent could not record the pause in the hub (no `hubSince`): it believed itself first because it found no
    // pause. This project's own pause decides instead, so that it alerts once (the rule setAsideRefused follows).
    // A pause whose first card is this one (the write landed although gh reported a failure) keeps it first.
    const pause = note.first && !note.hubSince ? await planPause({ except: card }) : null;
    const itself = pause?.first && pause.first.repo === repo && pause.first.issue === card;
    await setAside(card, pause?.active && !itself ? { ...note, first: false, firstCard: pause.first } : note);
    return true;
  }

  // An automatic launch asked for during the pause: saved, started once the pause is over. No message.
  async function holdForPause(launch, pause) {
    const card = launch.issue || launch.pr;
    const item = await gh.getIssue(card);
    const existing = readRelaunch(item?.body);
    if (existing && !existing.of && !existing.planLimit?.held) {
      log(`plan limit pause: #${card} already has a saved launch (${existing.stage}), kept`);
      return;
    }
    const until = pause.until ?? null;
    const { stage, issue = null, pr = null, extra = {}, then } = launch;
    const state = { stage, issue, pr, extra, ...(then ? { then } : {}), since: now(), next: until, planLimit: { at: new Date(now()).toISOString(), held: true, until, first: false } };
    await gh.updateIssue(card, { body: writeRelaunch(item?.body, state) });
    if (pr && pr !== card) await copyOnPr(pr, card, state);
    for (const n of new Set([card, pr].filter(Boolean))) await gh.addLabels(n, [L.relaunch]);
    log(`plan limit pause: launch of #${card} (${stage}) held until the pause is over`);
  }

  return { readHub, setAsideCards, planPause, rolesNow, setAside, setAsideIfNoted, holdForPause };
}
