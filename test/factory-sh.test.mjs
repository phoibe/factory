import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SCRIPT = resolve('scripts/factory.sh');
const HOST_KEY = `AAAAC3NzaC1lZDI1NTE5AAAAI${'H'.repeat(43)}`;

function run(args, answers, extraEnv = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'factory-sh-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  symlinkSync(resolve('test/fixtures/fake-gh.sh'), join(bin, 'gh'));
  // The dev server: ssh is never the real one. FAKE_SSH_EXIT: what it ends with (255: the server cannot be reached).
  // FAKE_SSH_RUNS: a folder of « <n>.out » and « <n>.exit » files, what its n-th call prints and ends with. The production
  // server « deploy@prod.example » (issue #962) really runs its command in FAKE_PRODUCTION (none: nobody can log in).
  writeFileSync(join(bin, 'ssh'), `#!/bin/bash
for a in "$@"; do printf "ssh<%s>\\n" "$a" >> "$FAKE_GH_LOG"; done
if [[ " $* " == *" deploy@prod.example "* ]]; then
  [ -n "$FAKE_PRODUCTION" ] || exit 255
  cd "$FAKE_PRODUCTION" && exec env HOME="$FAKE_PRODUCTION" PATH="${resolve('test/fixtures/fake-production')}:/usr/bin:/bin" sh -c "\${!#}"
fi
if [ -n "$FAKE_SSH_RUNS" ]; then
  n=$(($(cat "$FAKE_SSH_RUNS/count" 2>/dev/null || echo 0) + 1)); echo "$n" > "$FAKE_SSH_RUNS/count"
  cat "$FAKE_SSH_RUNS/$n.out" 2>/dev/null; exit "$(cat "$FAKE_SSH_RUNS/$n.exit" 2>/dev/null || echo 0)"
fi
exit "\${FAKE_SSH_EXIT:-0}"
`, { mode: 0o755 });
  writeFileSync(join(bin, 'ssh-keyscan'), `#!/bin/bash\necho "ssh-keyscan $*" >> "$FAKE_GH_LOG"\necho "[prod.example]:2222 ssh-ed25519 ${HOST_KEY}"\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'ssh-keygen'), '#!/bin/bash\nif [ "$1" = -F ]; then grep -F "$2" "$HOME/.ssh/known_hosts"; else echo "256 SHA256:empreinte-de-test (ED25519)"; fi\n', { mode: 0o755 });
  if (extraEnv.KNOWN_HOSTS) { mkdirSync(join(dir, '.ssh')); writeFileSync(join(dir, '.ssh', 'known_hosts'), extraEnv.KNOWN_HOSTS); }
  const remote = join(dir, 'remote.git');
  execFileSync('git', ['init', '-q', '--bare', remote]);
  const log = join(dir, 'gh.log');
  writeFileSync(log, '');
  // The script reads its answers from /dev/tty; `script` gives it one fed from our input.
  const env = { ...process.env, PATH: [bin, extraEnv.PATH_PREFIX, '/usr/bin', '/bin'].filter(Boolean).join(':'), FAKE_GH_LOG: log, FAKE_REMOTE: remote, XDG_CONFIG_HOME: join(dir, 'cfg'), HOME: dir, FACTORY_SH_NAP: '0', ...extraEnv };
  // Async, so the tests run side by side: `script` alone waits about 2 s before it exits.
  return new Promise((done, fail) => {
    const child = execFile('script', ['-qec', `bash ${SCRIPT} ${args.join(' ')}`.trim(), '/dev/null'], { env, encoding: 'utf8', timeout: 60_000 }, (err, out, stderr) => {
      if (err) return fail(Object.assign(err, { stdout: out, stderr, remote }));
      done({ out, log: readFileSync(log, 'utf8'), remote, cfg: join(dir, 'cfg') });
    });
    child.stdin.end(answers.join('\n') + '\n');
  });
}

// Every case runs in its own temporary folder, so they can all run at once.
describe('factory.sh', { concurrency: true }, () => {

test('adopter installs the factory files, secrets, sync and framing issue', async () => {
  const { out, log, remote, cfg } = await run(['adopter', 'mon-appli'], ['', 'o', 'https://api.anthropic.com/v1/claude_code/routines/trig_x/fire', 'sk-secret', '', '', '']);
  assert.match(out, /C'est prêt/);
  const files = execFileSync('git', ['--git-dir', remote, 'ls-tree', '-r', '--name-only', 'main'], { encoding: 'utf8' });
  for (const f of ['.github/workflows/factory.yml', '.github/ISSUE_TEMPLATE/project.yml', 'factory.config.json', 'CLAUDE.md', 'package.json']) assert.ok(files.includes(f), f);
  assert.match(log, /secret set FACTORY_ROUTINE_URL -R phoibe\/mon-appli/);
  // HTTPS with the gh login, never SSH (no key on the owner's Mac).
  assert.match(log, /auth setup-git/);
  assert.match(log, /repo clone https:\/\/github\.com\/phoibe\/mon-appli\.git /);
  assert.match(log, /workflow run factory-sync.yml -R phoibe\/mon-appli/);
  assert.match(log, /issue create -R phoibe\/mon-appli --title Cadrage : mon-appli --label factory:project/);
  assert.match(readFileSync(join(cfg, 'factory/routines/phoibe_mon-appli'), 'utf8'), /FACTORY_ROUTINE_TOKEN=sk-secret/);
});

test('adopting a project that already has the factory says so once, never « ajoutés »', async () => {
  const { out } = await run(['adopter', 'mon-appli'], ['', 'o', 'https://example.test/fire', 'tok', '', '', ''], { FAKE_ALREADY_INSTALLED: '1' });
  assert.equal(out.match(/déjà installée/g)?.length, 1, 'exactly one message about the install');
  assert.doesNotMatch(out, /Fichiers de la factory ajoutés/);
  assert.match(out, /C'est prêt/);
});

test('when GitHub refuses the push (protected branch), it explains in French what to do and stops', async () => {
  const err = await run(['adopter', 'mon-appli'], ['', 'o', 'https://example.test/fire', 'tok', '', '', ''], { FAKE_PUSH_REJECTED: '1' }).then(() => null, (e) => e);
  assert.ok(err, 'the install must stop');
  const out = err.stdout + err.stderr;
  assert.match(out, /GitHub a refusé l'envoi : la branche main de phoibe\/mon-appli est protégée\. Rien n'a été modifié/);
  assert.match(out, /Settings → Branches/);
  assert.doesNotMatch(out, /GH006|remote: error/, 'no raw English git error');
  assert.doesNotMatch(out, /Fichiers de la factory ajoutés|C'est prêt/);
  // The remote never received a branch: GitHub is left untouched.
  assert.equal(execFileSync('git', ['--git-dir', err.remote, 'branch', '--list'], { encoding: 'utf8' }), '', 'nothing reached GitHub');
});

test('when the push fails for another reason, it never blames branch protection', async () => {
  const err = await run(['adopter', 'mon-appli'], ['', 'o', 'https://example.test/fire', 'tok', '', '', ''], { FAKE_PUSH_REJECTED: 'other' }).then(() => null, (e) => e);
  assert.ok(err, 'the install must stop');
  const out = err.stdout + err.stderr;
  assert.match(out, /L'envoi des fichiers de la factory vers GitHub a échoué\. Rien n'a été modifié/);
  assert.match(out, /Détail technique : .*Permission/);
  assert.doesNotMatch(out, /protégée|Settings → Branches|C'est prêt/);
});

// Review #556 (D7): an empty repository has no default branch to clone.
test('adopting an empty repository says so in French, with no raw git error, and leaves no temporary folder', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'factory-sh-tmp-'));
  const err = await run(['adopter', 'mon-appli'], ['', 'o', 'https://example.test/fire', 'tok', '', '', ''], { FAKE_EMPTY_REPO: '1', TMPDIR: tmp }).then(() => null, (e) => e);
  assert.ok(err, 'the install must stop');
  const out = err.stdout + err.stderr;
  assert.match(out, /Le dépôt phoibe\/mon-appli est vide/);
  assert.doesNotMatch(out, /fatal|Remote branch|C'est prêt/);
  assert.deepEqual(readdirSync(tmp), [], 'the temporary folder is removed');
});

test('an adoption that stops on an error leaves no temporary folder', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'factory-sh-tmp-'));
  const err = await run(['adopter', 'mon-appli'], ['', 'o', 'https://example.test/fire', 'tok', '', '', ''], { FAKE_CLONE_FAILS: '1', TMPDIR: tmp }).then(() => null, (e) => e);
  assert.ok(err, 'the install must stop');
  assert.deepEqual(readdirSync(tmp), []);
});

test('nouveau creates the repository from the template', async () => {
  const { log } = await run(['nouveau', 'nouveau-projet'], ['', '', 'o', 'https://example.test/fire', 'tok', '', 'Une appli de recettes']);
  assert.match(log, /repo create phoibe\/nouveau-projet --private --template phoibe\/factory-template/);
  assert.match(log, /issue create .*--body Une appli de recettes/);
});

test('with no arguments, it asks what to do and lists only projects without the factory', async () => {
  const { out, log } = await run([], ['2', '2', '', 'o', 'https://example.test/fire', 'tok', '', '', '']);
  assert.match(out, /1\) Créer un nouveau projet/);
  assert.match(out, / 1\) factory/); // the factory itself can be adopted
  assert.match(out, / 2\) vieux-site/);
  assert.doesNotMatch(out, /\) habitudes/);
  assert.match(log, /issue create -R phoibe\/vieux-site/);
});

test('answering no to the confirmation changes nothing', async () => {
  const { out, log } = await run([], ['1', 'mes-recettes', 'n']);
  assert.match(out, /Rien n'a été fait/);
  assert.doesNotMatch(log, /repo create/);
});

test('without a routine, it guides the creation of a routine for this project only', async () => {
  const { out } = await run(['adopter', 'mon-appli'], ['', 'n', '', '', '', '', '', '', 'https://example.test/fire', 'tok', '', '']);
  assert.match(out, /Création de la routine de ce projet, pas à pas/);
  assert.match(out, /Nom : Factory - mon-appli/);
  assert.match(out, /Repositories : ajoute phoibe\/mon-appli, et seulement lui/);
  assert.match(out, /Modèle : choisissez « Opus 5\.5 »/);
  assert.doesNotMatch(out, /Une seule routine|tous tes projets|Dernier clic/);
  assert.match(out, /C'est prêt/);
});

test('a routine saved for another project is never reused', async () => {
  const cfg = mkdtempSync(join(tmpdir(), 'factory-cfg-'));
  mkdirSync(join(cfg, 'factory', 'routines'), { recursive: true });
  writeFileSync(join(cfg, 'factory', 'routines', 'phoibe_habitudes'), 'FACTORY_ROUTINE_URL=https://habitudes.test/fire\nFACTORY_ROUTINE_TOKEN=habitudes-token\n');
  const { out } = await run(['adopter', 'mon-appli'], ['', 'o', 'https://example.test/fire', 'tok', '', '', ''], { XDG_CONFIG_HOME: cfg });
  assert.match(out, /Avez-vous déjà créé la routine « Factory - mon-appli »/);
  assert.match(readFileSync(join(cfg, 'factory', 'routines', 'phoibe_mon-appli'), 'utf8'), /FACTORY_ROUTINE_TOKEN=tok/);
});

test('choice 3 updates the routine of the one project picked', async () => {
  const { out, log } = await run([], ['3', '1', 'o', 'https://example.test/fire', 'nouveau-jeton']);
  assert.match(out, / 1\) habitudes/);
  assert.doesNotMatch(out, /\) vieux-site/);
  assert.match(log, /secret set FACTORY_ROUTINE_TOKEN -R phoibe\/habitudes/);
  assert.equal((log.match(/secret set FACTORY_ROUTINE_TOKEN/g) || []).length, 1);
});

test('the install never connects a host: it says the host comes with the stack, at framing', async () => {
  const { out, log } = await run(['nouveau', 'nouveau-projet'], ['', '', 'o', 'https://example.test/fire', 'tok', '', 'Une appli']);
  assert.match(out, /L'hébergeur sera choisi avec la stack, au cadrage : je vous dirai alors quoi cliquer\./);
  assert.doesNotMatch(out, /Vercel|Appuyez sur Entrée/);
  assert.doesNotMatch(log, /vercel/i);
  assert.match(out, /C'est prêt/);
});

test('installing works on a Mac without Node.js, even when npx would be found', async () => {
  // A trap: if the script ever called npx (or node), the run would fail loudly.
  const dir = mkdtempSync(join(tmpdir(), 'factory-trap-'));
  for (const tool of ['npx', 'node']) {
    writeFileSync(join(dir, tool), '#!/bin/sh\necho "$0 must not be called" >&2; exit 97\n', { mode: 0o755 });
  }
  const { out } = await run(['adopter', 'mon-appli'], ['', 'o', 'https://example.test/fire', 'tok', '', ''], { PATH_PREFIX: dir });
  assert.doesNotMatch(out, /must not be called/);
  assert.match(out, /C'est prêt/);
});

test('adopting the factory itself finishes without any host step', async () => {
  const { out, log } = await run(['adopter', 'factory'], ['', 'o', 'https://example.test/fire', 'tok', '', '']);
  assert.doesNotMatch(out, /Vercel|L'hébergeur sera choisi/);
  assert.match(out, /C'est prêt/);
  assert.match(log, /issue create -R phoibe\/factory --title Cadrage : factory/);
});

test('when GitHub refuses to list the app installations, it gives a working link, never the error text', async () => {
  const { out } = await run(['adopter', 'mon-appli'], ['', 'o', 'https://api.anthropic.com/v1/claude_code/routines/trig_x/fire', 'sk-secret', '', '', ''],
    { FAKE_INSTALLATIONS: '{"message":"You must authenticate with an access token authorized to a GitHub App in order to list installations"}' });
  assert.match(out, /https:\/\/github\.com\/settings\/installations\s/);
  assert.doesNotMatch(out, /pas pu ajouter le dépôt/);
  assert.doesNotMatch(out, /installations\/\{/);
  assert.match(out, /C'est prêt/);
});

test('choice 3 keeps the saved token when the new one is rejected', async () => {
  const cfg = mkdtempSync(join(tmpdir(), 'factory-cfg-'));
  mkdirSync(join(cfg, 'factory'));
  mkdirSync(join(cfg, 'factory', 'routines'));
  const file = join(cfg, 'factory', 'routines', 'phoibe_habitudes');
  writeFileSync(file, 'FACTORY_ROUTINE_URL=https://old.test/fire\nFACTORY_ROUTINE_TOKEN=old-token\n');
  await assert.rejects(run([], ['3', '1', 'o', 'pas-une-url', 'nouveau'], { XDG_CONFIG_HOME: cfg }),
    (e) => /ne ressemble pas à celle d'une routine/.test(`${e.stdout}${e.stderr}`));
  assert.ok(existsSync(file), 'the saved token file must survive a typo');
  assert.match(readFileSync(file, 'utf8'), /old-token/);
  assert.ok(!existsSync(`${file}.new`), 'no temporary file left behind');
});

test('choice 3 replaces the saved token once the new one is valid', async () => {
  const cfg = mkdtempSync(join(tmpdir(), 'factory-cfg-'));
  mkdirSync(join(cfg, 'factory'));
  mkdirSync(join(cfg, 'factory', 'routines'));
  const file = join(cfg, 'factory', 'routines', 'phoibe_habitudes');
  writeFileSync(file, 'FACTORY_ROUTINE_URL=https://old.test/fire\nFACTORY_ROUTINE_TOKEN=old-token\n');
  await run([], ['3', '1', 'o', 'https://new.test/fire', 'new-token'], { XDG_CONFIG_HOME: cfg });
  assert.match(readFileSync(file, 'utf8'), /FACTORY_ROUTINE_TOKEN=new-token/);
  assert.doesNotMatch(readFileSync(file, 'utf8'), /old-token/);
});

test('a failed first sync is reported even if an older sync succeeded', async () => {
  // The fake lists run 6 (an old green one) before the dispatch, then 7 (the new one) after.
  const { out } = await run(['adopter', 'mon-appli'], ['', 'o', 'https://example.test/fire', 'tok', '', '', ''], { FAKE_RUN_WATCH_FAILS: '7' });
  assert.match(out, /La synchro n'a pas fini en vert/);
  assert.doesNotMatch(out, /Labels créés et skills installés/);
});

test('first sync waits for the run it just started, not an older one', async () => {
  const { log } = await run(['adopter', 'mon-appli'], ['', 'o', 'https://example.test/fire', 'tok', '', '', '']);
  assert.match(log, /run watch 7 /);
  assert.doesNotMatch(log, /run watch 6 /);
});

test('phone alerts: the ntfy channel is asked once, kept, then set in every project', async () => {
  const cfg = mkdtempSync(join(tmpdir(), 'factory-cfg-'));
  const first = await run(['adopter', 'mon-appli'], ['', 'o', 'https://example.test/fire', 'tok', ' canal-secret-xyz ', '', ''], { XDG_CONFIG_HOME: cfg });
  assert.match(first.out, /Nom du canal ntfy/);
  assert.match(first.log, /secret set NTFY_TOPIC -R phoibe\/mon-appli/);
  assert.equal(readFileSync(join(cfg, 'factory', 'ntfy'), 'utf8'), 'canal-secret-xyz\n');
  const second = await run(['adopter', 'autre-appli'], ['', 'o', 'https://example.test/fire', 'tok', '', ''], { XDG_CONFIG_HOME: cfg });
  assert.doesNotMatch(second.out, /Nom du canal ntfy/);
  assert.match(second.log, /secret set NTFY_TOPIC -R phoibe\/autre-appli/);
});

test('phone alerts can be skipped: no secret, nothing saved, the install goes on', async () => {
  const { out, log, cfg } = await run(['adopter', 'mon-appli'], ['', 'o', 'https://example.test/fire', 'tok', '', '', '']);
  assert.match(out, /Pas d'alerte pour ce projet/);
  assert.doesNotMatch(log, /NTFY_TOPIC/);
  assert.ok(!existsSync(join(cfg, 'factory', 'ntfy')));
  assert.match(out, /C'est prêt/);
});

test('choice 4 archives the project picked, forgets its routine token and says what is left to do', async () => {
  const cfg = mkdtempSync(join(tmpdir(), 'factory-cfg-'));
  mkdirSync(join(cfg, 'factory', 'routines'), { recursive: true });
  const file = join(cfg, 'factory', 'routines', 'phoibe_habitudes');
  writeFileSync(file, 'FACTORY_ROUTINE_URL=https://habitudes.test/fire\nFACTORY_ROUTINE_TOKEN=habitudes-token\n');
  const { out, log } = await run([], ['4', '1', 'habitudes', ''], { XDG_CONFIG_HOME: cfg });
  assert.match(out, /4\) Retirer un projet de la factory/);
  assert.match(out, / 1\) habitudes/);
  assert.doesNotMatch(out, /\) factory\b/); // the factory itself is never offered
  assert.match(log, /repo archive phoibe\/habitudes --yes/);
  assert.ok(!existsSync(file), 'the saved routine token is forgotten');
  assert.match(out, /Supprimez la routine « Factory - habitudes »/);
  assert.match(out, /vercel\.com/);
  assert.match(out, /Unarchive this repository/);
  assert.doesNotMatch(log, /repo delete/);
});

test('removing needs the project name typed back: a wrong name changes nothing', async () => {
  const { out, log } = await run(['retirer', 'habitudes'], ['habitude']);
  assert.match(out, /rien n'a été fait/);
  assert.doesNotMatch(log, /repo archive/);
});

test('the factory repository itself can never be removed', async () => {
  await assert.rejects(run(['retirer', 'factory'], ['factory']),
    (e) => /ne se retire pas/.test(`${e.stdout}${e.stderr}`));
});

test('when GitHub refuses the archive, it says so and keeps the routine token', async () => {
  const cfg = mkdtempSync(join(tmpdir(), 'factory-cfg-'));
  mkdirSync(join(cfg, 'factory', 'routines'), { recursive: true });
  const file = join(cfg, 'factory', 'routines', 'phoibe_habitudes');
  writeFileSync(file, 'FACTORY_ROUTINE_TOKEN=t\n');
  await assert.rejects(run(['retirer', 'habitudes'], ['habitudes'], { XDG_CONFIG_HOME: cfg, FAKE_ARCHIVE_FAILS: '1' }),
    (e) => /a refusé d'archiver/.test(`${e.stdout}${e.stderr}`));
  assert.ok(existsSync(file));
});

test('an adoption stopped halfway is listed again, and a saved routine can be typed again', async () => {
  const cfg = mkdtempSync(join(tmpdir(), 'factory-cfg-'));
  mkdirSync(join(cfg, 'factory', 'routines'), { recursive: true });
  const file = join(cfg, 'factory', 'routines', 'phoibe_vieux-site');
  writeFileSync(file, 'FACTORY_ROUTINE_URL=https://typo.test/fire\nFACTORY_ROUTINE_TOKEN=mauvais\n');
  const { out, log } = await run([], ['2', '2', '', 'n', 'o', 'https://bon.test/fire', 'bon-jeton', '', '', ''],
    { XDG_CONFIG_HOME: cfg, FAKE_INSTALLED: 'phoibe/vieux-site/contents/factory.config.json' });
  assert.match(out, / 2\) vieux-site {2}\(adoption à terminer\)/);
  assert.doesNotMatch(out, /\) habitudes/);
  assert.match(readFileSync(file, 'utf8'), /FACTORY_ROUTINE_TOKEN=bon-jeton/);
  assert.match(log, /issue create -R phoibe\/vieux-site/);
});

test('resuming keeps the saved routine by default and never opens a second framing issue', async () => {
  const cfg = mkdtempSync(join(tmpdir(), 'factory-cfg-'));
  mkdirSync(join(cfg, 'factory', 'routines'), { recursive: true });
  writeFileSync(join(cfg, 'factory', 'routines', 'phoibe_mon-appli'), 'FACTORY_ROUTINE_URL=https://ok.test/fire\nFACTORY_ROUTINE_TOKEN=garde\n');
  const { out, log } = await run(['adopter', 'mon-appli'], ['', '', '', ''], { XDG_CONFIG_HOME: cfg, FAKE_FRAMED: 'phoibe/mon-appli' });
  assert.doesNotMatch(out, /Collez l'URL/);
  assert.match(out, /Cadrage déjà ouvert : https:\/\/github\.com\/phoibe\/mon-appli\/issues\/5/);
  assert.doesNotMatch(log, /issue create/);
  assert.match(out, /C'est prêt/);
});
// Issue #958: the setup installs the project's runners on the dev server itself, over ssh.
const ANSWERS = ['', 'o', 'https://example.test/fire', 'tok', '', ''];
const sshArgs = (log) => [...log.matchAll(/^ssh<(.*)>$/gm)].map((m) => m[1]);
const saved = (cfg) => join(cfg, 'factory', 'dev-server');

test('a private project gets its runners over ssh; the server address is asked once and kept on this computer', async () => {
  const cfg = mkdtempSync(join(tmpdir(), 'factory-cfg-'));
  const first = await run(['adopter', 'mon-appli'], [...ANSWERS, ' pierre@mon-serveur '], { XDG_CONFIG_HOME: cfg });
  const args = sshArgs(first.log);
  assert.ok(args.includes('pierre@mon-serveur'));
  assert.ok(args.includes('-t'), 'the server can ask its questions in this window');
  assert.match(args.at(-1), /factory\/stable\/scripts\/dev-server\.sh/);
  assert.match(args.at(-1), /phoibe\/mon-appli/);
  assert.equal(readFileSync(saved(cfg), 'utf8').trim(), 'pierre@mon-serveur');
  assert.equal(statSync(saved(cfg)).mode & 0o077, 0);
  assert.doesNotMatch(first.log, /^gh .*mon-serveur/m, 'never sent to GitHub');
  assert.doesNotMatch(first.out, /collez-y|coller/i);
  const second = await run(['adopter', 'autre-appli'], ANSWERS, { XDG_CONFIG_HOME: cfg });
  assert.doesNotMatch(second.out, /Adresse de votre serveur/);
  assert.match(sshArgs(second.log).at(-1), /phoibe\/autre-appli/);
});

test('the command sent to the server fails when the install script cannot be downloaded, and runs it otherwise', async () => {
  const { log } = await run(['adopter', 'mon-appli'], [...ANSWERS, 'pierre@mon-serveur']);
  const remote = sshArgs(log).at(-1);
  const bin = mkdtempSync(join(tmpdir(), 'factory-remote-'));
  writeFileSync(join(bin, '.bash_profile'), `PATH="${bin}:$PATH"\n`); // a login shell may reset PATH
  const curl = (body) => writeFileSync(join(bin, 'curl'), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  const remotely = () => execFileSync('sh', ['-c', remote], { env: { ...process.env, HOME: bin, PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  curl(`echo 'echo "installs $1"'`);
  assert.equal(remotely().trim(), 'installs phoibe/mon-appli');
  curl('exit 22');
  assert.throws(remotely);
});

test('a server that cannot be reached never stops the setup: it says how to finish, and asks the address again next time', async () => {
  const { out, cfg } = await run(['adopter', 'mon-appli'], [...ANSWERS, 'pierre@mon-serveur'], { FAKE_SSH_EXIT: '255' });
  assert.match(out, /factory\.sh\) adopter phoibe\/mon-appli/);
  assert.match(out, /C'est prêt/);
  assert.ok(!existsSync(saved(cfg)));
});

test('an install that stops on the server is said, and the address that answered is kept', async () => {
  const { out, cfg } = await run(['adopter', 'mon-appli'], [...ANSWERS, 'pierre@mon-serveur'], { FAKE_SSH_EXIT: '1' });
  assert.match(out, /factory\.sh\) adopter phoibe\/mon-appli/);
  assert.match(out, /C'est prêt/);
  assert.ok(existsSync(saved(cfg)));
});

test('an address that is no address never reaches ssh, and none given skips the install', async () => {
  for (const address of ['-oProxyCommand=id', 'pierre@-oProxyCommand=id', 'serveur;id', 'pierre@mon serveur', '']) {
    const { out, log, cfg } = await run(['adopter', 'mon-appli'], [...ANSWERS, address]);
    assert.deepEqual(sshArgs(log), [], address);
    assert.ok(!existsSync(saved(cfg)));
    assert.match(out, /factory\.sh\) adopter phoibe\/mon-appli/);
    assert.match(out, /C'est prêt/);
  }
});

test('a private project is reminded to tick it in the « factory runners » key, with the link (issue #504)', async () => {
  const { out } = await run(['adopter', 'mon-appli'], ['', 'o', 'https://example.test/fire', 'tok', '', '', '']);
  assert.match(out, /Pensez à cocher ce projet dans la clé factory runners, sinon il tournera sur les machines GitHub payantes/);
  assert.match(out, /https:\/\/github\.com\/settings\/personal-access-tokens/);
});

test('a public project gets no dev-server reminder', async () => {
  const { out, log } = await run(['adopter', 'mon-appli'], ['', 'o', 'https://example.test/fire', 'tok', '', '', ''], { FAKE_PUBLIC: 'phoibe/mon-appli' });
  assert.deepEqual(sshArgs(log), []);
  assert.match(out, /C'est prêt/);
  assert.doesNotMatch(out, /dev-server\.sh|serveur de dev|factory runners/);
});

// Issue #962: the owner's one « oui » for the production server, from this computer.
const KEY = `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${'P'.repeat(43)}`;
const FORGED = `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${'F'.repeat(43)}`;
const production = (keys = '') => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-prod-'));
  if (keys) { mkdirSync(join(dir, '.ssh')); writeFileSync(join(dir, '.ssh', 'authorized_keys'), keys); }
  return { dir, keys: () => { try { return readFileSync(join(dir, '.ssh', 'authorized_keys'), 'utf8'); } catch { return ''; } } };
};
// What the dev server answers, run after run: [text printed, exit code].
const serverRuns = (...runs) => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-runs-'));
  runs.forEach(([out, code], i) => { writeFileSync(join(dir, `${i + 1}.out`), out); writeFileSync(join(dir, `${i + 1}.exit`), String(code)); });
  return dir;
};
const NO_ACCESS = [`texte\r\nFACTORY-MISE-EN-LIGNE sans-acces ${KEY}\r\nFACTORY-MISE-EN-LIGNE sans-acces ${FORGED}\r\n`, 3];
const KNOWN = `[prod.example]:2222 ssh-ed25519 ${HOST_KEY}\n`;
const deploying = (answers, env, first = NO_ACCESS) => run(['mise-en-ligne', 'mon-appli'], ['pierre@mon-serveur', ...answers],
  { KNOWN_HOSTS: KNOWN, FAKE_SERVER: 'deploy@prod.example:2222', FAKE_SSH_RUNS: serverRuns(first, ["C'est prêt\n", 0]), ...env });
const toServer = (log) => sshArgs(log).filter((a) => a.includes('dev-server.sh'));

const GUARDED = `restrict,command="~/.factory/garde-fou 4242" ${KEY} factory-ml-4242`;

test('one « oui » adds the project key alone on the production server, then the server checks everything', async () => {
  const prod = production('ssh-rsa AAAAowner pierre'); // no line break at its end
  const { out, log } = await deploying(['oui'], { FAKE_PRODUCTION: prod.dir });
  for (const shown of ['prod.example', 'SHA256:empreinte-de-test', 'deploy', GUARDED, '/srv/mon-appli.git', '/srv/mon-appli/VERSION']) assert.ok(out.slice(0, out.indexOf('oui/non')).includes(shown), shown);
  const lines = prod.keys().trim().split('\n');
  assert.equal(lines[0], 'ssh-rsa AAAAowner pierre');
  assert.equal(lines.length, 2);
  assert.equal(lines[1], GUARDED);
  assert.ok(!prod.keys().includes(FORGED));
  assert.equal(toServer(log).length, 2);
  assert.ok(toServer(log)[1].includes(`--empreinte=ssh-ed25519:${HOST_KEY}`));
  assert.ok(sshArgs(log).includes('StrictHostKeyChecking=yes'));
  assert.match(out, /C'est prêt/);
  assert.doesNotMatch(log, /secret set|issue create|repo clone|workflow run/, 'nothing else of the install');
});

test('anything but « oui » adds nothing on the production server, and never says « prêt »', async () => {
  for (const answer of ['non', '', 'o']) {
    const prod = production();
    const { out, log } = await deploying([answer], { FAKE_PRODUCTION: prod.dir });
    assert.equal(prod.keys(), '');
    assert.ok(!sshArgs(log).includes('deploy@prod.example'));
    assert.equal(toServer(log).length, 1);
    assert.match(out, /pas encore prête/);
    assert.doesNotMatch(out, /C'est prêt/);
  }
});

test('a key already there with a free session goes behind the guard, never twice', async () => {
  const prod = production(`restrict,pty ${KEY} factory-ml-1\n`);
  await deploying(['oui'], { FAKE_PRODUCTION: prod.dir });
  assert.equal(prod.keys(), `${GUARDED}\n`);
});

test('an administrator account on production is refused, nothing added', async () => {
  for (const env of [{ FAKE_PROD_UID: '0' }, { FAKE_PROD_GROUPS: 'deploy sudo' }, { FAKE_PROD_SUDO: '0' }]) {
    const prod = production();
    const { out } = await deploying(['oui'], { FAKE_PRODUCTION: prod.dir, ...env });
    assert.equal(prod.keys(), '');
    assert.match(out, /administrateur/);
    assert.doesNotMatch(out, /C'est prêt/);
  }
});

test('an account the owner cannot enter: the administrator command is given to paste, never run, and it works', async () => {
  const { out, log } = await deploying(['oui', ''], {});
  assert.match(out, /useradd .*deploy/);
  assert.equal(toServer(log).length, 2);
  // From « sudo -u deploy » to the last argument, as the owner copies it.
  const line = out.replaceAll('\r', '').match(/^sudo -u deploy[^]*? SHA256:\S+$/m)[0];
  const prod = production();
  const bin = mkdtempSync(join(tmpdir(), 'factory-admin-'));
  writeFileSync(join(bin, 'sudo'), `#!/bin/bash\n[ "$1" = -u ] || exit 1\nshift 2; [ "$1" = -H ] && shift\nexec "$@"\n`, { mode: 0o755 });
  execFileSync('bash', ['-c', line], { env: { HOME: prod.dir, PATH: `${bin}:${resolve('test/fixtures/fake-production')}:/usr/bin:/bin` } });
  assert.equal(prod.keys(), `${GUARDED}\n`);
});

test('a production server this computer knows under another key stops before the question', async () => {
  const prod = production();
  const { out } = await deploying(['oui'], { FAKE_PRODUCTION: prod.dir, KNOWN_HOSTS: '[prod.example]:2222 ssh-ed25519 AAAAother\n' });
  assert.equal(prod.keys(), '');
  assert.doesNotMatch(out, /oui\/non|C'est prêt/);
});

test('no question when the access is there, when the key has another shape or the address is refused', async () => {
  for (const [first, env] of [
    [[`FACTORY-MISE-EN-LIGNE acces ${KEY}\nFACTORY-MISE-EN-LIGNE sans-acces ${FORGED}\n`, 3], {}],
    [["FACTORY-MISE-EN-LIGNE sans-acces ssh-ed25519 AAAA';id;'\n", 3], {}],
    [NO_ACCESS, { FAKE_SERVER: 'root@prod.example' }], [NO_ACCESS, { FAKE_REPOSITORY: '' }], [NO_ACCESS, { FAKE_VERSION_FILE: '/srv/../etc/shadow' }],
    [NO_ACCESS, { FAKE_VERSION_FILE: '/srv/mon-appli.git' }], [NO_ACCESS, { FAKE_SERVER: 'a@-oProxyCommand=id' }],
  ]) {
    const prod = production();
    const { out } = await deploying(['oui'], { FAKE_PRODUCTION: prod.dir, ...env }, first);
    assert.equal(prod.keys(), '');
    assert.doesNotMatch(out, /oui\/non|C'est prêt/);
  }
});

// Issue #976: the fingerprint of a server this computer does not know comes from the server itself.
test('an unknown production server: the fingerprint read on it is asked first, and must be the one seen from here', async () => {
  for (const [pasted, added] of [['256 SHA256:empreinte-de-test root@prod (ED25519)', true], ['SHA256:empreinte-de-test', true], ['256 SHA256:une-autre root@prod (ED25519)', false], ['', false]]) {
    const prod = production();
    const { out } = await deploying([pasted, 'oui'], { FAKE_PRODUCTION: prod.dir, KNOWN_HOSTS: '' });
    assert.equal(prod.keys(), added ? `${GUARDED}\n` : '', pasted);
    assert.match(out, /ssh-keygen -lf \/etc\/ssh\/ssh_host_ed25519_key\.pub/);
    if (!added) { assert.doesNotMatch(out, /oui\/non|C'est prêt/); assert.ok(!out.replaceAll('SHA256:une-autre', '').includes('SHA256:'), 'never shown before'); }
  }
});

test('a server that refuses the addition (guard of another shape, other fingerprint) gets no other try', async () => {
  for (const [keys, env] of [[`command="git-shell" ${FORGED} x\n`, {}], ['ssh-rsa AAAA x\n', { FAKE_PROD_FINGERPRINT: 'SHA256:une-autre' }]]) {
    const prod = production(keys);
    const { out, log } = await deploying(['oui'], { FAKE_PRODUCTION: prod.dir, ...env });
    assert.equal(prod.keys(), keys);
    assert.equal(toServer(log).length, 1);
    assert.match(out, /pas encore prête/);
    assert.doesNotMatch(out, /useradd|C'est prêt/);
  }
});

test('adopting a project that deploys itself says « prêt » only when its deployment is', async () => {
  const env = (code) => ({ FAKE_SSH_RUNS: serverRuns(['Pas encore prêt\n', code]) });
  const not = await run(['adopter', 'mon-appli'], [...ANSWERS, 'pierre@mon-serveur'], env(3));
  assert.doesNotMatch(not.out, /C'est prêt/);
  assert.match(not.out, /mise-en-ligne phoibe\/mon-appli/);
  assert.ok(existsSync(saved(not.cfg)));
  assert.match((await run(['adopter', 'mon-appli'], [...ANSWERS, 'pierre@mon-serveur'], env(0))).out, /C'est prêt/);
});

test('« mise-en-ligne » has nothing to prepare for a public project', async () => {
  const { log, out } = await run(['mise-en-ligne', 'mon-appli'], [], { FAKE_PUBLIC: 'phoibe/mon-appli' });
  assert.deepEqual(sshArgs(log), []);
  assert.doesNotMatch(out, /C'est prêt/);
});

});
