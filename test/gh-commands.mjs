// The `gh api` commands written in the agent's instructions (agent/AGENT.md, agent/stages/*.md), read the way gh reads
// them: used by the tests that check what these commands may return to the agent. Not a test file itself.
// AGENT_DIR: another copy of agent/ (to replay a past version of the instructions).
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const agentDir = process.env.AGENT_DIR || join(ROOT, 'agent');

export const instructionFiles = () => [join(agentDir, 'AGENT.md'),
  ...readdirSync(join(agentDir, 'stages')).filter((f) => f.endsWith('.md')).sort().map((f) => join(agentDir, 'stages', f))];

const VALUE_FLAGS = new Set(['-H', '--header', '--jq', '-q', '-f', '-F', '--field', '--raw-field', '-X', '--method', '--input',
  '-t', '--template', '--cache', '-p', '--preview', '--hostname']);
const FIELD_FLAGS = ['-f', '-F', '--field', '--raw-field', '--input'];
const unquote = (t) => t.replace(/^(['"])([\s\S]*)\1$/, '$2');

// One command: its path (`R/issues?state=open…`), whether it writes, its --jq filter and its flags.
export function parseGhApi(command) {
  const words = [...command.replace(/\s+/g, ' ').matchAll(/(?:'[^']*'|"[^"]*"|[^\s'"])+/g)].map((m) => m[0]).slice(2);
  const flags = {};
  let path = null;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (/^(\||>|&&|;|\|\|)/.test(w)) break; // what follows a pipe is another command
    if (VALUE_FLAGS.has(w)) { (flags[w] ||= []).push(unquote(words[++i] ?? '')); continue; }
    if (w.startsWith('-')) { flags[w] = true; continue; }
    path ??= unquote(w);
  }
  const method = String((flags['-X'] || flags['--method'] || [])[0] || '').toUpperCase();
  const writes = method ? method !== 'GET' : FIELD_FLAGS.some((f) => flags[f]);
  const jq = [...(flags['--jq'] || []), ...(flags['-q'] || [])].join(' ');
  const [endpoint = '', query = ''] = String(path || '').split('?');
  return { path, endpoint, query, writes, jq, paginate: Boolean(flags['--paginate']), flags };
}

// Every `gh api …` written between backticks, with its file (relative to the repository) and line. Only commands on a
// real path (`R/…`, `repos/…`) count: « ni `gh api …/issues` » is a sentence, not a command.
export function instructionCommands() {
  const out = [];
  for (const file of instructionFiles()) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/`(gh api\b[^`]*)`/g)) {
      const cmd = parseGhApi(m[1]);
      if (!/^(R|repos)\//.test(cmd.endpoint)) continue;
      const line = text.slice(0, m.index).split('\n').length;
      out.push({ ...cmd, text: m[1].replace(/\s+/g, ' '), where: `${relative(process.env.AGENT_DIR ? join(agentDir, '..') : ROOT, file)}:${line}` });
    }
  }
  return out;
}

const segments = (endpoint) => endpoint.split('/');
// A list of GitHub items: GitHub answers 30 of them unless asked for more, page by page.
const LISTS = new Set(['issues', 'pulls', 'comments', 'commits', 'files', 'events', 'reviews', 'labels', 'runs', 'jobs',
  'check-runs', 'deployments', 'statuses', 'timeline']);
export const isList = (endpoint) => LISTS.has(segments(endpoint).at(-1));
// A listing of issues (`…/issues`) or of PRs (`…/pulls`) of a repository.
export const listingOf = (endpoint) => (/^(R|repos\/[^/]+(\/[^/]+)?)\/(issues|pulls)$/.exec(endpoint) || [])[3] || null;
// One issue or one PR (`R/issues/<n>`, `repos/<repo>/pulls/<n>`).
export const oneItem = (endpoint) => /^(R|repos\/[^/]+(\/[^/]+)?)\/(issues|pulls)\/[^/]+$/.test(endpoint)
  && !/^(comments|events)$/.test(segments(endpoint).at(-1));
