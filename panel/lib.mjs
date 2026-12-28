import { versionLine, versionOf, versionState } from './changelog.mjs';

// Pure helpers for the panel (tested in test/panel-lib.test.mjs).
export const COLUMNS = [
  { id: 'grilling', title: 'Questions en cours', label: 'factory:grilling', yours: true },
  { id: 'spec', title: 'Spec à valider', label: 'factory:spec-review', yours: true },
  { id: 'queued', title: "File d'attente", label: 'factory:queued' },
  { id: 'building', title: 'En construction', label: 'factory:building' },
  { id: 'visual', title: 'Captures à valider', label: 'factory:visual-review', yours: true },
  { id: 'checks', title: 'Contrôles', label: 'factory:checks' },
  { id: 'acceptance', title: 'Recette', label: 'factory:acceptance', yours: true },
  { id: 'blocked', title: 'Bloqué', label: 'factory:blocked', yours: true },
  { id: 'release', title: 'Mise en production', label: 'factory:production' }, // issue #370: a release request on the board
  { id: 'done', title: 'Terminé' }, // no label: a merged item has left the pipeline, see doneItems
];
const PRIORITY = ['blocked', 'acceptance', 'visual', 'checks', 'spec', 'grilling', 'queued', 'building', 'release'];

// The single board column for an issue or PR, from its labels. Null when it is not a factory item.
export function columnFor(labels) {
  const set = new Set(labels);
  if (set.has('factory:fixing') && !set.has('factory:blocked')) return 'checks'; // issue #811: blocked always wins
  for (const id of PRIORITY) if (set.has(COLUMNS.find((c) => c.id === id).label)) return id;
  return null;
}

// True when the item waits for the owner (and no agent is working on it right now).
export function waitsForOwner(labels) {
  if (labels.includes('factory:running')) return false;
  const col = columnFor(labels);
  return Boolean(col && COLUMNS.find((c) => c.id === col).yours);
}

// Every issue number a pull request body closes (« Closes #1, closes #2 »).
const closedIssues = (body) => [...String(body || '').matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/gi)].map((m) => Number(m[1]));
// The issue a pull request delivers (its first « Closes #n »), or null.
export const deliveredIssue = (pr) => closedIssues(pr?.body)[0] || null;

// A change's title without its leading tags (« [WIP] ») and technical prefix (« feat: », « fix(menu) : ») nor a trailing
// « (#12) »; `fallback` when nothing is left (issue #671; the relay uses this one too).
export const plainTitle = (title, fallback = 'Modification') => String(title || '').replace(/^\s*(?:\[[^\]]*\]\s*)*/, '').replace(/^(?:(?:feat|fix)\s*(?:\([^)]*\))?\s*!?\s*:|(?:feat|fix|chore|docs|refactor|test|perf|style|build|ci|revert)(?:\([^)]*\))?!?:)\s*/i, '').replace(/\s*\(#\d+\)\s*$/, '').trim() || fallback;

// Issue #671: the title the owner reads for a change (a PR): the request it delivers when known (`requestTitle`, his own
// words in French). Else a title written as a commit (« fix(scope): … », English) becomes « Modification n° <n> », and
// any other one (written in French, as AGENT.md asks) is kept without its tags and « (#n) ».
const COMMIT_TITLE = /^\s*(?:\[[^\]]*\]\s*)*(?:feat|fix|chore|docs|refactor|test|perf|style|build|ci|revert)(?:\([^)]*\))?!?:/i;
export const changeTitle = (pr, requestTitle) => requestTitle
  || (COMMIT_TITLE.test(pr?.title || '') ? `Modification n° ${pr.number}` : plainTitle(pr?.title, `Modification n° ${pr?.number}`));
// The same for a list of PRs, each looked up by the request it closes in `requestTitles` (number → title).
export const changeTitles = (prs, requestTitles = new Map()) => (prs || []).map((p) => ({ ...p, title: changeTitle(p, requestTitles.get(deliveredIssue(p))) }));

// An issue whose PR is already open shows only once, on the PR's column.
// Issue #671: a PR card is titled by the request it delivers (the owner's words, in French), else as changeTitle says.
export function boardItems(items) {
  const linked = new Set();
  const requestTitles = new Map();
  for (const it of items) {
    if (!it.pull_request) { requestTitles.set(it.number, it.title); continue; }
    if (columnFor(it.labels) && columnFor(it.labels) !== 'building') for (const n of closedIssues(it.body)) linked.add(n);
  }
  const titled = (it) => (it.pull_request ? changeTitle(it, requestTitles.get(deliveredIssue(it))) : it.title);
  return items
    .map((it) => ({ ...it, title: titled(it), column: columnFor(it.labels) }))
    .filter((it) => it.column && !(linked.has(it.number) && !it.labels.includes('factory:blocked')));
}

// How many finished items the « Terminé » column displays (3 full rows on a desktop grid).
export const DONE_SHOWN = 9;

// The « Terminé » column, from closed pull requests: only the merged ones that close a request
// (feature, bug or project; questions have no PR), most recently merged first.
// Closed without a merge (abandoned) never counts. Each item opens the original request.
// `reason` is null for a delivered request.
// Requests the agent closed by itself (already done, duplicate, obsolete) come from closed issues, with their reason.
export const CLOSE_REASONS = { 'factory:already-done': 'Déjà réglée', 'factory:duplicate': 'En double', 'factory:obsolete': 'Obsolète' };
const reasonOf = (labels) => (labels || []).map((l) => (typeof l === 'string' ? l : l.name)).map((l) => CLOSE_REASONS[l]).find(Boolean) || null;
// Issue #671: a merged card is titled by the request it closes when that request is in `issues`, else as changeTitle says.
export function doneItems(pulls, issues = []) {
  const requestTitles = new Map((issues || []).filter((i) => !i.pull_request).map((i) => [i.number, i.title]));
  const merged = (pulls || [])
    .filter((p) => p.merged_at)
    .flatMap((p) => closedIssues(p.body).map((n) => ({ number: p.number, issue: n, title: changeTitle(p, requestTitles.get(n)), mergedAt: p.merged_at, reason: null, url: String(p.html_url || '').replace(/\/pull\/\d+$/, `/issues/${n}`) })));
  const closedByAgent = (issues || [])
    .filter((i) => !i.pull_request && i.closed_at && reasonOf(i.labels))
    .map((i) => ({ number: i.number, issue: i.number, title: i.title, mergedAt: i.closed_at, reason: reasonOf(i.labels), url: i.html_url }));
  // Issue #370: a finished « Mise en production » request sits in « Terminé » among the other finished items.
  const releases = (issues || [])
    .filter((i) => !i.pull_request && i.closed_at && (i.labels || []).some((l) => (typeof l === 'string' ? l : l.name) === 'factory:production'))
    .map((i) => ({ number: i.number, issue: i.number, title: i.title, mergedAt: i.closed_at, reason: null, release: true, changes: releaseList(i.body), url: i.html_url }));
  return [...merged, ...closedByAgent, ...releases]
    .sort((a, b) => Date.parse(b.mergedAt) - Date.parse(a.mergedAt));
}

// Issue #370: the changes a « Mise en production » request lists in its body (« - Title (#n) »).
// An older request may list a change by its commit-style title: changeTitle names it in French (issue #671).
export const releaseList = (body) => [...String(body || '').matchAll(/^- (.+?) \(#(\d+)\)$/gm)].map((m) => ({ number: Number(m[2]), title: changeTitle({ number: Number(m[2]), title: m[1] }) }));

// Where a « Mise en production » stands and how it ended, read from the relay's hidden note on the request (the latest
// trusted comment that carries one). Falls back to the old « En production ✅ » text for releases made before the note
// existed. Only the factory's own bot or the owner may write it, so a note planted on a public project is ignored.
export function releaseOutcome(comments) {
  for (const c of [...(comments || [])].reverse()) {
    if (!fromOwnerOrFactory(c)) continue;
    const m = /<!-- factory-release (\{.*?\}) -->/.exec(c.body || '');
    if (m) { try { return JSON.parse(m[1]); } catch { /* malformed note: ignore */ } }
  }
  if ((comments || []).some((c) => fromOwnerOrFactory(c) && /En production ✅/.test(c.body || ''))) return { state: 'live', legacy: true };
  return null;
}

// Issue #968: what releaseCheck (changelog.mjs) needs to know of `version` and of the CHANGELOG's `last` one. `cards`:
// the trusted « Mise en production » requests; `comments(n)` and `tagCommit(tag)` read GitHub and throw when it fails.
export async function releaseFacts({ version, last, head, cards, comments, tagCommit }) {
  const of = async (v) => {
    const asked = cards.filter((c) => versionOf(c.body) === v);
    return { tag: await tagCommit(`v${v}`), state: versionState(await Promise.all(asked.map(async (c) => releaseOutcome(await comments(c.number))))) };
  };
  const own = await of(version);
  return { head, ...own, last: !last ? null : last === version ? own : await of(last) };
}

// The items to display (the newest `limit`) and how many older ones stay hidden.
export function doneView(done, limit = DONE_SHOWN) {
  return { shown: done.slice(0, limit), hidden: Math.max(0, done.length - limit) };
}

// Discreet note under the cards: « + 5 plus anciennes non affichées ».
export function olderNote(hidden) {
  if (!hidden) return '';
  return hidden === 1 ? '+ 1 plus ancienne non affichée' : `+ ${hidden} plus anciennes non affichées`;
}

// « il y a 2 h », « hier » or « le 3 nov. » for the finish date of a done item.
export function doneAgo(iso, now = Date.now()) {
  const t = Date.parse(iso);
  const ms = now - t;
  if (!(ms >= 0) || ms < 60_000) return "à l'instant";
  if (ms < 3_600_000) return `il y a ${Math.floor(ms / 60_000)} min`;
  const day = (x) => new Date(x).toDateString();
  if (day(t) === day(now)) return `il y a ${Math.floor(ms / 3_600_000)} h`;
  if (day(t) === day(now - 86_400_000)) return 'hier';
  return `le ${new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}`;
}

export function toggleSkill(config, packId, skillId, on) {
  const next = structuredClone(config);
  next.skills[packId].skills[skillId] = on;
  return next;
}

export function setPath(config, path, value) {
  const next = structuredClone(config);
  const keys = path.split('.');
  let o = next;
  for (const k of keys.slice(0, -1)) o = o[k];
  o[keys.at(-1)] = value;
  return next;
}

// UTF-8 safe base64 for the GitHub Contents API.
export function toBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(bin);
}
export const fromBase64 = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\n/g, '')), (c) => c.charCodeAt(0)));

// The address of a GitHub call made with the owner's token: a path (`/repos/…`) or a full https://api.github.com/
// address. Anything else is refused: the token must never be sent to another site.
const GITHUB_API = 'https://api.github.com';
export function apiUrl(path) {
  const p = String(path ?? '');
  const full = /^\/(?!\/)/.test(p) ? GITHUB_API + p : p;
  let origin = null;
  try { origin = new URL(full).origin; } catch {}
  if (origin !== GITHUB_API || !full.startsWith(`${GITHUB_API}/`)) throw new Error(`Adresse refusée : le jeton GitHub ne part que vers ${GITHUB_API}.`);
  return full;
}

// Issue #738: what trust depends on in an answer (every author's association and every `untrusted` mark), as one
// string. An unchanged answer (304) checked again with other rights differs here, so the screen draws it again.
export function trustMarks(data) {
  const out = [];
  const walk = (v) => {
    if (Array.isArray(v)) { for (const x of v) walk(x); return; }
    if (!v || typeof v !== 'object') return;
    if ('author_association' in v) out.push(v.author_association);
    if (v.untrusted) out.push('!');
    for (const k in v) if (v[k] && typeof v[k] === 'object') walk(v[k]);
  };
  walk(data);
  return out.join(',');
}

// Issue #738: who can write in an organisation's project, asked to GitHub (`ask(repo, login)` → true/false) and kept
// five minutes per project and person, so that rights taken away show within minutes. A personal project asks
// nothing. A failure never trusts and is not kept: the next read asks again. The entry is set before any wait, so two
// reads at the same time share one question.
export const WRITERS_TTL_MS = 5 * 60_000;
export function writerMemo({ ask, now = Date.now, ttlMs = WRITERS_TTL_MS }) {
  const known = new Map();
  return {
    isWriter(repo, login, personal) {
      if (personal === true) return Promise.resolve(true);
      const key = `${repo} ${String(login).toLowerCase()}`;
      const hit = known.get(key);
      if (hit && now() - hit.at <= ttlMs) return hit.ok;
      const entry = { at: now(), ok: null };
      entry.ok = Promise.resolve().then(() => ask(repo, login)).then((yes) => yes === true, () => {
        if (known.get(key) === entry) known.delete(key);
        return false;
      });
      known.set(key, entry);
      return entry.ok;
    },
    clear() { known.clear(); },
  };
}

// Phone link (issue #736, ADR 0055): the dashboard address with a non-secret « this is a phone » mark, never a token,
// and never the page's query either (it could hold one).
export const phoneLink = (pageUrl) => {
  const u = new URL(pageUrl);
  return `${u.origin}${u.pathname}#telephone`;
};
// What the address fragment says: 'phone' for the phone mark, 'old' for a link of the time links carried a token
// (whatever its shape, case or encoding: it is wiped and refused all the same), null otherwise. No token comes out of it.
export const OLD_LINK = 'Ce lien n\'est plus accepté : connectez-vous avec un jeton.';
const TOKENISH = /jeton|lecture|token|github_pat|gh[pousr]_[A-Za-z0-9]{20}/i;
const decoded = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
const tokenish = (s) => TOKENISH.test(s) || TOKENISH.test(decoded(s));
export function linkKind(hash) {
  const h = String(hash ?? '');
  if (h === '#telephone') return 'phone';
  // « #ancien-lien »: what panel/wipe-link.js leaves of an old link, before any module loads.
  return h === '#ancien-lien' || tokenish(h) ? 'old' : null;
}
// The address cleaned (issue #736): every fragment goes (the panel uses none but the phone mark, read once), and so does
// any token in the query (jeton, lecture, token, a github_pat_ value), other settings (?largeur) stay. `wipe`: the
// address bar must be rewritten. A token in the query makes it an old link too.
const QUERY_TOKEN = /^(jeton|lecture|token|access_token)$/i;
export function cleanLink(hash, search) {
  const h = String(hash ?? '');
  const q = String(search ?? '');
  const params = new URLSearchParams(q);
  let old = false;
  for (const [k, v] of [...params]) {
    if (!QUERY_TOKEN.test(k) && !/github_pat|gh[pousr]_[A-Za-z0-9]{20}/i.test(k + v)) continue;
    params.delete(k);
    old = true;
  }
  const left = params.toString();
  const kept = old ? (left ? `?${left}` : '') : q;
  return { kind: old ? 'old' : linkKind(h), search: kept, wipe: h !== '' || kept !== q };
}
// The day as GitHub's token page shows it, so a renewed phone token never takes a name already used.
export const day = (today) => today.toISOString().slice(0, 10);
// GitHub's prefilled form for the panel's token: one year on a computer; on a phone 90 days, under a dated name.
// `name` gives the token another name (a renewed token: GitHub refuses two tokens with the same name). Issue #737: the
// panel's token also reads the chat server's key in the `github-pages` environment and writes its secret.
const PANEL_RIGHTS = 'contents=write&issues=write&pull_requests=write&actions=write&workflows=write&environments=write&secrets=write';
export function tokenCreateUrl(phone, today = new Date(), name = phone ? `factory panneau téléphone ${day(today)}` : 'factory panneau') {
  const term = new URLSearchParams({ name, expires_in: phone ? '90' : '365' });
  return `https://github.com/settings/personal-access-tokens/new?${term}&${PANEL_RIGHTS}`;
}

// Preview link of a PR, from its comments (oldest first): the Vercel bot's latest "[Preview](…)"
// or "[Visit Preview](…)" link, else the factory's « … tester la nouvelle version ici : https://… » message.
// Only trusted authors count: on a public project anyone can comment, and a link planted that way must never
// show up as the project's preview. Trusted = the Vercel bot, the factory's own bot, or someone with write access.
const OWNER_ROLES = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
export const fromOwnerOrFactory = (c) => c?.user?.login === 'github-actions[bot]' || OWNER_ROLES.has(c?.author_association);

export function previewFrom(comments) {
  for (const c of [...(comments || [])].reverse()) {
    const body = c.body || '';
    let m = null;
    if (c.user?.login === 'vercel[bot]') m = /\[(?:Visit )?Preview\]\((https:\/\/[^)\s]+)\)/.exec(body);
    else if (fromOwnerOrFactory(c)) m = /tester la nouvelle version ici : (https:\/\/\S+)/.exec(body);
    if (m) return m[1];
  }
  return null;
}

// Link to the message a card should open on: the latest comment written by a person or by the
// factory's agent (bots such as Vercel or GitHub Actions are skipped). Null when there is none.
export function focusComment(comments) {
  const last = [...(comments || [])].reverse().find((c) => c.user?.type !== 'Bot' && !/\[bot\]$/.test(c.user?.login || ''));
  return last?.html_url || null;
}

// Plain list of the project's open issues (GitHub's default view, no filter).
export const issuesUrl = (repoUrl) => `${repoUrl.replace(/\/+$/, '')}/issues`;

// GitHub's issues page does not list pull requests, so neither does the count next to its link.
export const openIssueCount = (items) => (Array.isArray(items) ? items.filter((i) => !i.pull_request).length : null);
export const issuesLinkText = (count) => (Number.isInteger(count) ? `Voir les demandes sur GitHub (${count})` : 'Voir les demandes sur GitHub');

// The repositories worth checking for a factory.config.json: not archived, and not a template (the factory's
// template holds one too, but it is the model new projects are copied from, not a project).
export const projectCandidates = (repos) => repos.filter((r) => !r.archived && !r.is_template);

// The link to the agent's latest Claude session, from the comment the factory keeps on the card.
export function sessionFrom(comments) {
  const note = (comments || []).find((c) => c.user?.login === 'github-actions[bot]' && (c.body || '').includes('<!-- factory-session -->'));
  return /\((https:\/\/claude\.ai\/[^)\s]+)\)/.exec(note?.body || '')?.[1] || null;
}

// Issue #674: the agent's last sign of life on the card (ms), from the same comment: its factory-alive note
// (agent/scripts/alive.mjs) or the comment's last edit (rewritten at each launch), whichever is later. Null without it.
export function aliveFrom(comments) {
  const note = (comments || []).find((c) => c.user?.login === 'github-actions[bot]' && (c.body || '').includes('<!-- factory-session -->'));
  if (!note) return null;
  const times = [Date.parse(/<!-- factory-alive (\S+) -->/.exec(note.body)?.[1] || ''), Date.parse(note.updated_at || note.created_at || '')].filter(Number.isFinite);
  return times.length ? Math.max(...times) : null;
}

// Issue #770: where the agent stands in its build ({ phase, at } with `at` in ms), from the phase note the agent's
// journal hook writes in the same comment (agent/scripts/alive.mjs). Only the factory's own comment counts; null without it.
const PHASE_NOTE = /<!-- factory-phase (plan|ecriture|relecture|captures) (\S+) -->/;
export function phaseFrom(comments) {
  const note = (comments || []).find((c) => c?.user?.login === 'github-actions[bot]' && String(c.body || '').includes('<!-- factory-session -->'));
  const m = PHASE_NOTE.exec(String(note?.body || ''));
  const at = m ? Date.parse(m[2]) : NaN;
  return m && Number.isFinite(at) ? { phase: m[1], at } : null;
}

// The chat server's address is secret (issue #737): the panel publishes only a template holding « {key} », and the
// address is built with the key read from GitHub (chatServerAddress). The GitHub read token is sent to it, so only a
// Modal address (or a local one, for development and e2e, with or without a 32-hex path) is accepted. Modal may add
// its region to the address (« …-web.us-east.modal.run », issue #642).
export const chatServerUrl = (url) => (/^(https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)?\.modal\.run|http:\/\/localhost:\d+(?:\/[0-9a-f]{32})?)$/.test(String(url || '')) ? url : null);

// The secret address: the template's single « {key} » replaced by the key (32 lowercase hex), then checked like any address.
export const chatServerAddress = (template, key) => {
  if (typeof template !== 'string' || template.split('{key}').length !== 2) return null;
  if (typeof key !== 'string' || !/^[0-9a-f]{32}$/.test(key)) return null;
  return chatServerUrl(template.replace('{key}', key));
};

// Rules saved while someone else changed the file meanwhile: keep their changes and apply only what this
// session changed (compared with `base`, the version it loaded). On the same setting, this session wins.
export function mergeConfig(base, mine, theirs) {
  const plain = (v) => v && typeof v === 'object' && !Array.isArray(v);
  if (!plain(mine) || !plain(base) || !plain(theirs)) return JSON.stringify(mine) === JSON.stringify(base) ? theirs : mine;
  const out = { ...theirs };
  for (const k of new Set([...Object.keys(base), ...Object.keys(mine)])) {
    if (JSON.stringify(mine[k]) === JSON.stringify(base[k])) continue;
    if (!(k in mine)) delete out[k];
    else out[k] = mergeConfig(base[k], mine[k], theirs[k]);
  }
  return out;
}

// What keeps the « Recharger » button of the new-version banner from reloading (issue #572), as the short message
// it shows instead; null when nothing typed or in flight would be lost. Settings first, then the message, then the answer,
// then the unsent messages (issue #580: kept in memory only, a reload would lose them).
export function reloadBlocker({ settings, message, answering, unsent }) {
  if (settings) return 'Enregistrez d\'abord vos réglages, puis rechargez.';
  if (message) return 'Envoyez ou effacez d\'abord votre message, puis rechargez.';
  if (answering) return 'Attendez la fin de la réponse de l\'agent, puis rechargez.';
  if (unsent) return 'Renvoyez ou modifiez d\'abord vos messages non envoyés, puis rechargez.';
  return null;
}

// The browser tab title: « (2) Factory » while cards wait for the owner, plain « Factory » otherwise.
export function tabTitle(count) {
  return count > 0 ? `(${count}) Factory` : 'Factory';
}

// « Idées à trier »: requests the agent proposed by itself (its marker opens the body) that the owner has neither
// kept nor started (no step label yet). Never picked automatically: « Garder » or « Jeter » sorts them.
// The repeated-error hunt is proposed the same way (issue #801).
const IDEA_KINDS = ['factory:feature', 'factory:bug', 'factory:hunt'];
export function ideaItems(items) {
  return (items || [])
    .filter((i) => !i.pull_request && String(i.body || '').includes('<!-- factory-agent -->'))
    .filter((i) => !i.author_association || OWNER_ROLES.has(i.author_association) || /\[bot\]$/.test(i.user?.login || ''))
    .filter((i) => i.labels.some((l) => IDEA_KINDS.includes(l)) && !i.labels.includes('factory:kept'))
    .filter((i) => !columnFor(i.labels) && !i.labels.some((l) => ['factory:running', 'factory:pending', 'factory:close'].includes(l)))
    .sort((a, b) => a.number - b.number);
}

// The ideas the owner just sorted leave the board at the click. `sorting`: number → 'sending' (GitHub has not answered)
// or 'sent' (GitHub agreed). A sent one stays hidden until GitHub's list drops it too (`settled`: those to forget),
// so that a refresh answered before GitHub caught up never brings it back.
export function ideasToShow(ideas, sorting) {
  const listed = new Set(ideas.map((i) => i.number));
  return {
    shown: ideas.filter((i) => !sorting.has(i.number)),
    settled: [...sorting].filter(([n, s]) => s === 'sent' && !listed.has(n)).map(([n]) => n),
  };
}

// The « Mise en production » button of a project whose production waits for the owner (issue #294).
export function releaseButton(pending, running = false) {
  const n = (pending || []).length;
  // Issue #370: only one release at a time — greyed while one is on its way, until the live site is checked.
  if (running) return { text: 'Mise en production', disabled: true, hint: 'Mise en production en cours' };
  if (!n) return { text: 'Mise en production', disabled: true, hint: 'Rien en attente' };
  return { text: `Mise en production (${n})`, disabled: false, hint: `${n} modification${n > 1 ? 's' : ''} en attente` };
}

// Issue #661: the panel's requests carry a hidden marker at the very start of their body (the same values as
// scripts/lib/labels.mjs). An issue created with its label on sends a second `labeled` event, a « skipped » Factory run.
export const PRODUCTION_MARKER = '<!-- factory-production -->';
export const RELEASE_MARKER = '<!-- factory-release -->';

// The factory's hidden notes taken out of a text the panel writes with the owner's token (they would count there):
// the same rule as NOTE in scripts/lib/trust.mjs, an unterminated one going to the end of the text (#732, #813).
const NOTES = /<!--\s*factory-[\s\S]*?(?:-->|$)/gi;
export const withoutNotes = (text) => { let s = String(text ?? ''); for (let prev = null; prev !== s;) { prev = s; s = s.replace(NOTES, ''); } return s; };

// « Mise en production »: the label stays for now, since the projects' relays follow @stable and an older one knows
// the request only by it; it goes once a stable relay reads the marker.
export function productionRequest(pending, version) {
  const list = pending.map((p) => `- ${withoutNotes(p.title).trim()} (#${p.number})`).join('\n');
  const body = `${PRODUCTION_MARKER}\nDemandé depuis le tableau de bord.\n\n${version ? `${versionLine(version)}\n\n` : ''}${list}`;
  return { title: version ? `Mise en production : version ${version}` : 'Mise en production', labels: ['factory:production'], body };
}

// « Déclarer stable »: no label; stable.yml knows the request by its marker and sets factory:release itself.
export const stableRequest = (list) => ({ title: 'Déclarer stable', body: `${RELEASE_MARKER}\nDemandé depuis le tableau.\n\n${withoutNotes(list)}` });

// The project's site address, only when it is a web link: a `javascript:` (or any other) address is no site.
export const siteLink = (...candidates) => candidates.find((u) => typeof u === 'string' && /^https?:\/\//i.test(u.trim()))?.trim() || '';

// The panel's stored keys that belong to the session (tokens, project names, drafts): all of them go at logout, so a
// shared browser keeps no private project name. Only the display preference (« Avancé » opened) and the phone mark
// (`factory.phone`, issue #736: this device is a phone, its next login offers a 90-day token) stay.
const KEPT_KEYS = new Set(['factory.advanced', 'factory.phone']);
export const sessionKeys = (keys) => keys.filter((k) => k.startsWith('factory.') && !KEPT_KEYS.has(k));

// « Déclarer stable »: what main holds that stable does not, without the factory's own automatic commits
// (`chore(factory)…`), which are no change for the owner. Nothing real left → no button.
export const stableView = (cmp) => {
  const changes = (cmp?.commits || []).map((c) => (c?.commit?.message || '').split('\n')[0]).filter((s) => s && !s.startsWith('chore(factory)'));
  // GitHub lists at most 250 commits while ahead_by is the true total: a cut list may hide real changes, so keep the
  // button, without a number (count null) since none would be right.
  const truncated = (cmp?.ahead_by || 0) > (cmp?.commits?.length || 0);
  return { changes, count: truncated ? null : changes.length, hidden: changes.length === 0 && !truncated };
};

// A deployed panel carries its commit sha in meta[name=build]; a local copy keeps the `__BUILD__` placeholder.
export const isDeployed = (build) => /^[0-9a-f]{7,}$/.test(build);

// A file the panel loads at run time, stamped with the build like everything published, so it never mixes two versions.
export const versioned = (url, build) => (isDeployed(build) ? `${url}${url.includes('?') ? '&' : '?'}v=${build}` : url);
