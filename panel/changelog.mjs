// A project's version number, given by the owner at « Mise en production » (alignment of the followed projects): the changelog's
// unreleased section becomes « [X.Y.Z] - date », and the factory tags that release. Shared by the panel (the field
// of the dialog) and the relay (the cut, the tag, the notes). The number is always given, never deduced.

// Where a versioned changelog lives, in order: the first one found that has an unreleased section is used.
export const CHANGELOG_PATHS = ['docs/CHANGELOG.md', 'CHANGELOG.md'];
const UNRELEASED = /^## \[(Non publié|Unreleased)\][ \t]*$/;
const VERSION_HEAD = /^## \[(\d+\.\d+\.\d+)\]/;
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export const isSemver = (v) => SEMVER.test(String(v || ''));
// Field by field: « 0.10.0 » is above « 0.9.0 », which a string compare reverses.
export function semverGreater(a, b) {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

// Written lines of a piece of changelog: blank lines and HTML comments (a template's placeholder) do not count.
function writtenLines(text) {
  return String(text || '').replace(/<!--[^]*?(?:-->|$)/g, '').split('\n').filter((l) => l.trim()).length;
}

// What the changelog says: null when it has no unreleased section (the project does not version this way).
// `last`: the latest released version (first « ## [a.b.c] » heading), `entries`: written lines under the unreleased section.
export function readChangelog(text) {
  if (typeof text !== 'string') return null;
  const lines = text.split('\n');
  const at = lines.findIndex((l) => UNRELEASED.test(l));
  if (at < 0) return null;
  // Any written line counts (bullet, « ### » subheading, paragraph: Atlas Sud writes paragraphs, #540).
  let end = at + 1;
  while (end < lines.length && !/^## \[/.test(lines[end])) end++;
  const entries = writtenLines(lines.slice(at + 1, end).join('\n'));
  const last = lines.map((l) => VERSION_HEAD.exec(l)?.[1]).find(Boolean) || null;
  return { header: lines[at], last, entries };
}

// Why `version` cannot be released from this changelog, in plain French, or null when it can.
// `already`: the cut was made by an earlier attempt (the latest version IS this one): accepted, nothing to cut again.
// `files`: how many changelog entry files hold an entry (#701): with one, an empty « Non publié » still has something
// to publish.
export function versionProblem(text, version, files = 0) {
  if (!isSemver(version)) return `« ${version} » n'est pas un numéro de version de la forme 1.2.3.`;
  const log = readChangelog(text);
  if (!log) return 'le CHANGELOG n\'a pas de section « Non publié ».';
  if (log.last === version) return null;
  if (log.last && !semverGreater(version, log.last)) return `${version} n'est pas supérieur à la dernière version (${log.last}).`;
  if (!log.entries && !files) return 'la section « Non publié » du CHANGELOG est vide : rien à publier.';
  return null;
}

// The changelog with its unreleased section cut into « ## [X.Y.Z] - date » (a new, empty unreleased section stays on
// top), after gathering the entry `files` into it. Unchanged when that version is already the latest one (an earlier
// attempt cut it).
export function cutVersion(text, version, date, files = []) {
  const log = readChangelog(text);
  if (!log || log.last === version) return text;
  const lines = gatherEntries(text, files).split('\n');
  const at = lines.findIndex((l) => UNRELEASED.test(l));
  lines.splice(at + 1, 0, '', `## [${version}] - ${date}`);
  return lines.join('\n');
}

// Changelog entry files (#701): each request writes its entry in `changelog.d/<issue>.md` beside the CHANGELOG, and
// the release gathers them into the version section. Only a visible `.md` file other than the README counts.
export const entriesDir = (changelogPath) => changelogPath.replace(/CHANGELOG\.md$/, 'changelog.d');
export const isEntryFile = (name) => /\.md$/.test(name) && !name.startsWith('.') && name.toLowerCase() !== 'readme.md';
// By request number, then the unnumbered names in plain string order.
export function sortEntryFiles(names) {
  const num = (n) => (/^\d+\.md$/.test(n) ? Number(n.slice(0, -3)) : null);
  return [...names].sort((a, b) => {
    const x = num(a);
    const y = num(b);
    if (x !== null && y !== null) return x - y;
    if (x !== null) return -1;
    if (y !== null) return 1;
    return a < b ? -1 : a > b ? 1 : 0;
  });
}
export const hasEntry = (text) => writtenLines(text) > 0;

const SUBHEAD = /^### /;
const blank = (l) => !l.trim();
// Drops the blank lines at both ends.
function trimBlank(lines) {
  let a = 0;
  let b = lines.length;
  while (a < b && blank(lines[a])) a++;
  while (b > a && blank(lines[b - 1])) b--;
  return lines.slice(a, b);
}
const FENCE = /^ {0,3}(```|~~~)/;
// An inline code span: a backtick run closed by a run of the same length (its `<!--` is text, not a comment). The
// character before the run is matched (group 1) instead of looked behind: Safari before 16.4 refuses lookbehinds (#741).
const CODE_SPAN = /(^|[^`])(`+)(?!`)[\s\S]*?[^`]\2(?!`)/;
// Whether an HTML comment is still open after `line`, given whether one was open before it. Read left to right:
// outside a comment, a code span that starts before the next `<!--` is skipped; inside one, backticks are plain text.
function commentOpenAfter(line, open) {
  let rest = line;
  for (;;) {
    const i = rest.indexOf(open ? '-->' : '<!--');
    if (i < 0) return open;
    const span = open ? null : CODE_SPAN.exec(rest);
    if (span && span.index + span[1].length < i) {
      rest = rest.slice(span.index + span[0].length);
      continue;
    }
    rest = rest.slice(i + (open ? 3 : 4));
    open = !open;
  }
}
// Lines before the first subheading, then each subheading with its lines (keyed by the trimmed heading). A « ### »
// line inside an HTML comment (a template's placeholder) or a fenced code block is text, not a subheading.
function splitSubheads(lines) {
  const free = [];
  const parts = [];
  let comment = false;
  let fence = false;
  for (const l of lines) {
    if (!comment && !fence && SUBHEAD.test(l)) parts.push({ key: l.trim(), head: l, lines: [] });
    else (parts.length ? parts[parts.length - 1].lines : free).push(l);
    if (fence) fence = !FENCE.test(l);
    else if (!comment && FENCE.test(l)) fence = true;
    else comment = commentOpenAfter(l, comment);
  }
  return { free, parts };
}

// The changelog with the entry files merged into its unreleased section: lines without subheading first, then the
// section's own subheadings (their entries first, the files' appended), then the files' new subheadings. Entry text is
// copied verbatim. `text` itself when there is no file or no unreleased section.
export function gatherEntries(text, files) {
  if (!files?.length || !readChangelog(text)) return text;
  const lines = text.split('\n');
  const at = lines.findIndex((l) => UNRELEASED.test(l));
  let end = at + 1;
  while (end < lines.length && !/^## \[/.test(lines[end])) end++;
  const own = splitSubheads(lines.slice(at + 1, end));
  const free = [trimBlank(own.free).join('\n')];
  const chunks = new Map(); // heading key → chunks of the files, in file order
  const fresh = []; // headings the section does not have, in order of first appearance
  const ownKeys = new Set(own.parts.map((p) => p.key));
  const byName = new Map(files.map((f) => [f.name, f]));
  for (const name of sortEntryFiles(files.map((f) => f.name))) {
    const split = splitSubheads(String(byName.get(name).text || '').split('\n'));
    free.push(trimBlank(split.free).join('\n'));
    for (const p of split.parts) {
      const chunk = trimBlank(p.lines).join('\n');
      if (!chunk) continue;
      if (!chunks.has(p.key)) {
        chunks.set(p.key, []);
        if (!ownKeys.has(p.key)) fresh.push(p.key);
      }
      chunks.get(p.key).push(chunk);
    }
  }
  const blocks = [free.filter(Boolean).join('\n')];
  const served = new Set();
  for (const p of own.parts) {
    const block = trimBlank([p.head, ...p.lines]).join('\n');
    const extra = served.has(p.key) ? [] : chunks.get(p.key) || [];
    served.add(p.key);
    blocks.push([block, ...extra].join('\n'));
  }
  for (const key of fresh) blocks.push(`${key}\n\n${chunks.get(key).join('\n')}`);
  const body = blocks.filter(Boolean);
  const rebuilt = body.length ? ['', body.join('\n\n'), ''] : [''];
  return [...lines.slice(0, at + 1), ...rebuilt, ...lines.slice(end)].join('\n');
}

// The body of the « [X.Y.Z] » section (its heading excluded, up to the next one), for the release notes.
export function sectionOf(text, version) {
  const lines = String(text || '').split('\n');
  const at = lines.findIndex((l) => l.startsWith(`## [${version}]`));
  if (at < 0) return '';
  const out = [];
  for (let i = at + 1; i < lines.length && !/^## \[/.test(lines[i]); i++) out.push(lines[i]);
  return out.join('\n').trim();
}

// The version line of a « Mise en production » request (the panel writes it, the relay reads it).
export const versionLine = (v) => `Version : ${v}`;
export const versionOf = (body) => /^Version : (\S+)\s*$/m.exec(String(body || ''))?.[1] || null;
