// The two families of jobs of a workflow (issue #734, ADR 0048).
// - Key jobs hold a key of the factory (a secret) or a right to change the project (any `: write` permission, or no
//   permissions block at all, which inherits the caller's). They run on the key runners (KEYS_VAR, a second account
//   of the dev server that never runs a project's code), else on GitHub's machines: nowhere else.
// - Code jobs run a project's code (the checks, the opening of a site in a browser). They run on the code runners
//   (CODE_VAR), never on the key runners, and never hold a key.
// - The deploy job (issue #868) runs the project's « Déployer » command, whose credentials live in the project's own
//   deploy account of the dev server: it runs on that account's runner only (DEPLOY_VAR, else GitHub's machines for a
//   project that is not on the server), and no other job ever asks for that runner.
// The guard reads the workflow text itself, as test/relay-workflow.test.mjs does: no YAML library.

export const CODE_VAR = 'FACTORY_RUNS_ON';
export const KEYS_VAR = 'FACTORY_RUNS_ON_KEYS';
export const DEPLOY_VAR = 'FACTORY_RUNS_ON_DEPLOY';
// The only runs-on form allowed for the deploy job.
export const DEPLOY_RUNS_ON = `\${{ vars.${DEPLOY_VAR} && fromJSON(vars.${DEPLOY_VAR}) || 'ubuntu-24.04' }}`;

const HOSTED = ['ubuntu-24.04', 'ubuntu-latest'];
// The only runs-on forms allowed for a key job: a GitHub image, or the key runners with a GitHub image as fallback.
const KEY_RUNS_ON = new Set([
  ...HOSTED,
  ...HOSTED.map((image) => `\${{ vars.${KEYS_VAR} && fromJSON(vars.${KEYS_VAR}) || '${image}' }}`),
]);

/** Plain scalar of a YAML value: without a trailing comment or surrounding quotes. */
const scalar = (value) => {
  const v = value.replace(/\s+#.*$/, '').trim();
  return /^(['"])(.*)\1$/.exec(v)?.[2] ?? v;
};

/**
 * Top-level jobs of a workflow that run on a runner (jobs that only call another workflow have no runs-on).
 * @param {string} ymlText
 * @returns {{ name: string, body: string, runsOn: string }[]}
 */
export function workflowJobs(ymlText) {
  const text = ymlText.replace(/\r\n/g, '\n');
  const start = /^jobs:[ \t]*\n/m.exec(text);
  if (!start) return [];
  let rest = text.slice(start.index + start[0].length);
  const end = /^\S/m.exec(rest);
  if (end) rest = rest.slice(0, end.index);
  const jobs = [];
  const heads = [...rest.matchAll(/^ {2}([A-Za-z_][\w-]*):[ \t]*(?:#.*)?\n/gm)];
  heads.forEach((m, i) => {
    const body = rest.slice(m.index + m[0].length, i + 1 < heads.length ? heads[i + 1].index : rest.length);
    const line = /^ {4}runs-on:[ \t]*(.*)\n?/m.exec(body);
    if (!line) return;
    let runsOn = scalar(line[1]);
    if (runsOn === '') {
      // The list form: one `- label` per line, below.
      const after = body.slice(line.index + line[0].length);
      const items = /^(?: {6,}- .*\n?)+/.exec(after)?.[0] ?? '';
      runsOn = `[${items.split('\n').filter(Boolean).map((l) => scalar(l.replace(/^\s*- /, ''))).join(', ')}]`;
    }
    jobs.push({ name: m[1], body, runsOn });
  });
  return jobs;
}

/** True when the text reads a secret: `secrets.X`, or the `secrets` context in any expression (`secrets['X']`, `toJSON(secrets)`). */
// The names of the expression contexts ignore case on GitHub (`SECRETS.X` reads the secrets too).
const readsSecrets = (text) => /\bsecrets\./i.test(text) || /\$\{\{(?:(?!\}\}).)*\bsecrets\b/is.test(text);

/** True when the job holds a key: a secret, a write right, or no permissions block (it inherits the caller's). */
export function isKeyJob(body) {
  return readsSecrets(body) || /:\s*write\b/.test(body) || !/^\s*permissions:/m.test(body);
}

/** The text of a workflow outside its `jobs:` section (its triggers, its workflow-wide `env:` and `defaults:`). */
const outsideJobs = (ymlText) => {
  const text = ymlText.replace(/\r\n/g, '\n');
  const start = /^jobs:[ \t]*\n/m.exec(text);
  if (!start) return text;
  const rest = text.slice(start.index + start[0].length);
  const end = /^\S/m.exec(rest);
  return text.slice(0, start.index) + (end ? rest.slice(end.index) : '');
};

/** True when the job runs a project's code: the checks or the opening of a site, run by the factory's scripts. */
export function isCodeJob(body) {
  // deploy-version: the job that runs the project's « Déployer » command (issue #790).
  return /\.factory-src\/scripts\/(?:checks|smoke|deploy-version)\.mjs\b/.test(body);
}

/** True when the job runs the project's « Déployer » command. */
export function isDeployJob(body) {
  return /\.factory-src\/scripts\/deploy-version\.mjs\b/.test(body);
}

/**
 * The places where a workflow mixes the two families.
 * @param {string} ymlText
 * @returns {{ job: string, rule: 'key-on-code-runner' | 'code-on-key-runner' | 'code-with-keys' | 'deploy-runner' | 'unread-jobs' }[]}
 */
export function familyProblems(ymlText) {
  const problems = [];
  const jobs = workflowJobs(ymlText);
  // Every runs-on line must belong to a job the guard has read: a workflow laid out otherwise is never passed silently.
  const runsOnLines = (ymlText.match(/^[ \t]*(['"]?)runs-on\1[ \t]*:/gm) ?? []).length;
  if (runsOnLines !== jobs.length) return [{ job: '*', rule: 'unread-jobs' }];
  // A secret read outside the jobs (the workflow-wide env) reaches every job.
  const keyEverywhere = /\$\{\{(?:(?!\}\}).)*\bsecrets\b/is.test(outsideJobs(ymlText));
  for (const { name, body, runsOn } of jobs) {
    const key = keyEverywhere || isKeyJob(body);
    const code = isCodeJob(body);
    if (key && !KEY_RUNS_ON.has(runsOn)) problems.push({ job: name, rule: 'key-on-code-runner' });
    if (code && runsOn.includes(KEYS_VAR)) problems.push({ job: name, rule: 'code-on-key-runner' });
    if (code && key) problems.push({ job: name, rule: 'code-with-keys' });
    if (isDeployJob(body) ? runsOn !== DEPLOY_RUNS_ON : runsOn.includes(DEPLOY_VAR)) problems.push({ job: name, rule: 'deploy-runner' });
  }
  return problems;
}
