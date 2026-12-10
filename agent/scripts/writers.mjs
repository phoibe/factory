#!/usr/bin/env node
// Issue #738: the filter the agent's issue lists are piped into. On an organisation's project, a member or collaborator
// counts only when GitHub says they can write (write, maintain, admin): the lines of people who can only read are taken
// out. A personal project asks nothing. Usage, from the project's folder:
//   gh api --paginate "R/issues?…" --jq '.[] | select(<TRUSTED>) | "\(.user.login) #\(.number) \(.title)" | gsub("[\r\n\u2028\u2029]"; " ")' | node .factory/scripts/writers.mjs [--repo owner/name]
// Each line is « <login> <rest> »; only <rest> is printed, for the owner, the factory's bots and the people who can
// write. It reads no thread. Copied into each project by scripts/sync.mjs.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { repoFromRemote, writerCheck } from './specs.mjs';

const USAGE = `… --jq '… "\\(.user.login) …"' | node .factory/scripts/writers.mjs [--repo owner/name]`;
const BOTS = ['github-actions[bot]', 'claude[bot]'];
// Only « \n » separates the lines read; any other line break left in a kept line (a title's carriage return, Unicode line
// or paragraph separator) becomes a space, so it can never show a second line made to look like someone else's.
const BREAKS = /[\r\u2028\u2029]/g;
const defaultGh = (path) => JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] }));
const defaultRemote = () => execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();

export function main(args, { stdin = '', gh = defaultGh, remote = defaultRemote } = {}) {
  const rest = [...args];
  const flag = rest.indexOf('--repo');
  const given = flag >= 0 ? rest.splice(flag, 2)[1] : null;
  if (rest.length || (flag >= 0 && !/^[^/\s]+\/[^/\s]+$/.test(given || ''))) {
    return { code: 1, out: '', err: `Auteurs : arguments incorrects. Usage : ${USAGE}` };
  }
  let repo;
  try {
    repo = given || repoFromRemote(remote());
  } catch {
    return { code: 1, out: '', err: `Auteurs : dépôt introuvable. Lance-le depuis le dossier du projet, ou ajoute --repo owner/name. Usage : ${USAGE}` };
  }
  const owner = repo.split('/')[0].toLowerCase();
  const check = writerCheck(gh, repo);
  const kept = [];
  for (const line of String(stdin).split(/\r?\n/)) {
    if (!line.trim()) continue;
    const at = line.indexOf(' ');
    const login = at < 0 ? line : line.slice(0, at);
    const lower = login.toLowerCase();
    if (lower === owner || BOTS.includes(lower) || check(login)) kept.push(at < 0 ? '' : line.slice(at + 1).replace(BREAKS, ' '));
  }
  return { code: 0, out: kept.length ? `${kept.join('\n')}\n` : '', err: '' };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let stdin = '';
  try { stdin = readFileSync(0, 'utf8'); } catch { stdin = ''; }
  const { code, out, err } = main(process.argv.slice(2), { stdin });
  if (out) process.stdout.write(out);
  if (err) process.stderr.write(`${err}\n`);
  process.exitCode = code;
}
