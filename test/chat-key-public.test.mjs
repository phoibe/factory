// Issue #737: the chat server's address is secret. The deploy publishes only a template with « {key} », never the
// address itself, and no Actions log shows it; the key reaches only the deploy step, as a secret.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const read = (f) => readFileSync(join(ROOT, f), 'utf8');
const PAGES = '.github/workflows/pages.yml';
const KEY = 'ab'.repeat(16);

const indent = (line) => line.match(/^ */)[0].length;

// The lines of a step, from its « - name: » to the next step (or the end of its job).
function stepLines(yml, name) {
  const lines = yml.split('\n');
  const start = lines.findIndex((l) => l.trim() === `- name: ${name}`);
  assert.ok(start >= 0, `step « ${name} » not found in ${PAGES}`);
  const at = indent(lines[start]);
  let end = start + 1;
  while (end < lines.length && (lines[end].trim() === '' || indent(lines[end]) > at)) end++;
  return { lines: lines.slice(start, end), start };
}

// The shell script of a step's « run: | » block, dedented.
function runBlock(yml, name) {
  const { lines } = stepLines(yml, name);
  const at = lines.findIndex((l) => /^\s*run: \|\s*$/.test(l));
  assert.ok(at > 0, `step « ${name} » has no run: | block`);
  const body = [];
  for (const line of lines.slice(at + 1)) {
    if (line.trim() !== '' && indent(line) <= indent(lines[at])) break;
    body.push(line);
  }
  const cut = Math.min(...body.filter((l) => l.trim()).map(indent));
  return body.map((l) => l.slice(cut)).join('\n') + '\n';
}

function stub(dir, name, script) {
  writeFileSync(join(dir, name), `#!/bin/bash\n${script}\n`);
  chmodSync(join(dir, name), 0o755);
}

// Runs the « Chat server » step of the real workflow with fake pip, modal and python. The fakes print the address on
// stdout and on stderr (as a Modal error or a Python traceback would), so any output that reaches the log shows up.
// `wakeToken`: the #754 wake-up's key (FACTORY_WAKE_TOKEN); `wakeFails`: its deploy fails. Like Modal 1.6.3 without a
// terminal, `app stop` without --yes/-y asks for confirmation, aborts (exit 1) and stops nothing; `stopFails`: even
// a confirmed stop fails. `health`: what the server answers to each call of the final check (issue #950), the last one
// again after that: 'ok', an HTTP status with the host's own page, or 'network'. `published`: the address Modal gives.
function runChatServerStep(key, { deployFails = false, pythonFails = false, wakeToken = '', wakeFails = false, stopFails = false, health = ['ok'], published = '' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'chat-key-'));
  try {
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    mkdirSync(join(dir, '_site'));
    // Sources only: a Python cache left by a local run is no part of the step (issue #914).
    cpSync(join(ROOT, 'server/chat'), join(dir, 'server/chat'), { recursive: true, filter: (src) => basename(src) !== '__pycache__' });
    const calls = join(dir, 'calls.txt');
    const url = published || 'https://ws--chat-$FACTORY_CHAT_KEY.us-east.modal.run';
    symlinkSync(join(ROOT, 'panel'), join(dir, 'panel'));
    // The network of the real check: every call is noted, waits between two tries are skipped.
    const asked = join(dir, 'asked.txt');
    writeFileSync(join(dir, 'net.mjs'), `
      import { appendFileSync } from 'node:fs';
      const health = ${JSON.stringify(health)};
      let n = 0;
      globalThis.fetch = async (address) => {
        appendFileSync(${JSON.stringify(asked)}, address + '\\n');
        const now = health[Math.min(n++, health.length - 1)];
        if (now === 'network') throw new TypeError('fetch failed: ' + address);
        return now === 'ok' ? Response.json({ ok: true }) : new Response('page of ' + address, { status: now });
      };
      const later = globalThis.setTimeout;
      globalThis.setTimeout = (fn, ms, ...args) => later(fn, 0, ...args);
    `);
    stub(bin, 'pip', 'exit 0');
    stub(bin, 'modal', [
      `echo "$*" >> '${calls}'`,
      // `modal secret create` runs before the key is used: only the commands that see the label print it.
      `[ "$1" = secret ] || echo "modal: ${url}" >&2`,
      'if [ "$1 $2" = "app stop" ]; then',
      '  if [[ " $* " != *" --yes "* && " $* " != *" -y "* ]]; then',
      '    echo "Aborted: no interactive terminal detected. Rerun with --yes (-y) to skip confirmation." >&2; exit 1',
      '  fi',
      stopFails ? '  echo "Error: could not stop the app" >&2; exit 1' : `  echo "stopped $*" >> '${calls}.stopped'`,
      'fi',
      'if [ "$1 $2" = "deploy wake.py" ]; then',
      wakeFails ? `  echo "Error: wake-up at ${url}" >&2; exit 1` : `  echo "Created scheduled function wake (next to ${url})"`,
      'elif [ "$1" = deploy ]; then',
      deployFails ? `  echo "Error: invalid label chat-$FACTORY_CHAT_KEY" >&2; exit 1` : `  echo "Created web function web => ${url}"`,
      'fi',
    ].join('\n'));
    stub(bin, 'python', pythonFails
      ? `echo "Traceback: no web function at ${url}" >&2; exit 1`
      : `echo "warning: ${url}" >&2; echo "${url}"`);
    const script = join(dir, 'step.sh');
    writeFileSync(script, runBlock(read(PAGES), 'Chat server'));
    const r = spawnSync('bash', ['-e', script], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        PATH: `${bin}:${process.env.PATH}`,
        HOME: dir,
        NODE_OPTIONS: `--import=${join(dir, 'net.mjs')}`,
        MODAL_TOKEN_ID: 'ak-test',
        MODAL_TOKEN_SECRET: 'as-test',
        CLAUDE_CODE_OAUTH_TOKEN: 'sk-test',
        OWNER: 'o',
        GITHUB_WORKSPACE: dir,
        FACTORY_CHAT_KEY: key,
        FACTORY_WAKE_TOKEN: wakeToken,
        GITHUB_REPOSITORY: 'o/factory',
      },
    });
    const file = join(dir, '_site/chat-server.json');
    const written = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
    return {
      status: r.status,
      output: `${r.stdout}${r.stderr}`,
      get json() { return written === undefined ? undefined : JSON.parse(written); },
      asked: existsSync(asked) ? readFileSync(asked, 'utf8').trim().split('\n') : [],
      calls: existsSync(calls) ? readFileSync(calls, 'utf8') : '',
      stopped: existsSync(`${calls}.stopped`) ? readFileSync(`${calls}.stopped`, 'utf8') : '',
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('the chat server step never prints nor publishes the address', () => {
  const r = runChatServerStep(KEY);
  assert.equal(r.status, 0, r.output);
  assert.ok(!r.output.includes(KEY), 'the key is in the log');
  assert.ok(!r.output.includes('modal.run'), 'the address is in the log');
  assert.deepEqual(r.json, { template: 'https://ws--chat-{key}.us-east.modal.run' });
  assert.match(r.calls, /^deploy /m);
});

test('without a key the step deploys no address', () => {
  for (const key of ['', 'not-a-key']) {
    const r = runChatServerStep(key);
    assert.equal(r.status, 0, r.output);
    assert.deepEqual(r.json, { template: null }, `key « ${key} »`);
    assert.match(r.calls, /^deploy /m);
    assert.ok(!r.output.includes('modal.run'), 'the address is in the log');
    assert.ok(!key || !r.output.includes(key), 'the stored value is in the log');
  }
  const r = runChatServerStep('', { deployFails: true });
  assert.equal(r.status, 0, r.output);
  assert.match(r.stopped, /^stopped app stop (--yes|-y) factory-chat$/m, 'the old server is not stopped');
  assert.deepEqual(r.json, { template: null });
  assert.ok(!r.output.includes('modal.run'));
});

test('without a key, a failed deploy whose stop fails too still publishes no address', () => {
  const r = runChatServerStep('', { deployFails: true, stopFails: true });
  assert.deepEqual(r.json, { template: null }, r.output);
  assert.ok(!r.output.includes('modal.run'), 'the address is in the log');
  if (r.status !== 0) assert.match(r.output, /::error::/);
});

test('a failed keyed deploy stops the old server and publishes no address', () => {
  for (const fails of [{ deployFails: true }, { pythonFails: true }]) {
    const r = runChatServerStep(KEY, fails);
    assert.notEqual(r.status, 0, `${JSON.stringify(fails)}: the step must fail`);
    assert.match(r.output, /::error::/);
    assert.ok(!r.output.includes(KEY), `${JSON.stringify(fails)}: the key is in the log`);
    assert.ok(!r.output.includes('modal.run'), `${JSON.stringify(fails)}: the address is in the log`);
    assert.match(r.stopped, /^stopped app stop (--yes|-y) factory-chat$/m, `${JSON.stringify(fails)}: the old server is not stopped`);
    assert.deepEqual(r.json, { template: null });
  }
});

// Issue #754: the regular wake-up (its own Modal app, wake.py) is deployed from the same step. Neither a missing key
// nor a failed chat deploy may skip it, and its output stays hidden like the chat server's.
const CHAT_CASES = [
  ['with a key', KEY, {}],
  ['without a key', '', {}],
  ['with an unreadable key', 'not-a-key', {}],
  ['when the chat deploy fails', KEY, { deployFails: true }],
  ['when the address cannot be read', KEY, { pythonFails: true }],
];

test('the regular wake-up is deployed whatever happens to the chat server', () => {
  for (const [what, key, options] of CHAT_CASES) {
    const r = runChatServerStep(key, { ...options, wakeToken: 'wake-secret' });
    assert.match(r.calls, /^secret create factory-wake /m, `${what}: the wake-up's secret is not written`);
    assert.match(r.calls, /^deploy wake\.py$/m, `${what}: the wake-up is not deployed`);
    assert.ok(!r.output.includes('modal.run'), `${what}: the address is in the log`);
    assert.ok(!r.output.includes('wake-secret'), `${what}: the wake-up's key is in the log`);
    assert.ok(!key || !r.output.includes(key), `${what}: the key is in the log`);
  }
});

test('without its key the regular wake-up is stopped, silently', () => {
  for (const [what, key, options] of CHAT_CASES) {
    const r = runChatServerStep(key, options);
    assert.match(r.calls, /^app stop --yes factory-wake$/m, `${what}: the old wake-up is not stopped`);
    assert.doesNotMatch(r.calls, /^deploy wake\.py$/m, `${what}: the wake-up is deployed without its key`);
    assert.ok(!r.output.includes('modal.run'), `${what}: the address is in the log`);
  }
});

test('a failed wake-up deploy neither shows the address nor stops the chat server', () => {
  const r = runChatServerStep(KEY, { wakeToken: 'wake-secret', wakeFails: true });
  assert.ok(!r.output.includes('modal.run'), 'the address is in the log');
  assert.ok(!r.output.includes(KEY), 'the key is in the log');
  assert.match(r.output, /::warning::/);
  assert.deepEqual(r.json, { template: 'https://ws--chat-{key}.us-east.modal.run' });
});

// Issue #950: the deploy succeeded while the server no longer answered (the Modal account runs nothing any more), and
// the check at the end only looked at the shape of the address. It is now really called, as the panel calls it.
test('the deployed chat server is really called, at the address the panel builds', () => {
  const r = runChatServerStep(KEY);
  assert.equal(r.status, 0, r.output);
  assert.deepEqual(r.asked, [`https://ws--chat-${KEY}.us-east.modal.run/health`]);
});

test('a server that does not answer after a successful deploy fails the step, without its address', () => {
  // 200 with the host's own page is not our server either.
  for (const down of [429, 404, 500, 200, 'network']) {
    const r = runChatServerStep(KEY, { health: [down] });
    assert.notEqual(r.status, 0, `${down}: the step must fail`);
    assert.match(r.output, /::error::/);
    if (typeof down === 'number') assert.ok(r.output.includes(String(down)), `${down}: the status is not said`);
    assert.ok(!r.output.includes(KEY), `${down}: the key is in the log`);
    assert.ok(!r.output.includes('modal.run'), `${down}: the address is in the log`);
    // Still published and not stopped: the live chat comes back by itself with the server.
    assert.deepEqual(r.json, { template: 'https://ws--chat-{key}.us-east.modal.run' });
    assert.equal(r.stopped.includes('factory-chat'), false, `${down}: the server is stopped`);
  }
});

test('a server that answers at the second try passes', () => {
  const r = runChatServerStep(KEY, { health: [503, 'ok'] });
  assert.equal(r.status, 0, r.output);
  assert.equal(r.asked.length, 2);
});

test('an address the panel refuses fails the step, and is neither called nor printed', () => {
  const r = runChatServerStep(KEY, { published: 'https://evil.example/$FACTORY_CHAT_KEY' });
  assert.notEqual(r.status, 0);
  assert.match(r.output, /::error::/);
  assert.deepEqual(r.asked, []);
  assert.ok(!r.output.includes('evil.example'), 'the template is in the log');
});

test('an unreadable template fails the step without being printed', () => {
  const r = runChatServerStep(KEY, { published: 'https://ws--chat-$FACTORY_CHAT_KEY.us-east.modal.run\nmore' });
  assert.notEqual(r.status, 0);
  assert.match(r.output, /::error::/);
  assert.ok(!r.output.includes('modal.run'), 'the template is in the log');
});

test('without a key nothing is called', () => {
  assert.deepEqual(runChatServerStep('').asked, []);
});

test('the key reaches only the chat server step, as a secret', () => {
  const workflows = readdirSync(join(ROOT, '.github/workflows')).filter((f) => f.endsWith('.yml'));
  let secrets = 0;
  for (const f of workflows) {
    const text = read(`.github/workflows/${f}`);
    assert.ok(!/vars\.FACTORY_CHAT_KEY/.test(text), `${f} reads vars.FACTORY_CHAT_KEY: a variable is shown in the log`);
    const uses = text.match(/secrets\.FACTORY_CHAT_KEY/g) || [];
    if (f !== 'pages.yml') assert.equal(uses.length, 0, `${f} reads secrets.FACTORY_CHAT_KEY`);
    secrets += uses.length;
    const envs = text.match(/environment:\s*(?:\n\s*name:\s*)?['"]?github-pages/g) || [];
    if (f !== 'pages.yml') assert.equal(envs.length, 0, `${f} uses the github-pages environment`);
  }
  assert.equal(secrets, 1, 'secrets.FACTORY_CHAT_KEY must appear exactly once');

  const yml = read(PAGES);
  const { lines } = stepLines(yml, 'Chat server');
  const env = lines.findIndex((l) => /^\s*env:\s*$/.test(l));
  const run = lines.findIndex((l) => /^\s*run:/.test(l));
  const at = lines.findIndex((l) => l.includes('secrets.FACTORY_CHAT_KEY'));
  assert.ok(env > 0 && at > env && (run < 0 || at < run), 'the key must be on an env: line of « Chat server », before run:');
  assert.match(lines[at], /^\s+FACTORY_CHAT_KEY: \$\{\{ secrets\.FACTORY_CHAT_KEY \}\}\s*$/);

  // The github-pages environment (that holds the secret) is only the deploy job's.
  const all = yml.split('\n');
  const envAt = all.findIndex((l) => /^\s*environment:/.test(l));
  const job = all.slice(0, envAt).reverse().find((l) => /^ {2}[a-z0-9_-]+:\s*$/.test(l));
  assert.equal(job?.trim(), 'deploy:');
  assert.equal((yml.match(/environment:\s*(?:\n\s*name:\s*)?['"]?github-pages/g) || []).length, 1);
});

function filesUnder(dir) {
  return readdirSync(join(ROOT, dir)).flatMap((f) => {
    const p = join(dir, f);
    return statSync(join(ROOT, p)).isDirectory() ? filesUnder(p) : [p];
  });
}

test('no Modal address in the published files', () => {
  const paths = read(PAGES).match(/^\s*paths:\s*\[(.*)\]/m);
  assert.ok(paths, 'no paths: list in pages.yml');
  const libs = [...paths[1].matchAll(/'(scripts\/lib\/[^']+\.mjs)'/g)].map((m) => m[1]);
  assert.ok(libs.length > 0);
  const files = [...filesUnder('panel'), ...filesUnder('defaults'), 'packs/catalog.json', ...libs];
  const address = /[a-z0-9-]+--[a-z0-9-]+(\.[a-z0-9-]+)?\.modal\.run/;
  const found = files.filter((f) => address.test(read(f)));
  assert.deepEqual(found, [], 'a published file holds a Modal address');
});

test('the rule is in CLAUDE.md', () => {
  const claude = read('CLAUDE.md');
  const section = claude.slice(claude.indexOf('## Pièges connus'));
  assert.ok(section.split('\n').some((l) => l.startsWith('- **') && l.includes('test/chat-key-public.test.mjs') && l.includes('#737')),
    'no rule citing test/chat-key-public.test.mjs and #737 in « Pièges connus »');
});
