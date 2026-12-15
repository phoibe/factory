// The factory's invisible notes (`<!-- factory-… -->`) steer it: block a card, resume one, skip a step. On a public
// project anyone can write a comment that carries them (issue #339), so only the notes of trusted authors count:
// the owner, the `OWNER` association, a member or collaborator who can write in the project (issue #738: on an
// organisation's project, one who can only read or triage is downgraded to READ_ONLY by writersOnly below before trust
// is looked at), and the factory's own bots (the relay posts as github-actions[bot], the agent as the owner or as
// claude[bot]). Shared by the relay and the panel (copied next to it by SHARED in scripts/stamp-panel.mjs).
const BOTS = ['github-actions[bot]', 'claude[bot]'];
const ROLES = ['OWNER', 'MEMBER', 'COLLABORATOR'];
// An unterminated one is taken out to the end of the text: GitHub hides it all the same, and a reader that looks only
// for its start (`<!-- factory-revert-redo #9`) would still find it.
const NOTE = /<!--\s*factory-[\s\S]*?(?:-->|$)/gi;

export function trustedAuthor(comment, owner) {
  const login = String(comment?.user?.login || '').toLowerCase();
  if (!login) return false;
  if (owner && login === String(owner).toLowerCase()) return true;
  return BOTS.includes(login) || ROLES.includes(comment?.author_association);
}

// An issue the factory may count as one of the project's own cards (issue #732): never one marked `untrusted` by the
// GitHub client, nor one whose author is not trusted. The forms put their label (framing, bug, feature) for any author.
// An object without the `user` key stands for the owner's card, as in trustBodies below.
export function trustedCard(issue, owner) {
  if (!issue || issue.untrusted) return false;
  return !('user' in issue) || trustedAuthor(issue, owner);
}

// Issue #817: whether the person behind a label gesture (or the last one who added a label) may move a card: the owner
// and the factory's bots without a question, anyone else only when GitHub says he can write (`isWriter`, which throws
// when GitHub is down: nobody is trusted by default, the step is replayed).
export async function trustedActor(login, owner, isWriter) {
  const who = String(login || '').toLowerCase();
  if (!who) return false;
  if ((owner && who === String(owner).toLowerCase()) || BOTS.includes(who)) return true;
  return (await isWriter(login)) === true;
}

// Issue #817: a label that unlocks a later step counts only when the last one who added it (its latest `labeled`
// event in the card's events) is trusted; never added in the events read, it does not count.
export async function labelSetByTrusted(events, label, isTrusted) {
  const last = (Array.isArray(events) ? events : []).filter((e) => e?.event === 'labeled' && e.label?.name === label).pop();
  return Boolean(last) && (await isTrusted(last.actor?.login)) === true;
}

// Issue #738: the association given to a member or collaborator GitHub says can only read (or triage) the project.
// No role set contains it, so such an author is an outsider everywhere the factory tells one apart.
export const READ_ONLY = 'READ_ONLY';
const WRITE = ['admin', 'maintain', 'write'];
// GitHub's answer to « what can this person do here? » (collaborators/<login>/permission): only write, maintain or
// admin count, in `permission` or in `role_name` (a custom role built on write says write in `permission`).
export function canWrite(answer) {
  return WRITE.includes(answer?.permission) || WRITE.includes(answer?.role_name);
}

const isBot = (user) => /\[bot\]$/i.test(String(user?.login || '')) || user?.type === 'Bot';
// A member or collaborator whose right to write must be asked: never the owner, nor a bot (they stay as today).
const isCandidate = (v, owner) => v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype
  && typeof v.user?.login === 'string' && v.user.login && ['MEMBER', 'COLLABORATOR'].includes(v.author_association)
  && v.user.login.toLowerCase() !== String(owner || '').toLowerCase() && !isBot(v.user);

function candidates(data, owner, out) {
  if (Array.isArray(data)) { for (const v of data) candidates(v, owner, out); return out; }
  if (!data || typeof data !== 'object' || Object.getPrototypeOf(data) !== Object.prototype) return out;
  if (isCandidate(data, owner)) out.add(data.user.login.toLowerCase());
  for (const v of Object.values(data)) candidates(v, owner, out);
  return out;
}

function downgrade(data, owner, readOnly) {
  if (Array.isArray(data)) {
    let changed = false;
    const out = data.map((v) => { const c = downgrade(v, owner, readOnly); if (c !== v) changed = true; return c; });
    return changed ? out : data;
  }
  if (!data || typeof data !== 'object' || Object.getPrototypeOf(data) !== Object.prototype) return data;
  let out = null;
  if (isCandidate(data, owner) && readOnly.has(data.user.login.toLowerCase())) out = { ...data, author_association: READ_ONLY };
  for (const [k, v] of Object.entries(data)) {
    const c = downgrade(v, owner, readOnly);
    if (c !== v) (out ||= { ...data })[k] = c;
  }
  return out || data;
}

// Issue #738: every author of `data` (walked like trustBodies) who is a member or collaborator is asked once
// (`isWriter(login)`, at most WRITER_QUESTIONS at a time: GitHub refuses bursts); one who cannot write comes back as a
// copy with READ_ONLY as association. Never mutates: the same reference comes back when nothing changed. A rejection of
// `isWriter` is passed on (nobody is trusted by default) and no further question is asked.
export const WRITER_QUESTIONS = 4;
export async function writersOnly(data, owner, isWriter) {
  const logins = [...candidates(data, owner, new Set())];
  if (!logins.length) return data;
  const answers = new Array(logins.length);
  let next = 0;
  const worker = async () => {
    try { while (next < logins.length) { const i = next++; answers[i] = await isWriter(logins[i]); } } catch (e) { next = logins.length; throw e; }
  };
  await Promise.all(Array.from({ length: Math.min(WRITER_QUESTIONS, logins.length) }, worker));
  const readOnly = new Set(logins.filter((_, i) => answers[i] !== true));
  return readOnly.size ? downgrade(data, owner, readOnly) : data;
}

// Taken out until none is left: removing one note must not join the text around it into another.
export function stripNotes(body) {
  let clean = body;
  for (let prev = null; prev !== clean;) { prev = clean; clean = clean.replace(NOTE, ''); }
  return clean;
}

// The comments (or reviews) with the factory notes of untrusted authors taken out; the rest of their text stays.
// Those comments are marked `untrusted`, so that they cannot cancel a note either (see waits.mjs).
export function trustNotes(comments, owner) {
  if (!Array.isArray(comments)) return comments;
  return comments.map((c) => {
    if (!c || trustedAuthor(c, owner)) return c;
    return typeof c.body === 'string' ? { ...c, body: stripNotes(c.body), untrusted: true } : { ...c, untrusted: true };
  });
}

// An issue or a PR as GitHub sends it: an integer number, a title and an author key (null for a deleted account).
// An object without the `user` key is left as is, as if trusted: GitHub's REST answers for an issue or a PR always carry
// it (null for a deleted account, which is cleaned), and older test fixtures with a number and a title but no author
// stand for the owner's own cards.
const isIssueLike = (v) => Number.isInteger(v.number) && typeof v.title === 'string' && 'user' in v;

// Issue #557: on every project (issue #816), an issue or PR opened by an outsider has its factory notes taken out of its
// description and is marked `untrusted` (the relay takes such a request over in a copy). Lists and plain objects are
// walked, so that an issue nested in an event or a search answer is found too. Never mutates: the same reference
// comes back when nothing changed.
export function trustBodies(data, owner) {
  if (Array.isArray(data)) {
    let changed = false;
    const out = data.map((v) => { const c = trustBodies(v, owner); if (c !== v) changed = true; return c; });
    return changed ? out : data;
  }
  if (!data || typeof data !== 'object' || Object.getPrototypeOf(data) !== Object.prototype) return data;
  if (isIssueLike(data)) {
    if (trustedAuthor(data, owner)) return data;
    return typeof data.body === 'string' ? { ...data, body: stripNotes(data.body), untrusted: true } : { ...data, untrusted: true };
  }
  let out = null;
  for (const [k, v] of Object.entries(data)) {
    const c = trustBodies(v, owner);
    if (c !== v) (out ||= { ...data })[k] = c;
  }
  return out || data;
}

// What the panel reads: cleaned when the address is a project's (`/repos/<owner>/<name>…`), whatever its visibility
// (issue #816: a private or internal project trusts the same people as a public one).
export function trustRead(path, data) {
  const m = /\/repos\/([^/?#]+)\/([^/?#]+)/.exec(String(path || ''));
  if (!m) return data;
  return trustBodies(data, m[1]);
}

// An outsider's text the factory copies into a request of its own: no HTML comment at all is left (removed until
// none is left), and an unterminated one is made visible, so that it cannot swallow what the factory writes after.
export function visibleText(text) {
  let clean = String(text ?? '');
  for (let prev = null; prev !== clean;) { prev = clean; clean = clean.replace(/<!--[\s\S]*?-->/g, ''); }
  return clean.replace(/<!--/g, '&lt;!--').trim();
}
