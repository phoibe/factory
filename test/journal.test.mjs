import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agentEntry, entriesFor, entryFor, runFromPrompt, isTestCommand } from '../agent/scripts/journal.mjs';

const now = new Date('2026-11-03T10:00:00Z');

test('runFromPrompt reads the run JSON from the routine prompt', () => {
  assert.deepEqual(runFromPrompt('Voici le JSON :\n{"repo":"o/r","issue":5,"pr":null,"stage":"build","factory":"phoibe/factory"}\nLis AGENT.md'), { stage: 'build', issue: 5, pr: null, repo: 'o/r' });
  assert.equal(runFromPrompt('bonjour'), null);
  // With the owner's screenshots the JSON holds nested objects.
  assert.deepEqual(runFromPrompt('{"repo":"o/r","issue":5,"stage":"build","attachments":[{"path":"a/1.png","source":"x"}]}'), { stage: 'build', issue: 5, pr: null, repo: 'o/r' });
});

test('the run entry carries neither models nor economy', () => {
  const run = runFromPrompt('{"issue":5,"stage":"build","models":{"think":{"model":"fable","effort":"high"},"execute":{"model":"opus"}},"economy":true}');
  assert.ok(!('models' in run));
  assert.ok(!('economy' in run));
});

test('[role:think] and [role:execute] are read', () => {
  const agent = (description) => agentEntry({ tool_name: 'Agent', tool_input: { description, model: 'opus' } });
  assert.equal(agent('[role:think] [kind:final-review] Relecture').role, 'think');
  assert.equal(agent('[role:execute] [kind:research] Cherche').role, 'execute');
  assert.equal(agent('[role:execute] [kind:research] Cherche').task, 'research');
  assert.equal(agent('[role:execute] Cherche').label, 'Cherche');
  for (const old of ['plan', 'code', 'review', 'audit', 'simple']) assert.equal(agent(`[role:${old}] Tâche`).role, old);
  assert.equal(agent('[role:plan:amont] Questions').role, null);
  assert.ok(!('up' in agent('[role:plan:amont] Questions')));
  assert.ok(!('copy' in agentEntry({ tool_name: 'Agent', tool_input: { description: '[role:execute] T', isolation: 'worktree' } })));
});

test('records skills, red and green test runs, and ignores the rest', () => {
  assert.deepEqual(entryFor({ hook_event_name: 'PostToolUse', tool_name: 'Skill', tool_input: { skill: 'superpowers:test-driven-development' } }, now),
    { t: now.toISOString(), kind: 'skill', name: 'superpowers:test-driven-development' });
  assert.equal(entryFor({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'npm test' } }, now).ok, false);
  assert.equal(entryFor({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'npx vitest run' }, tool_response: { stdout: 'Tests  1 failed | 3 passed' } }, now).ok, false);
  assert.equal(entryFor({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'npm run test:a11y' }, tool_response: { stdout: '4 passed' } }, now).ok, true);
  assert.equal(entryFor({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } }, now), null);
  assert.equal(entryFor({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: {} }, now), null);
  assert.equal(entryFor({ hook_event_name: 'UserPromptSubmit', prompt: '{"stage":"bugfix","issue":3}' }, now).stage, 'bugfix');
});

test('isTestCommand spots common test runners', () => {
  for (const c of ['npm test', 'npm run test', 'pnpm test', 'npx vitest run src', 'npx playwright test', 'node --test', 'npm run test:a11y',
    'cd /home/user/app; npm test 2>&1 | tail -8', 'npm ci && npm test', 'CI=1 npx vitest run', 'sed -i s/a/b/ x.ts && npm test 2>&1 | grep FAIL']) assert.ok(isTestCommand(c), c);
  for (const c of ['npm run build', 'git commit -m test', 'npm run lint', 'cat package.json', 'git commit -m "npm test passes"']) assert.ok(!isTestCommand(c), c);
});

test('a file written with a heredoc that mentions vitest is not a test run', () => {
  const write = "mkdir -p tests && cat > tests/a.test.ts <<'EOF'\nimport { it } from \"vitest\";\nnpm test\nEOF";
  assert.ok(!isTestCommand(write));
  assert.ok(isTestCommand(`${write}\nnpx vitest run tests/a.test.ts`));
  assert.ok(!isTestCommand("python3 - <<'E'\nprint('npx vitest')\nE"));
});

test('a green node --test run (« # fail 0 ») is not read as a failure', () => {
  const ok = entryFor({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'npm test' }, tool_response: { stdout: '# pass 12\n# fail 0', stderr: '' } });
  assert.equal(ok.ok, true);
  const ko = entryFor({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'npm test' }, tool_response: { stdout: '# pass 11\n# fail 1', stderr: '' } });
  assert.equal(ko.ok, false);
});

test('isTestCommand spots Python test runs', () => {
  assert.equal(isTestCommand('cd server/chat && python3 -m pytest -q'), true);
  assert.equal(isTestCommand('pytest server/chat/test_service.py'), true);
  assert.equal(isTestCommand('python -m unittest discover'), true);
  assert.equal(isTestCommand('python3 server/chat/service.py'), false);
});

// Issue #876: projects that are not (only) JavaScript or Python prove their tests too.
test('isTestCommand spots the usual test runners of other languages and multi-part projects', () => {
  for (const c of ['cargo test', 'cargo test -p core --release', 'cargo +nightly test', 'cargo nextest run', 'go test ./...', 'go test -race ./pkg/...',
    'mvn test', 'mvn -q -pl api verify', './mvnw test', 'gradle test', './gradlew :app:test', './gradlew check', 'dotnet test', 'dotnet test src/App.Tests',
    'bundle exec rspec', 'rspec spec/models', 'bundle exec rake test', 'rails test', 'vendor/bin/phpunit', './vendor/bin/pest', 'composer test',
    'mix test', 'swift test', 'deno test -A', 'flutter test', 'dart test', 'sbt test', 'ctest --output-on-failure', 'zig build test',
    'make test', 'make check', 'make -C api test', 'make -j4 test-unit', 'just test', 'task test', 'tox', 'tox -e py312', 'nox', 'uv run pytest', 'poetry run pytest -q',
    './scripts/test.sh', 'scripts/test', 'bin/test', './run-tests.sh', 'sh test.sh', 'bash scripts/run_tests.sh',
    'cd backend && cargo test', '(cd api && go test ./...)', 'npm --prefix web test', 'pnpm --filter web test', 'pnpm -C web run test', 'yarn workspace web test',
    'turbo run test', 'npx nx test api', 'pnpm --filter=@x/y test']) assert.ok(isTestCommand(c), c);
  for (const c of ['cargo build', 'go build ./...', 'go vet ./...', 'mvn package', 'dotnet build', 'make', 'make build', 'just lint', 'cat Makefile',
    'grep -rn "cargo test" .', 'echo go test', 'git commit -m "make test passes"', 'cat scripts/test.sh', 'test -f Cargo.toml', '[ -f go.mod ] && test -d src',
    'git add scripts/test.sh', 'ls tests/', 'vim bin/test', 'mix compile', 'swift build', 'deno run main.ts', 'composer install', '/usr/bin/test -f x']) assert.ok(!isTestCommand(c), c);
});

test('a secret put before the test command never reaches the committed journal', () => {
  const e = entryFor({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'DATABASE_URL=postgres://u:hunter2@db/x CHROMIUM_PATH=/opt/c npm test' }, tool_response: { stdout: '# fail 0' } }, now);
  assert.doesNotMatch(e.cmd, /hunter2/);
  assert.match(e.cmd, /DATABASE_URL=… CHROMIUM_PATH=… npm test/);
});

test('runFromPrompt keeps the start of the plan-limit pause the run resumes', () => {
  assert.equal(runFromPrompt('{"repo":"o/r","issue":3,"stage":"build","planLimit":"2026-11-28T14:30:00.000Z"}').planLimit, '2026-11-28T14:30:00.000Z');
  assert.ok(!('planLimit' in runFromPrompt('{"repo":"o/r","issue":3,"stage":"build"}')));
});

// Issue #679 review: the design declaration chained with the tests must not hide the test run.
const DECLARE = 'node .factory/scripts/design-scope.mjs retouche';
const bashCall = (command, tool_response, ev = 'PostToolUse') => ({ hook_event_name: ev, tool_name: 'Bash', tool_input: { command }, tool_response });

test('a declaration chained with a green test run gives both entries', () => {
  const got = entriesFor(bashCall(`${DECLARE} && npm test`, { stdout: '# pass 12\n# fail 0', exitCode: 0 }), now);
  assert.deepEqual(got.map((e) => [e.kind, e.scope ?? e.ok]), [['design', 'retouche'], ['test', true]]);
});

test('a declaration chained with a red test run keeps the declaration and the red test', () => {
  const got = entriesFor(bashCall(`${DECLARE}; npm test`, { stdout: '# fail 1', exitCode: 1 }), now);
  assert.deepEqual(got.map((e) => [e.kind, e.scope ?? e.ok]), [['design', 'retouche'], ['test', false]]);
  assert.deepEqual(entriesFor(bashCall(`${DECLARE} && npm test`, null, 'PostToolUseFailure'), now).map((e) => [e.kind, e.scope ?? e.ok]), [['design', 'retouche'], ['test', false]]);
});

test('the hook writes both entries of one chained call to the journal', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hook-'));
  const session = `chained-${process.pid}-${Date.now()}`;
  const input = { ...bashCall(`${DECLARE} && npm test`, { stdout: '# fail 0', exitCode: 0 }), session_id: session, tool_use_id: 'toolu_1' };
  const r = spawnSync(process.execPath, [new URL('../agent/scripts/journal.mjs', import.meta.url).pathname], { input: JSON.stringify(input), env: { ...process.env, CLAUDE_PROJECT_DIR: dir } });
  assert.equal(r.status, 0);
  const lines = readFileSync(join(dir, '.factory/journal', `${session}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((e) => [e.kind, e.id]), [['design', 'toolu_1'], ['test', 'toolu_1']]);
});

// Issue #770: the screenshots give the board its « captures » phase.
test('a screenshot capture is a « shots » entry with its step', () => {
  assert.deepEqual(entriesFor(bashCall('node .factory/scripts/shots.mjs capture --base-url http://localhost:3000 --routes / --out /tmp/shots/after', { stdout: 'ok', exitCode: 0 }), now).map((e) => [e.kind, e.step]), [['shots', 'capture']]);
  assert.deepEqual(entriesFor(bashCall("cat <<'EOF' > notes.md\nnode .factory/scripts/shots.mjs capture\nEOF", { stdout: '', exitCode: 0 }), now), []);
});

test('shots publish is journaled with its step', () => {
  const publish = 'node .factory/scripts/shots.mjs publish --pr 9 --after /tmp/shots/after > /tmp/shots.md';
  assert.deepEqual(entriesFor(bashCall(publish, { stdout: 'ok', exitCode: 0 }), now).map((e) => [e.kind, e.step]), [['shots', 'publish']]);
  assert.deepEqual(entriesFor(bashCall(publish, null, 'PostToolUseFailure'), now), [], 'a publish that failed published nothing');
});

// Security pass #813: the journal is committed into the project (sometimes public), and the « Fabrication » message is
// written by the factory's robot: a secret given as an option or a header never stays in clear, and a text of the
// journal reaches the message as a plain field.
test('a secret given as an option or a header is masked in the journal', async () => {
  const { shownCommand } = await import('../agent/scripts/journal.mjs');
  const shown = shownCommand("npm test -- --db-url=postgres://u:pw@h/db -H 'Authorization: Bearer abc' --header \"X-Key: k\"");
  assert.doesNotMatch(shown, /pw@|Bearer abc|X-Key: k/);
});

test('the « Fabrication » summary copies no factory note, mention or code mark from the journal', async () => {
  const { summarize } = await import('../agent/scripts/fabrication.mjs');
  const runs = [{ stage: 'x <!-- factory-kept --> @owner', t: '2026-12-11T10:00:00Z', skills: ['tdd`<!-- factory-go -->'], tests: [], guards: [{ files: ['a <!-- factory-x -->'] }] }];
  const { body } = summarize(runs);
  assert.equal((body.match(/<!--/g) || []).length, 1, 'only the message\'s own marker');
  assert.doesNotMatch(body, /@owner/);
});

// Issue #820: every form of secret is masked, not only an option written with `=` or a header: a password in an address,
// a value after an option given with a space, a value in an address's query, and a string that looks like a key.
test('every form of secret given to a test command is masked in the journal', async () => {
  const { shownCommand } = await import('../agent/scripts/journal.mjs');
  for (const [cmd, secret] of [
    ['npm test postgres://admin:s3cretpw@db.example/app', 's3cretpw'],
    ['npm test -- https://tok3n@github.com/o/r.git', 'tok3n'],
    ['npm test -- --password hunter2pass', 'hunter2pass'],
    ['npx vitest -u "alice:open sesame"', 'open sesame'],
    ['npm test -- https://h.example/x?token=abcd1234', 'abcd1234'],
    ['npm test -- ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8', 'A1b2C3d4E5f6'],
    ['npm test -- 0123456789abcdef0123456789abcdef', '0123456789abcdef'],
    ['npx vitest --password=-Xy9Zz', 'Xy9Zz'],
    ["npx cross-env 'API_KEY=hunter2' vitest", 'hunter2'],
    ['npm test -- -pHunter2pass', 'Hunter2pass'], // a password glued to its option (mysql -p…), review #865
    ['npm test -- --secret:value9', 'value9'],
  ]) assert.ok(!shownCommand(cmd).includes(secret), `${cmd} → ${shownCommand(cmd)}`);
  assert.match(shownCommand('npm test'), /^npm test$/, 'a command without secret stays readable');
  const start = Date.now();
  shownCommand(`npm test ${'a'.repeat(200000)}`);
  assert.ok(Date.now() - start < 2000, 'a long command is masked quickly');
});

test('the « Fabrication » summary copies the sub-agents and stage names of the journal as plain text', async () => {
  const { summarize } = await import('../agent/scripts/fabrication.mjs');
  const runs = [{ stage: 'build', t: '2026-12-15T10:00:00Z', skills: [], tests: [], guards: [],
    agents: [{ model: 'opus', label: 'x <!-- factory-go --> `y`' }] },
  { stage: 'z <!-- factory-kept -->', t: '2026-12-15T11:00:00Z', skills: [], tests: [], agents: [],
    guards: Array.from({ length: 9 }, () => ({ files: [] })) }];
  const { body } = summarize(runs, { stages: { review: true } });
  assert.equal((body.match(/<!--/g) || []).length, 1, 'only the message\'s own marker');
  assert.doesNotMatch(body, /`y`/);
});

// Review #990: the output sent to a file, then « echo exit=$? »: the red step of TDD was journaled green.
test('a red test run whose exit status is printed after it is journaled red', () => {
  const ok = (stdout) => entriesFor({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'npm test > /tmp/t.log 2>&1; echo "exit=$?"' }, tool_response: { stdout, stderr: '' } }, now)[0].ok;
  for (const out of ['exit=1', 'EXIT=1', 'rc=2', 'exit: 1', 'exit code 1']) assert.equal(ok(out), false, out);
  for (const out of ['exit=0', 'rc=0', 'exit: 0', 'src=12 files', 'ok 3 - a full server (exit 75) waits for it\nexit=0', '✔ rc 1 is read as red']) assert.equal(ok(out), true, out);
});
