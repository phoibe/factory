#!/usr/bin/env node
// The nightly vulnerability watch (workflow vulns.yml, issue #904, GLOSSARY « Veille de nuit des failles »). It replaces
// the « audit » check of every PR: a vulnerability published one morning no longer turns the cards in progress red.
// With the owner's key (secret FACTORY_RUNNERS_TOKEN, as scripts/runners.mjs), for each factory project: GitHub's
// alerts on vulnerable libraries are switched on, their high and critical ones in the libraries shipped in the app are
// read, and one idea « Sécurité : … » groups them (« Idées à trier »: it starts only with « Garder »). The alerts it
// names are kept in its hidden note: while it waits it is completed, and an alert of an idea already discarded or kept
// is never asked again. GitHub not answering for a project: nothing is written there, the next night tries again.
import { fileURLToPath } from 'node:url';
import { github } from './lib/github.mjs';
import { repoKey } from './lib/runners.mjs';
import { keyClient } from './runners.mjs';
import { L, AGENT_MARKER } from './lib/labels.mjs';
import { trustedAuthor } from './lib/trust.mjs';
import { isRateLimited } from './lib/ratelimit.mjs';
import { plainField } from './relay/shared.mjs';

export const VULNS_NOTE = '<!-- factory-vulns';
const SEVERITY = { high: 'élevée', critical: 'critique' };
// The factory is public: its logs are too. A project is named by its hash only, an error by its HTTP status only.
const status = (e) => (isRateLimited(e) ? 'rate-limit' : /-> (\d{3})/.exec(String(e?.message || e))?.[1] || 'network');
const idsOf = (body) => (new RegExp(`${VULNS_NOTE}([^>]*)-->`).exec(String(body || ''))?.[1] || '').split(/\s+/).filter((x) => /^GHSA-[\w-]+$/.test(x));

function ideaBody(alerts, ids) {
  const lines = alerts.map((a) => {
    const fixed = a.security_vulnerability?.first_patched_version?.identifier;
    const what = [plainField(a.dependency?.package?.name), `faille ${SEVERITY[a.security_advisory?.severity] || 'élevée'}`,
      fixed ? `corrigée en version ${plainField(fixed)}` : 'pas encore de correction'].join(' · ');
    const summary = plainField(a.security_advisory?.summary);
    return `- ${what}${summary ? ` : ${summary}` : ''} ([${plainField(a.security_advisory?.ghsa_id)}](${plainField(a.html_url)}))`;
  });
  return [AGENT_MARKER,
    'La veille de nuit a trouvé des bibliothèques livrées dans l\'appli qui ont une faille connue grave :', '', ...lines, '',
    'Gardez-la pour que la factory mette ces bibliothèques à jour.', '', `${VULNS_NOTE} ${ids.join(' ')} -->`].join('\n');
}

// One project. Returns 'opened', 'updated', 'nothing', 'skipped' (not a factory project) or 'unread'.
async function checkOne(gh, repo, owner, log, tag) {
  const r = `/repos/${repo}`;
  if (!(await gh.request('GET', `${r}/contents/factory.config.json`))) return 'skipped';
  // Switching on needs the key's Administration write: refused, the owner switches them on in one click (docs).
  await gh.request('PUT', `${r}/vulnerability-alerts`).catch((e) => { if (isRateLimited(e)) throw e; log(`${tag}: alerts not switched on (${status(e)})`); });
  let alerts, issues;
  try {
    alerts = await gh.paginate(`${r}/dependabot/alerts?state=open&severity=high,critical&scope=runtime&per_page=100`);
    issues = await gh.paginate(`${r}/issues?state=all&creator=${encodeURIComponent(owner)}&per_page=100`);
  } catch (e) {
    if (isRateLimited(e)) throw e;
    log(`${tag}: not read (${status(e)}), nothing written`);
    return 'unread';
  }
  const ours = issues.filter((i) => !i.pull_request && trustedAuthor(i, owner) && String(i.body || '').includes(VULNS_NOTE));
  // Still waiting in « Idées à trier »: open, and no factory label but its kind. Kept, started by a message (a step
  // label), running or being closed: never rewritten, a new alert gets a new idea.
  const waiting = ours.find((i) => i.state === 'open' && (i.labels || []).every((l) => !String(l.name ?? l).startsWith('factory:') || (l.name ?? l) === L.feature));
  const known = new Set(ours.filter((i) => i !== waiting).flatMap((i) => idsOf(i.body)));
  const mine = new Set(idsOf(waiting?.body));
  const seen = new Set();
  const listed = alerts.filter((a) => {
    const id = a.security_advisory?.ghsa_id;
    const key = `${id} ${a.dependency?.package?.name}`;
    if (!id || known.has(id) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (!listed.some((a) => !mine.has(a.security_advisory.ghsa_id))) return 'nothing';
  const ids = [...new Set([...mine, ...listed.map((a) => a.security_advisory.ghsa_id)])];
  const names = new Set(listed.map((a) => a.dependency?.package?.name));
  const title = `Sécurité : ${names.size} bibliothèque${names.size > 1 ? 's' : ''} vulnérable${names.size > 1 ? 's' : ''}`;
  if (waiting) {
    await gh.request('PATCH', `${r}/issues/${waiting.number}`, { title, body: ideaBody(listed, ids) });
    return 'updated';
  }
  await gh.request('POST', `${r}/issues`, { title, body: ideaBody(listed, ids), labels: [L.feature] });
  return 'opened';
}

// `keyApi`: { repos() } of keyClient; `clientFor(fullName)`: a GitHub client of that project (request, paginate).
export async function checkVulns({ keyApi, clientFor, log = console.log }) {
  const out = { opened: 0, updated: 0, unread: 0 };
  const listed = await keyApi.repos();
  if (!listed.ok) { log(`key refused or GitHub did not answer (${listed.status}): nothing checked tonight`); return out; }
  for (const repo of listed.repos) {
    const tag = await repoKey(String(repo.id));
    // One project failing (GitHub down, a write refused) never stops the others: it is tried again the next night.
    const result = await checkOne(clientFor(repo.full_name), repo.full_name, repo.owner?.login || repo.full_name.split('/')[0], log, tag)
      .catch((e) => { if (isRateLimited(e)) throw e; log(`${tag}: stopped (${status(e)})`); return 'unread'; });
    if (result in out) out[result]++;
    if (result !== 'skipped') log(`${tag}: ${result}`);
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const key = (process.env.FACTORY_RUNNERS_TOKEN || '').trim();
  if (!key) console.log('no FACTORY_RUNNERS_TOKEN: no project checked');
  else {
    checkVulns({ keyApi: keyClient(key), clientFor: (repo) => github({ token: key, repo }) })
      .then((o) => console.log(`opened: ${o.opened}; updated: ${o.updated}; unread: ${o.unread}`))
      .catch((e) => { console.error(`watch stopped (${status(e)})`); process.exit(1); });
  }
}
