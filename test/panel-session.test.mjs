import { test } from 'node:test';
import assert from 'node:assert/strict';
import { all, files, fn, resets } from './panel-source.mjs';

test('la remise à zéro de la session est écrite une seule fois et vide les caches et le suivi en direct', () => {
  const reset = fn('resetSession');
  assert.ok(reset, 'resetSession doit exister');
  assert.equal(all.split('function resetSession(').length - 1, 1, 'une seule remise à zéro');
  assert.match(reset, /for \(const reset of resets\) reset\(\);/, 'elle lance ce que chaque écran a déclaré');
  const path = reset + resets.join('\n');
  for (const part of ['etags.clear()', 'boards.clear()', 'clearTimeout(live.timer)', 'clearInterval(live.tick)', 'store.del(TOKEN_KEY)', 'store.del(READ_TOKEN_KEY)']) assert.ok(path.includes(part), part);
  assert.equal(all.split('boards.clear()').length - 1, 1, 'plus aucune copie de la remise à zéro');
});

test('jeton expiré, déconnexion et refus au démarrage passent tous par resetSession', () => {
  assert.match(fn('sessionExpired'), /resetSession\(\)/);
  assert.match(all, /\$\('logout'\)\.addEventListener\('click', \(\) => \{\s*resetSession\(\{ forget: true \}\)/);
  assert.match(fn('start'), /err\.status !== 401[^]*resetSession\(\)/);
});

test('chaque lecture de GitHub renvoie à la connexion quand le jeton est refusé', () => {
  for (const name of ['api', 'cachedGet', 'loadProjects']) assert.match(fn(name), /res\.status === 401\) sessionExpired\(\)/, name);
  assert.match(files['screen-chat.mjs'], /const chatGet = \(path\) => cachedGet\(path, chat\.etags\)/, 'the chat reads through cachedGet');
});

test('le compteur des lancements du jour relit les événements avec leur ETag (un « 304 » ne coûte rien)', () => {
  const runs = fn('refreshRuns');
  assert.match(runs, /cachedGet\(`\/repos\/\$\{p\.repo\.full_name\}\/issues\/events/);
  assert.doesNotMatch(runs, /await api\(/);
});

test('se déconnecter efface aussi les noms de projets gardés ; un jeton expiré garde le projet ouvert et les réponses déjà lues', () => {
  const reset = fn('resetSession');
  assert.match(reset, /if \(forget\) for \(const k of sessionKeys\(store\.keys\(\)\)\) store\.del\(k\)/);
  assert.match(fn('sessionExpired'), /resetSession\(\);/);
  const always = reset.replace(/if \(forget\)[^\n]*\n/, '') + resets.join('\n');
  assert.doesNotMatch(always, /PROJECT_KEY\)|SEEN_KEY|pendingKey|sessionKeys/, 'outside a logout, the stored project names stay');
});

test('un projet devenu introuvable ne bloque pas le compteur des lancements du jour', () => {
  assert.match(fn('refreshRuns'), /e\.status === 404\) return \{ data: \[\] \}/);
});

test('la remise à zéro vit dans la partie commune ; chaque écran y déclare la sienne', () => {
  assert.match(files['common.mjs'], /export function resetSession\(/);
  const declaring = Object.keys(files).filter((f) => /^onReset\(\(\) => \{$/m.test(files[f])).sort();
  assert.deepEqual(declaring, ['contract-box.mjs', 'github.mjs', 'screen-board.mjs', 'screen-chat-key.mjs', 'screen-chat.mjs', 'screen-gauges.mjs', 'screen-general.mjs', 'screen-header.mjs', 'screen-pile.mjs', 'screen-projects.mjs', 'screen-rules.mjs', 'screen-usage.mjs', 'suite.mjs', 'wake-banner.mjs']);
});

test('après un retour à la connexion, le projet qui s\'ouvre montre toujours « Suivi » (issue #590)', () => {
  // resetSession forgets the open project: the next open is a first open, which counts as a switch.
  assert.match(fn('resetSession'), /app\.current = null/);
  const open = fn('openProject');
  assert.match(open, /const switched = !app\.current \|\| app\.current\.repo\.full_name !== next\.repo\.full_name;/);
  assert.match(open, /if \(switched\) selectTab\('board'\);/);
});

// ---- Memory kept across a sign-out (#431, #414, #546, #496) -----------------------------------------------------
// Every module-level binding the panel changes at run time (a `let`, a `new Map`/`new Set`, an array or an object the code
// writes into) is session state unless said otherwise: a sign-out (or an expired token) must clear it, or the next session
// starts with the previous one's folds, timers, pauses, settings or project data.
// A name that really must outlive a sign-out is written here, one line each, with its reason.
const SURVIVES = {
  'app.mjs': {
    refusalTimer: 'the new-version strip\'s sentence, about this page\'s unsaved work, not about an account',
    watching: 'the new-version watcher is started once per page load, whoever signs in',
    retryTimer: 'the connection retry checks that the session that planned it is still the one signed in before it runs',
  },
  'common.mjs': {
    toastPlacers: 'registered once at load by the screens, not session data',
    holders: 'registered once at load by the screens, not session data',
    watchers: 'registered once at load by the screens, not session data',
    actions: 'registered once at load by the screens, not session data',
    boardGate: 'held again at every project open, and opens by itself after BOARD_FIRST_MS at most',
    gateOpener: 'held again at every project open, and opens by itself after BOARD_FIRST_MS at most',
  },
  'screen-chat-key.mjs': {
    template: 'chat-server.json as the deployment published it: a public file, the same for every account (issue #737)',
    configured: 'whether the deployment published chat-server.json: a public file, the same for every account (issue #737)',
  },
  'screen-chat.mjs': {
    decidingAnywhere: 'a creation still on its way, removed by its own finally: clearing it earlier would offer a second creation',
    streaming: 'an answer still arriving, removed by its own finally: clearing it earlier would let a redraw cut the stream',
  },
  'screen-general.mjs': {
    savingGeneral: 'a save still on its way, set back by its own finally: clearing it earlier would let a second tap send it twice',
  },
  'screen-projects.mjs': {
    saves: 'a counter that only grows: a check started before the sign-out compares it, a reset could hide a save',
    dotsBusy: 'a round still on its way, set back by its own finally (which drops the old session\'s answers): never two rounds at once',
  },
  'screen-rules.mjs': {
    runnerRound: 'a counter that only grows: a round still on its way must never pass for a newer one',
    savingRules: 'a save still on its way, set back by its own finally: clearing it earlier would let a second tap send it twice',
  },
};

const escape = (s) => s.replace(/\$/g, '\\$');
const word = (name) => new RegExp(`(?<![\\w$])${escape(name)}(?![\\w$])`);
const capitals = (name) => /^[A-Z][A-Z0-9_]*$/.test(name);
// Drops comments, strings and everything inside brackets, so only the top-level `a = …, b = …` of a `let` line are left.
const strip = (s) => {
  let t = s.replace(/\/\/.*$/, '').replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, '""');
  for (let prev; prev !== t;) { prev = t; t = t.replace(/\([^()]*\)|\[[^[\]]*\]|\{[^{}]*\}/g, '0'); }
  return t.replace(/[([{].*$/, '');
};

// Every module-level mutable binding of the panel: each name of a top-level `let` line, each top-level `const x = new
// Map(`/`new Set(`, and each top-level `const x = […]`/`{…}` the code writes into. Names in capitals are constants.
function sessionState(sources) {
  const code = Object.values(sources).join('\n');
  const found = [];
  for (const [file, src] of Object.entries(sources)) {
    src.split('\n').forEach((text, i) => {
      const declared = text.match(/^(?:export )?let (.*)$/);
      if (declared) {
        for (const part of strip(declared[1]).split(',')) {
          const name = part.match(/^\s*([\w$]+)/)?.[1];
          if (name && !capitals(name)) found.push({ file, line: i + 1, name });
        }
        return;
      }
      const c = text.match(/^(?:export )?const ([\w$]+) = (new (?:Map|Set|WeakMap|WeakSet)\(|\[|\{)/);
      if (!c || capitals(c[1])) return;
      const n = escape(c[1]);
      const lead = '(?<![\\w$.])';
      const written = c[2].startsWith('new') || new RegExp([
        `${lead}${n}(?:\\.[\\w$]+)+ (?:=|\\+=|-=|\\|\\|=|\\?\\?=)(?!=)`, // x.y = …
        `${lead}${n}\\[[^\\]]+\\] (?:=|\\+=|-=)(?!=)`, // x[k] = …
        `Object\\.assign\\(${n}\\b`,
        `${lead}${n}(?:\\.[\\w$]+)*\\.(?:set|add|push|unshift|splice|pop|shift|clear|delete)\\(`, // x.push(…), x.y.set(…)
        `(?:\\+\\+|--)${n}\\.|${lead}${n}(?:\\.[\\w$]+)+(?:\\+\\+|--)`,
      ].join('|')).test(code);
      if (written) found.push({ file, line: i + 1, name: c[1] });
    });
  }
  return found;
}

test('chaque mémoire du panneau est vidée à la déconnexion, ou dit pourquoi elle survit (#431, #414, #546, #496)', () => {
  // The reset path: resetSession, every onReset block, and the functions they call.
  let path = fn('resetSession') + resets.join('\n');
  for (const called of new Set([...path.matchAll(/(?<![\w$.])([a-zA-Z_$][\w$]*)\(/g)].map((m) => m[1]))) path += fn(escape(called));
  const state = sessionState(files);
  const problems = [];
  for (const { file, line, name } of state) {
    if (Object.hasOwn(SURVIVES[file] || {}, name) || word(name).test(path)) continue;
    problems.push(`panel/${file}:${line} "${name}" is state kept in memory that a sign-out never clears: the next session would start with it. Clear it in this file's onReset(() => { … }) block (resetSession in panel/common.mjs runs every one); or, if it really must outlive a sign-out (registered once at load, not account or project data), add it to SURVIVES in test/panel-session.test.mjs with the reason.`);
  }
  for (const [file, names] of Object.entries(SURVIVES)) for (const name of Object.keys(names)) {
    if (!state.some((s) => s.file === file && s.name === name)) problems.push(`SURVIVES in test/panel-session.test.mjs lists "${name}" for panel/${file}, which no longer holds it: remove that line.`);
  }
  assert.deepEqual(problems, []);
  // retryTimer survives only because its retry is dropped after a sign-out:
  assert.match(files['app.mjs'], /const owner = app\.token;[^\n]*\n\s*retryTimer = setTimeout\(\(\) => \{ if \(app\.token === owner\) start\(\)/);
});
