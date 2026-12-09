// Issue #711: the figures of the « Qualité » block (page « Consommation »), week by week, from raw GitHub answers.
// Pure: no DOM, no import of common.mjs, so Node tests load it.
// - Review rounds per delivered request: the end notes `docs/notes/<n>.md` (« Note de fin de demande », #708) of the
//   merged `claude/issue-<n>-…` PRs; a note without a « Relecture » line is one review that asked for nothing (1).
// - Bugs opened: the `factory:bug` issues opened by a member of the project (the roles of scripts/lib/trust.mjs), not
//   set aside (duplicate, obsolete, already done), not an agent idea still to sort.
// - Rules that came back: the marker `<!-- factory-rules-returned n=<N> -->` the hunt writes at the end of its PR
//   summary (agent/stages/audit.md, point 9); a week with no such PR merged is empty, not 0.

export const QUALITY_WEEKS = 8;
export const ENOUGH_WEEKS = 4;

const NOT_REQUESTS = new Set(['hunt', 'review', 'ui', 'stack', 'foundation', 'adoption', 'revision']);
const MEMBERS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
const SET_ASIDE = new Set(['factory:duplicate', 'factory:obsolete', 'factory:already-done']);
const RULES_MARKER = /<!-- factory-rules-returned n=(\d+) -->/;

// The 8 Mondays 00:00 (local time) ending with the current week, newest first. setDate, never 7 × 24 h: a week
// containing a clock change is 167 or 169 hours long.
export function weekStarts(now) {
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return Array.from({ length: QUALITY_WEEKS }, (_, i) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7 * i));
}

// The review rounds an end note records; null when the text is not an end note.
export function noteRounds(text) {
  if (typeof text !== 'string' || !/^# Note de fin de demande\b/m.test(text)) return null;
  const m = text.match(/^- Relecture : (\d+) tour/m);
  return m ? Number(m[1]) : 1;
}

// The requests delivered: merged PRs whose head is `claude/issue-<n>-<suffix>` in this repository; several PRs of one
// issue are one delivery, at the earliest merge.
export function deliveries(pulls, repo) {
  const first = new Map();
  for (const p of pulls || []) {
    if (!p?.merged_at || p.head?.repo?.full_name !== repo) continue;
    const m = /^claude\/issue-(\d+)-(.+)$/.exec(p.head.ref || '');
    if (!m || NOT_REQUESTS.has(m[2])) continue;
    const issue = Number(m[1]);
    const at = new Date(p.merged_at);
    if (Number.isNaN(at.getTime())) continue;
    if (!first.has(issue) || at < first.get(issue)) first.set(issue, at);
  }
  return [...first].map(([issue, at]) => ({ issue, at }));
}

// The count of returned rules of each merged PR carrying the hunt's marker; a PR read twice (the list moved between two
// page reads) counts once.
export function returnedRules(pulls) {
  const out = [];
  const seen = new Set();
  for (const p of pulls || []) {
    if (p?.number != null) {
      if (seen.has(p.number)) continue;
      seen.add(p.number);
    }
    const m = p?.merged_at && typeof p.body === 'string' ? RULES_MARKER.exec(p.body) : null;
    if (m) out.push({ at: new Date(p.merged_at), count: Number(m[1]) });
  }
  return out;
}

const labelNames = (labels) => (labels || []).map((l) => (typeof l === 'string' ? l : l?.name));
// When the bugs that count were opened.
export function bugsOpened(issues) {
  const out = [];
  for (const i of issues || []) {
    if (!i || i.pull_request || !MEMBERS.has(i.author_association)) continue;
    const names = labelNames(i.labels);
    if (!names.includes('factory:bug') || names.some((n) => SET_ASIDE.has(n))) continue;
    if (typeof i.body === 'string' && i.body.includes('<!-- factory-agent -->') && !names.includes('factory:kept')) continue;
    out.push(new Date(i.created_at));
  }
  return out;
}

// The 8 weekly rows for one project or several (figures added up; the mean is over every noted delivery), then their
// total. An empty figure is « pas de mesure »; a week with none of the three (idle) is shown muted.
// A project's `coveredFrom` (a Date, when its closed PRs could not be read back to the window start) is the oldest
// point it was read from: the weeks starting before it (before the latest one, for several projects) are not known, so
// they are left out, never shown as idle; the current week always stays. The total covers only the weeks kept.
export function qualityRows(projects, now) {
  const covered = Math.max(...(projects || []).map((p) => (p?.coveredFrom instanceof Date ? p.coveredFrom.getTime() : -Infinity)), -Infinity);
  const starts = weekStarts(now).filter((s, i) => i === 0 || s.getTime() >= covered);
  const end = new Date(starts[0]); end.setDate(end.getDate() + 7);
  const weekOf = (at) => (at >= starts.at(-1) && at < end ? starts.findIndex((s) => at >= s) : -1);
  const acc = starts.map(() => ({ sum: 0, noted: 0, delivered: 0, bugs: 0, rules: null }));
  for (const p of projects || []) {
    for (const d of p.deliveries || []) {
      const w = weekOf(d.at);
      if (w < 0) continue;
      acc[w].delivered += 1;
      if (typeof d.rounds === 'number') { acc[w].sum += d.rounds; acc[w].noted += 1; }
    }
    for (const at of p.bugs || []) { const w = weekOf(at); if (w >= 0) acc[w].bugs += 1; }
    for (const r of p.rules || []) { const w = weekOf(r.at); if (w >= 0) acc[w].rules = (acc[w].rules ?? 0) + r.count; }
  }
  const rows = starts.map((start, i) => {
    const a = acc[i];
    const row = { start, rounds: a.noted ? a.sum / a.noted : null, bugs: a.delivered || a.bugs ? a.bugs : null, rules: a.rules };
    return { ...row, idle: row.rounds === null && row.bugs === null && row.rules === null };
  });
  // The « 8 semaines » row: the same rule, over the whole window.
  const all = acc.reduce((t, a) => ({ sum: t.sum + a.sum, noted: t.noted + a.noted, delivered: t.delivered + a.delivered, bugs: t.bugs + a.bugs,
    rules: a.rules === null ? t.rules : (t.rules ?? 0) + a.rules }), { sum: 0, noted: 0, delivered: 0, bugs: 0, rules: null });
  return {
    rows,
    total: { rounds: all.noted ? all.sum / all.noted : null, bugs: all.delivered || all.bugs ? all.bugs : null, rules: all.rules },
    delivered: acc.some((a) => a.delivered > 0),
    enough: rows.filter((r) => r.rounds !== null).length >= ENOUGH_WEEKS,
  };
}

// One decimal and a comma: 1,5; a whole number stays whole.
export function fmtRounds(n) {
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1).replace('.', ',');
}
