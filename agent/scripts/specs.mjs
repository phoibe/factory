#!/usr/bin/env node
// Archived specs (« specs rangées »): the validated spec of a feature or bug, saved in the project as
// docs/specs/<n>-<slug>.md in the feature's own PR, with a summary docs/specs/README.md rebuilt from the files.
// Usage, from the project's folder:
//   node .factory/scripts/specs.mjs save <n>            save issue <n>'s latest validated spec, rebuild the summary
//   node .factory/scripts/specs.mjs modified <old> <new> mark spec <old> as modified by request <new>
//   node .factory/scripts/specs.mjs index               rebuild the summary from the files
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DIR = 'docs/specs';
const SPEC_MARK = '<!-- factory-spec -->';

export function slug(title) {
  return String(title || '').replace(/œ/g, 'oe').replace(/Œ/g, 'Oe').replace(/æ/g, 'ae').replace(/Æ/g, 'Ae').replace(/ß/g, 'ss').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
}

export function specFileName(n, title) {
  const s = slug(title);
  return s ? `${n}-${s}.md` : `${n}.md`;
}

// The latest comment carrying the spec marker, or null. Given the project's owner, only a trusted author's spec counts:
// on a public project anyone can post the marker (issue #339). Same rule as scripts/lib/trust.mjs, inlined because this
// script is copied alone into each project.
export const trusted = (c, owner) => {
  const login = String(c?.user?.login || '').toLowerCase();
  return Boolean(login) && (login === String(owner).toLowerCase() || ['github-actions[bot]', 'claude[bot]'].includes(login)
    || ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(c?.author_association));
};

// Issue #738: on an organisation's project, a member or collaborator counts only when GitHub says they can write
// (write, maintain, admin); read, triage, none or no answer never do. Same rule as scripts/lib/trust.mjs.
export const READ_ONLY = 'READ_ONLY';
const WRITE_ROLES = ['admin', 'maintain', 'write'];
export const canWrite = (answer) => WRITE_ROLES.includes(answer?.permission) || WRITE_ROLES.includes(answer?.role_name);

// The question « can this person write in the project? », asked of GitHub through `getJson(path)`. Lazy: nothing is read
// before the first question. A personal project (owner of type User) asks nothing: everyone it lists can write. A failed
// read is tried once more right away; if it fails again, the repository counts as an organisation's (its permission
// question is asked) and the person as one who cannot write, for this question only: never trusted by default, never
// kept, so a passing failure does not demote the owner for the whole check. A real answer is kept for this check (one
// script process = one pass): the repository's owner, GitHub's permission, or a 404 (not a collaborator).
const statusOf = (e) => Number(/HTTP (\d{3})/.exec(`${e?.message ?? ''} ${e?.stderr ?? ''}`)?.[1]) || null;
function readTwice(getJson, path) {
  try { return { value: getJson(path) }; } catch { /* asked again below */ }
  try { return { value: getJson(path) }; } catch (e) { return { failed: true, gone: statusOf(e) === 404 }; }
}

export function writerCheck(getJson, repo, { project } = {}) {
  let personal = project === undefined ? null : project?.owner?.type === 'User';
  const answers = new Map();
  return (login) => {
    let mine = personal;
    if (mine === null) {
      const read = readTwice(getJson, `repos/${repo}`);
      mine = !read.failed && read.value?.owner?.type === 'User';
      if (!read.failed || read.gone) personal = mine;
    }
    if (mine) return true;
    const key = String(login).toLowerCase();
    if (!answers.has(key)) {
      const read = readTwice(getJson, `repos/${repo}/collaborators/${encodeURIComponent(login)}/permission`);
      if (read.failed && !read.gone) return false;
      answers.set(key, !read.failed && canWrite(read.value));
    }
    return answers.get(key);
  };
}

const isBotUser = (user) => user?.type === 'Bot' || /\[bot\]$/i.test(String(user?.login || ''));
// An item (or a flat list of them) whose author is a member or collaborator who cannot write comes back as a copy with
// `author_association: READ_ONLY`, so trusted() sees an outsider. The owner, bots and other associations are never asked
// about. Never mutates: the same reference comes back when nothing changed.
export function writersOnly(items, owner, isWriter) {
  if (Array.isArray(items)) {
    let changed = false;
    const out = items.map((v) => { const c = writersOnly(v, owner, isWriter); if (c !== v) changed = true; return c; });
    return changed ? out : items;
  }
  if (!items || typeof items !== 'object') return items;
  const login = String(items.user?.login || '');
  if (!login || !['MEMBER', 'COLLABORATOR'].includes(items.author_association)) return items;
  if (login.toLowerCase() === String(owner).toLowerCase() || isBotUser(items.user)) return items;
  return isWriter(login) ? items : { ...items, author_association: READ_ONLY };
}

export function latestSpec(comments, owner = null) {
  return [...(comments || [])].filter((c) => /^<!-- factory-spec -->\s*$/m.test(String(c.body || '')))
    .filter((c) => owner == null || trusted(c, owner)).at(-1) || null;
}

// The spec's content only: no markers, version heading, signatures, glossary sentence, nor the closing request for
// validation (or the « je lance la construction » sentence) and the prose lines of its paragraph. Works line by line so
// lists, indentation and code blocks are kept as written.
const CLOSING = /(Répondez|Réponds)\s+(«|par\b|ici\b)|Dites « (go|ok)|Je lance la construction sans attendre|(je vous|je te) demande[^.]*valider/i;
const STRUCTURE = /^\s*([-*+>|#]|\d+[.)]|```)/;

export function cleanSpec(body) {
  let text = String(body || '').replace(/\r\n/g, '\n');
  const footer = text.search(/\n---\s*\n_(Généré par|Generated by)/);
  if (footer >= 0) text = text.slice(0, footer);
  let lines = text.replace(/<!--[\s\S]*?-->/g, '').split('\n').map((l) => l.trimEnd())
    .filter((l) => !/^##\s+Spec\s*\(version[^)]*\)/i.test(l))
    .filter((l) => !/^(J['’]ai ajouté au glossaire|Décisions notées)/.test(l));
  // Peel the trailing prose paragraphs while they are the closing request (never a list, heading or code block).
  for (;;) {
    while (lines.length && !lines.at(-1).trim()) lines.pop();
    if (!lines.length || STRUCTURE.test(lines.at(-1))) break;
    let start = lines.length - 1;
    while (start > 0 && lines[start - 1].trim() && !STRUCTURE.test(lines[start - 1])) start--;
    if (!CLOSING.test(lines.slice(start).join(' '))) break;
    lines = lines.slice(0, start);
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\s+$/g, '');
}

const issueUrl = (repo, n) => `https://github.com/${repo}/issues/${n}`;
const modifiedLine = (repo, n) => `> Modifiée par la demande n° [#${n}](${issueUrl(repo, n)})`;

export function renderSpec({ repo, n, title, body, date, modifiedBy = [] }) {
  const head = [`> Demande [#${n}](${issueUrl(repo, n)}) · ${date}`, ...modifiedBy.map((m) => modifiedLine(repo, m))];
  return `# ${n} · ${title}\n\n${head.join('\n>\n')}\n\n${String(body).trim()}\n`;
}

export function parseSpec(text) {
  const t = String(text || '');
  const h = /^# (\d+) · (.+)$/m.exec(t);
  const d = /^> Demande \[#\d+\]\([^)]*\) · (\S+)$/m.exec(t);
  const modifiedBy = [...t.matchAll(/^> Modifiée par la demande n° \[#(\d+)\]/gm)].map((m) => Number(m[1]));
  const phrase = /^\*\*(?:En une phrase|Ce que ça permet)\s*:?\s*\*\*\s*:?\s*(.+)$/im.exec(t);
  const firstPara = t.split(/\n{2,}/).map((p) => p.trim()).find((p) => p && !/^[#>]/.test(p)) || '';
  const summary = (phrase ? phrase[1] : (/^[^\n]*?[.!?](\s|$)/.exec(firstPara)?.[0] || firstPara.split('\n')[0])).trim();
  return { n: h ? Number(h[1]) : null, title: h ? h[2].trim() : '', summary: summary.replace(/\*\*/g, ''), date: d ? d[1] : '', modifiedBy };
}

// Adds « Modifiée par la demande n° <newN> » under the header lines, once; the rest is untouched.
export function addModifiedBy(text, repo, newN) {
  if (parseSpec(text).modifiedBy.includes(Number(newN))) return text;
  const lines = String(text).split('\n');
  let i = lines.findIndex((l) => l.startsWith('> Demande '));
  if (i < 0) throw new Error('en-tête de spec introuvable');
  while (lines[i + 1]?.startsWith('>')) i++;
  lines.splice(i + 1, 0, '>', modifiedLine(repo, newN));
  return lines.join('\n');
}

const capitalize = (s) => String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1);
const cell = (s) => String(s || '').replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');

export function renderIndex(entries, repo = null) {
  const rows = [...entries].sort((a, b) => a.n - b.n).map((e) => {
    const note = e.modifiedBy.length ? ` Modifiée par ${e.modifiedBy.map((m) => (repo ? `[#${m}](${issueUrl(repo, m)})` : `#${m}`)).join(', ')}.` : '';
    return `| ${e.n} | [${cell(e.title)}](${e.file}) | ${cell(capitalize(e.summary))}${note} | ${e.date} |`;
  });
  return ['# Sommaire des specs', '',
    'Chaque spec validée d\'une feature ou d\'un bug, telle qu\'elle a été livrée. Ce sommaire est tenu à jour automatiquement : ne le modifiez pas à la main.',
    '', '| N° | Titre | En une phrase | Date |', '| --- | --- | --- | --- |', ...rows, ''].join('\n');
}

export function writeIndex(dir, repo = null) {
  const folder = join(dir, DIR);
  mkdirSync(folder, { recursive: true });
  const entries = readdirSync(folder).filter((f) => /^\d+(-.*)?\.md$/.test(f))
    .map((file) => ({ file, ...parseSpec(readFileSync(join(folder, file), 'utf8')) })).filter((e) => e.n !== null);
  writeFileSync(join(folder, 'README.md'), renderIndex(entries, repo));
}

const findSpecFile = (dir, n) => {
  const folder = join(dir, DIR);
  return existsSync(folder) ? readdirSync(folder).find((f) => f === `${n}.md` || (f.startsWith(`${n}-`) && f.endsWith('.md'))) || null : null;
};

// A GitHub read through the gh CLI; a stuck call is cut after GH_TIMEOUT_MS (it throws, like GitHub being unreachable).
const GH_TIMEOUT_MS = 30_000;
export function defaultGh(path, { exec = execFileSync } = {}) {
  const get = (p) => JSON.parse(exec('gh', ['api', p], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: GH_TIMEOUT_MS }));
  if (!path.endsWith('/comments')) return get(path);
  const all = [];
  for (let page = 1; ; page++) {
    const batch = get(`${path}?per_page=100&page=${page}`);
    all.push(...batch);
    if (batch.length < 100) return all;
  }
}

// The `gh(args)` style of alive, plan-limit and release as a `getJson(path)` for writerCheck.
export const argsJson = (gh) => (path) => JSON.parse(gh(['api', path]) || 'null');

// `check`: can this person write in the project (issue #738)? A read-only member's spec never counts.
export async function saveSpec({ dir, repo, n, gh = defaultGh, check = writerCheck(defaultGh, repo) }) {
  const issue = await gh(`repos/${repo}/issues/${n}`);
  const owner = repo.split('/')[0];
  const spec = latestSpec(writersOnly(await gh(`repos/${repo}/issues/${n}/comments`), owner, check), owner);
  if (!spec) throw new Error(`la demande #${n} n'a aucune spec validée (commentaire ${SPEC_MARK})`);
  const existing = findSpecFile(dir, n);
  const keep = existing ? parseSpec(readFileSync(join(dir, DIR, existing), 'utf8')).modifiedBy : [];
  const body = cleanSpec(spec.body);
  if (!body) throw new Error(`la spec de la demande #${n} est vide une fois nettoyée : rien n'a été écrit`);
  const file = specFileName(n, issue.title);
  mkdirSync(join(dir, DIR), { recursive: true });
  const text = renderSpec({ repo, n, title: issue.title, body, date: String(spec.created_at).slice(0, 10), modifiedBy: keep });
  if (existing && existing !== file) rmSync(join(dir, DIR, existing)); // the title changed since
  writeFileSync(join(dir, DIR, file), text);
  writeIndex(dir, repo);
  return `${DIR}/${file}`;
}

export async function markModified({ dir, repo, old, by }) {
  const file = findSpecFile(dir, old);
  if (!file) throw new Error(`la demande #${old} n'a pas de spec rangée dans ${DIR}`);
  const path = join(dir, DIR, file);
  writeFileSync(path, addModifiedBy(readFileSync(path, 'utf8'), repo, by));
  writeIndex(dir, repo);
  return `${DIR}/${file}`;
}

export function repoFromRemote(remote) {
  const m = /github\.com[/:]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(remote) || /\/git\/([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(remote);
  if (!m) throw new Error(`dépôt GitHub introuvable dans ${remote}`);
  return m[1];
}

const git = (args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, a, b] = process.argv.slice(2);
  const dir = git(['rev-parse', '--show-toplevel']);
  const num = (x) => { if (!/^\d+$/.test(x || '')) throw new Error('numéro de demande attendu'); return Number(x); };
  try {
    if (cmd === 'save') console.log(`Spec rangée : ${await saveSpec({ dir, repo: repoFromRemote(git(['remote', 'get-url', 'origin'])), n: num(a) })} (sommaire à jour).`);
    else if (cmd === 'modified') console.log(`Renvoi ajouté : ${await markModified({ dir, repo: repoFromRemote(git(['remote', 'get-url', 'origin'])), old: num(a), by: num(b) })}.`);
    else if (cmd === 'index') { writeIndex(dir, repoFromRemote(git(['remote', 'get-url', 'origin']))); console.log(`Sommaire à jour : ${DIR}/README.md.`); }
    else throw new Error('commande attendue : save <n> | modified <ancienne> <nouvelle> | index');
  } catch (e) {
    console.error(`Specs : ${e.message}`);
    process.exit(1);
  }
}
