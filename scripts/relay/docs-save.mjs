// Part of the relay engine (scripts/relay.mjs): the save of the documents an agent at the « Préparer » level left in a
// local commit (issue #735, ADR 0054). Run by relay.yml's docs-save job, a key job the agent never touches: it reads the
// agent's branch from a git bundle into a bare repository (no working tree is ever written), judges what the branch
// changes against its merge base (lib/docs-save.mjs), then pushes one commit of the factory and opens the PR itself,
// or refuses, says why on the card and blocks it.
import { execFileSync } from 'node:child_process';
import { L, NOTHING_TO_TEST_MARKER } from '../lib/labels.mjs';
import { workBranch } from '../lib/config-core.mjs';
import { visibleText } from '../lib/trust.mjs';
import { saveKind, saveProblems } from '../lib/docs-save.mjs';
import { PROJECT_WORKFLOW, say, inPlace } from './shared.mjs';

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

export function docsSavePart(ctx) {
  const { gh, config, log, sleep } = ctx;
  const mergeDocsPr = (...a) => ctx.mergeDocsPr(...a);

  // `origin`: where the project is fetched from and pushed to (relay.mjs gives its https address, the token going in
  // `gitEnv` as a header, never on a command line). `workDir`: an empty folder for the bare repository.
  // `stage`: the run's stage, from the payload the factory wrote. A stack sheet comes only from the stack stage (its PR
  // closes the issue), documents only from the other ones.
  async function docsSave({ bundlePath, branch, issue, stage, origin, workDir, gitEnv = {} }) {
    let kind = saveKind(branch, issue);
    if (kind && (kind === 'stack') !== (stage === 'stack')) kind = null;
    if (!kind) { log(`docs save: ${JSON.stringify(String(branch))} is not a branch the factory saves for #${issue} at stage ${JSON.stringify(String(stage))}`); return { saved: false, refused: [] }; }
    const git = (...args) => execFileSync('git', [...SAFE, ...args], { cwd: workDir, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...gitEnv }, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).toString();
    const def = (await gh.getRepo())?.default_branch || 'main';
    const target = workBranch(config.production, def);
    git('init', '-q', '--bare', '.');
    // The project first: a failure here is GitHub's, thrown and replayed later (nothing was written yet).
    git('fetch', '-q', origin, ...[...new Set([def, target])].map((b) => `+refs/heads/${b}:refs/remotes/origin/${b}`));
    const refuse = async (refused) => {
      log(`docs save of ${branch} refused: ${refused.length} path(s)`);
      await inPlace({ sleep, log }, `docs save refusal on #${issue}`, () => gh.comment(issue, say(refusalText(refused))));
      await inPlace({ sleep, log }, `blocked label on #${issue}`, () => gh.addLabels(issue, [L.blocked]));
      return { saved: false, refused };
    };
    let base;
    try {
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

  return { docsSave };
}
