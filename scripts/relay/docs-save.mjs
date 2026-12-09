// Part of the relay engine (scripts/relay.mjs): the save of the documents an agent at the « Préparer » level left in a
// local commit (issue #735, ADR 0054). Run by relay.yml's docs-save job, a key job the agent never touches: it reads the
// agent's branch from a git bundle into a bare repository (no working tree is ever written), judges what the branch
// changes against its merge base (lib/docs-save.mjs), then pushes one commit of the factory and opens the PR itself,
// or refuses, says why on the card and blocks it.
import { execFileSync } from 'node:child_process';
import { L, NOTHING_TO_TEST_MARKER } from '../lib/labels.mjs';
import { workBranch } from '../lib/config-core.mjs';
import { visibleText } from '../lib/trust.mjs';
import { saveKind, saveProblems, assetProblems, isImageBytes, isBundleFile } from '../lib/docs-save.mjs';
import { markGitHubDown } from '../lib/ratelimit.mjs';
import { PROJECT_WORKFLOW, SHOTS_BRANCH, say, inPlace } from './shared.mjs';

const BOT = ['-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com', '-c', 'commit.gpgsign=false'];
const SAFE = ['-c', 'transfer.fsckObjects=true', '-c', 'core.hooksPath=/dev/null'];
const STACK_SENTENCE = 'La fiche stack technique du projet : vous la verrez avec le bouton « Stack technique » du panneau.';

// An agent-written path shown in a message: no HTML comment, backtick nor control character survives, and a long one is cut.
export const shownPath = (p) => {
  const clean = visibleText(p).replace(/[`<>\u0000-\u001f\u007f]/g, '?');
  return clean.length > 120 ? `${clean.slice(0, 117)}…` : clean;
};

export function refusalText(paths) {
  const list = paths.length ? paths.slice(0, 5).map((p) => `\`${shownPath(p)}\``).join(', ') + (paths.length > 5 ? '…' : '') : 'enregistrement illisible';
  return "Je n'ai pas enregistré les documents de cette étape : sur le moteur « GitHub Actions », elle n'a le droit d'enregistrer que les documents du projet, "
    + `et l'enregistrement contenait autre chose (${list}). Rien n'a été modifié dans le projet. Répondez ici pour que je reprenne, `
    + "ou passez le « Moteur des agents » sur « Cloud Claude » dans Paramètres si cette étape doit vraiment toucher au code.";
}

export function assetsRefusalText(paths) {
  const list = paths.length ? paths.slice(0, 5).map((p) => `\`${shownPath(p)}\``).join(', ') + (paths.length > 5 ? '…' : '') : 'enregistrement illisible';
  return "Je n'ai pas publié les images des variantes : sur le moteur « GitHub Actions », je ne publie à cette étape que des images "
    + `de cette demande, et l'enregistrement contenait autre chose (${list}). Leurs liens ne s'afficheront pas : `
    + 'répondez en choisissant d\'après leur description, ou demandez-moi de les décrire en mots.';
}

// A save judged good that GitHub then refused or never finished (review of #735): said on the card, never a silent failure.
export const FAILED_TEXT = "Je n'ai pas pu enregistrer les documents de cette étape : GitHub a refusé l'enregistrement ou n'a pas répondu. "
  + "Ils n'ont peut-être pas tous été enregistrés. Répondez ici pour que je reprenne.";
export const ASSETS_FAILED_TEXT = "Je n'ai pas pu publier les images des variantes : GitHub a refusé l'envoi ou n'a pas répondu. Leurs liens ne "
  + "s'afficheront pas : répondez en choisissant d'après leur description, ou demandez-moi de les décrire en mots.";

// A git command on the project itself (origin), before anything was written: its failure is GitHub's, replayed later.
const fromProject = (fn) => { try { return fn(); } catch (e) { throw markGitHubDown(e); } };

export function docsSavePart(ctx) {
  const { gh, config, log, sleep } = ctx;
  const mergeDocsPr = (...a) => ctx.mergeDocsPr(...a);

  // `origin`: where the project is fetched from and pushed to (relay.mjs gives its https address, the token going in
  // `gitEnv` as a header, never on a command line). `workDir`: an empty folder for the bare repository.
  // `stage`: the run's stage, from the payload the factory wrote. A stack sheet comes only from the stack stage (its PR
  // closes the issue), documents only from the other ones.
  async function docsSave({ bundlePath, branch, issue, stage, origin, workDir, gitEnv = {} }) {
    if (branch === SHOTS_BRANCH) return assetsSave({ bundlePath, issue, origin, workDir, gitEnv });
    let kind = saveKind(branch, issue);
    if (kind && (kind === 'stack') !== (stage === 'stack')) kind = null;
    if (!kind) { log(`docs save: ${JSON.stringify(String(branch))} is not a branch the factory saves for #${issue} at stage ${JSON.stringify(String(stage))}`); return { saved: false, refused: [] }; }
    const git = (...args) => execFileSync('git', [...SAFE, ...args], { cwd: workDir, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...gitEnv }, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).toString();
    const def = (await gh.getRepo())?.default_branch || 'main';
    const target = workBranch(config.production, def);
    git('init', '-q', '--bare', '.');
    // The project first: a failure here is taken for GitHub's (markGitHubDown), so the job ends on its rate limit step
    // and the tick re-runs it (nothing was written yet).
    fromProject(() => git('fetch', '-q', origin, ...[...new Set([def, target])].map((b) => `+refs/heads/${b}:refs/remotes/origin/${b}`)));
    const refuse = async (refused) => {
      log(`docs save of ${branch} refused: ${refused.length} path(s)`);
      await inPlace({ sleep, log }, `docs save refusal on #${issue}`, () => gh.comment(issue, say(refusalText(refused))));
      await inPlace({ sleep, log }, `blocked label on #${issue}`, () => gh.addLabels(issue, [L.blocked]));
      return { saved: false, refused };
    };
    let base;
    try {
      if (!isBundleFile(bundlePath)) throw new Error('not a plain git bundle file');
      git('bundle', 'verify', '-q', bundlePath);
      git('fetch', '-q', bundlePath, `+refs/heads/${branch}:refs/factory/incoming`);
      base = git('merge-base', `refs/remotes/origin/${target}`, 'refs/factory/incoming').trim();
    } catch (e) {
      log(`docs save: bundle of ${branch} unreadable (${String(e.stderr || e.message).trim().slice(0, 200)})`);
      return refuse([]);
    }
    const diff = git('diff', '--raw', '--no-renames', '-z', base, 'refs/factory/incoming');
    const refused = saveProblems(diff, kind);
    if (refused.length) return refuse(refused);
    if (!diff) { log(`docs save: ${branch} changes nothing`); return { saved: false, refused: [] }; }
    try {
      return await storeDocs({ git, kind, branch, issue, base, def, target, origin });
    } catch (e) {
      // Past the judgement, any failure is told on the card and blocks it, as a refusal does.
      log(`docs save of ${branch} failed: ${String(e.stderr || e.message).trim().slice(0, 200)}`);
      await inPlace({ sleep, log }, `docs save failure on #${issue}`, () => gh.comment(issue, say(FAILED_TEXT)));
      await inPlace({ sleep, log }, `blocked label on #${issue}`, () => gh.addLabels(issue, [L.blocked]));
      return { saved: false, refused: [], failed: true };
    }
  }

  // The branch judged good: one commit of the factory pushed, its PR opened, then merged (documents) or checked (stack).
  async function storeDocs({ git, kind, branch, issue, base, def, target, origin }) {
    const message = kind === 'docs' ? `docs: glossary and decisions (#${issue})` : `docs: stack sheet (#${issue})`;
    const commit = git(...BOT, 'commit-tree', 'refs/factory/incoming^{tree}', '-p', base, '-m', message).trim();
    git('push', '-q', '--force', origin, `${commit}:refs/heads/${branch}`);
    log(`docs save: ${branch} pushed (${commit.slice(0, 7)})`);
    // Past the push: every write is tried again in place, never replayed (a replay would push and post twice).
    let pr = null;
    await inPlace({ sleep, log }, `docs PR of ${branch}`, async () => {
      const open = ((await gh.pullsByHead(branch)) || []).find((p) => p.state === 'open' && p.head?.ref === branch);
      if (open) { pr = { number: open.number, opened: false }; return; }
      const body = kind === 'docs'
        ? `Glossaire et décisions écrits pendant les questions de la demande #${issue}. Enregistrés par la factory : ils ne contiennent que des documents.`
        : `${STACK_SENTENCE}\n${NOTHING_TO_TEST_MARKER}\n\nCloses #${issue}\n\nSaved by the factory from the agent's local commit (rights level « Préparer »): STACK.md only.`;
      const title = kind === 'docs' ? `Glossaire et décisions (#${issue})` : `Fiche stack technique (#${issue})`;
      const made = await gh.createPr(title, branch, target, body);
      pr = { number: made.number, opened: true };
    });
    if (!pr) return { saved: true, refused: [] };
    if (kind === 'docs') {
      await inPlace({ sleep, log }, `docs PR #${pr.number} merge`, () => mergeDocsPr(pr.number));
    } else {
      await inPlace({ sleep, log }, `checks label on #${pr.number}`, () => gh.addLabels(pr.number, [L.checks]));
      if (pr.opened) await inPlace({ sleep, log }, `stack PR link on #${issue}`, () => gh.comment(issue, say(`La fiche stack technique est prête dans la PR #${pr.number} : les contrôles automatiques la vérifient.`)));
      await inPlace({ sleep, log }, `checks of #${pr.number}`, () => gh.dispatch(PROJECT_WORKFLOW, def, { payload: JSON.stringify({ checksFor: pr.number }) }));
    }
    return { saved: true, refused: [], pr: pr.number };
  }

  // The prototype variants of the questions (scope check of #735): the images an agent at the « Préparer » level
  // committed on the local assets branch (shots.mjs publish --local). Pushed on the remote assets branch, at the same
  // paths, only when every change adds an image of this issue (assetProblems, then their first bytes); otherwise
  // nothing is pushed and the card is told, without being blocked (the images only illustrate a question).
  async function assetsSave({ bundlePath, issue, origin, workDir, gitEnv = {} }) {
    if (!Number.isInteger(issue) || issue <= 0) return { saved: false, refused: [] };
    const git = (args, env = {}) => execFileSync('git', [...SAFE, ...args], { cwd: workDir, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...gitEnv, ...env }, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
    const text = (...args) => git(args).toString().trim();
    git(['init', '-q', '--bare', '.']);
    // The remote branch, when there is one. Its first read fails as GitHub's (fromProject): replayed later, nothing
    // written yet. Its later reads, after a refused push, are part of the store: a failure there is told on the card.
    const remoteTip = () => {
      const listed = text('ls-remote', origin, `refs/heads/${SHOTS_BRANCH}`);
      if (!listed) return null;
      git(['fetch', '-q', origin, `+refs/heads/${SHOTS_BRANCH}:refs/remotes/origin/assets`]);
      return text('rev-parse', 'refs/remotes/origin/assets');
    };
    let tip = fromProject(remoteTip);
    const refuse = async (refused) => {
      log(`assets save for #${issue} refused: ${refused.length} path(s)`);
      await inPlace({ sleep, log }, `assets refusal on #${issue}`, () => gh.comment(issue, say(assetsRefusalText(refused))));
      return { saved: false, refused };
    };
    let base;
    try {
      if (!isBundleFile(bundlePath)) throw new Error('not a plain git bundle file');
      git(['bundle', 'verify', '-q', bundlePath]);
      git(['fetch', '-q', bundlePath, `+refs/heads/${SHOTS_BRANCH}:refs/factory/incoming`]);
      base = tip ? (() => { try { return text('merge-base', 'refs/remotes/origin/assets', 'refs/factory/incoming'); } catch { return null; } })() : null;
    } catch (e) {
      log(`assets save: bundle unreadable (${String(e.stderr || e.message).trim().slice(0, 200)})`);
      return refuse([]);
    }
    try {
      return await storeAssets({ git, text, base, tip, issue, origin, workDir, remoteTip, refuse });
    } catch (e) {
      log(`assets save for #${issue} failed: ${String(e.stderr || e.message).trim().slice(0, 200)}`);
      await inPlace({ sleep, log }, `assets failure on #${issue}`, () => gh.comment(issue, say(ASSETS_FAILED_TEXT)));
      return { saved: false, refused: [], failed: true };
    }
  }

  // The images judged good: pushed in one commit of the factory on the remote tip.
  async function storeAssets({ git, text, base, tip: firstTip, issue, origin, workDir, remoteTip, refuse }) {
    let tip = firstTip;
    const EMPTY = text('hash-object', '-t', 'tree', '--stdin', '-w');
    const diff = git(['diff', '--raw', '--no-renames', '--no-abbrev', '-z', base || EMPTY, 'refs/factory/incoming']).toString();
    const refused = assetProblems(diff, issue);
    if (refused.length) return refuse(refused);
    const added = [];
    const parts = diff.split('\0');
    for (let i = 0; i + 1 < parts.length; i += 2) {
      if (!parts[i]) continue;
      added.push({ blob: parts[i].split(' ')[3], path: parts[i + 1] });
    }
    if (!added.length) { log('assets save: nothing new'); return { saved: false, refused: [] }; }
    const fake = added.filter((a) => !isImageBytes(git(['cat-file', 'blob', a.blob]).subarray(0, 16))).map((a) => a.path);
    if (fake.length) return refuse(fake);
    // One commit of the factory on the remote tip, never the agent's own: its images only, at their paths. Another
    // PR's captures may land meanwhile: built again on the new tip, never forced.
    for (let attempt = 0; ; attempt++) {
      const index = { GIT_INDEX_FILE: `${workDir}/assets-index-${attempt}` };
      if (tip) git(['read-tree', tip], index); else git(['read-tree', '--empty'], index);
      // A path already on the branch: the same image is this save done before (a re-run), another one is refused.
      const there = (a) => (tip ? git(['ls-tree', tip, '--', a.path]).toString().trim().split(/\s+/)[2] || null : null);
      const known = added.map((a) => ({ ...a, there: there(a) }));
      const taken = known.filter((a) => a.there && a.there !== a.blob).map((a) => a.path);
      if (taken.length) return refuse(taken);
      const fresh = known.filter((a) => !a.there);
      if (!fresh.length) { log(`assets save: the images of #${issue} are already there`); return { saved: true, refused: [] }; }
      for (const a of fresh) git(['update-index', '--add', '--cacheinfo', `100644,${a.blob},${a.path}`], index);
      const tree = git(['write-tree'], index).toString().trim();
      const commit = text(...BOT, 'commit-tree', tree, ...(tip ? ['-p', tip] : []), '-m', `chore: prototype variants for #${issue}`);
      try {
        git(['push', '-q', origin, `${commit}:refs/heads/${SHOTS_BRANCH}`]);
        log(`assets save: ${fresh.length} image(s) of #${issue} pushed (${commit.slice(0, 7)})`);
        return { saved: true, refused: [] };
      } catch (e) {
        if (attempt >= 2) throw e;
        tip = remoteTip();
      }
    }
  }

  return { docsSave, storeDocs, assetsSave, storeAssets };
}
