# Limite du forfait atteinte (issue #633) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When Claude refuses a model because the owner's plan is full, the run stops at once, its card is set aside (« bloquée ») with one clear message, the phone rings once, the whole factory stops starting work on every project, and the cards start again at the announced end time (or at once when the owner answers).

**Architecture:** Detection happens where the refusal is seen. In the agent's cloud session, a new shipped script `agent/scripts/plan-limit.mjs` is run by the pilot when a sub-agent is refused, and by a new Claude Code `StopFailure` hook (matcher `rate_limit`) when the pilot itself is refused (a hook is a shell command: it runs even though the model is refused). The script saves the work branch, records the factory-wide pause in a hub file (`phoibe/factory`, branch `claude/factory-pause`, `pause.json`: the only place every project's relay can read, and the agent session the only writer that sees every project), writes a hidden note on the card's « Dernier lancement » comment and removes `factory:running`. The relay (new part `scripts/relay/pause.mjs`) turns that note into a set-aside card by reusing the saved-launch machinery of issue #383 (`<!-- factory-relaunch {…} -->` + `factory:relaunch`) with a `planLimit` field. It also gates every automatic launch while the pause lasts, starts the cards again when it ends, and handles a launch the routine itself refuses. The panel reads the same saved state for the card mention.

**Tech Stack:** dependency-free Node ES modules, `node --test`, Playwright e2e (`e2e/`), Claude Code hooks (`StopFailure`, verified present in Claude Code 2.1.332: input `{ hook_event_name: 'StopFailure', error: 'rate_limit'|'overloaded'|…, error_details, last_assistant_message, session_id, cwd }`, output ignored).

**Spec:** last `<!-- factory-spec -->` comment of issue #633 (« Spec (version 1) »); decisions in `docs/adr/0030-limite-du-forfait-arret-sans-changer-de-moteur-et-pause-de-toute-la-factory.md`; terms « Limite du forfait atteinte » and « Pause pour limite du forfait » already in `GLOSSARY.md`.

## Global Constraints

- Owner-facing copy in French, vouvoiement, exactly as written in Task 2. Always « limite du forfait atteinte », never « quota » (`test/vouvoiement.test.mjs` must still pass; Task 2 asserts no `quota` in any message).
- Times in messages: `Europe/Paris`, hour without a leading zero (« 18:00 », « 9:00 »); in the panel: the browser's zone, same format.
- No new label: a set-aside card has `factory:blocked` + `factory:relaunch`; its PR gets `factory:relaunch` and the PR copy of the state.
- Hub: repository `phoibe/factory`, branch `claude/factory-pause`, file `pause.json`. Relays read it with their own token (public repository); only the agent writes it.
- A pause with no end time counts as active for at most `UNKNOWN_PAUSE_MS = 24 * 3600_000` after it started (protects against a forgotten pause); the first card with no end time still waits for the owner's answer after that.
- Untouched: the #383 retries of passing launch failures (`RELAUNCH_*`, « Relance prévue à … »), the stop-twice rule for real stops, checks and merges during the pause, the panel's « Agent » chat and the `question` stage (both excluded everywhere).
- Every agent-side failure is silent: the hook always exits 0; the CLI exits 1 only to say « ce n'est pas la limite du forfait ».
- Claude's wording is not a contract. Detection matches several known shapes (Task 1) and the hook also trusts Claude Code's own `error: 'rate_limit'`; anything unmatched keeps today's behaviour (stale lock after 2 h 30, then relaunch).

## Review Focus

- Claude changes its refusal wording (« You've hit your … limit · resets … », legacy « Claude AI usage limit reached|<epoch> », the error wrapped in an `API Error: 429 {…}` JSON): still detected, and an unparsable time gives « heure inconnue » rather than nothing — tests in Task 1.
- The project's agent session cannot write the hub (403/404 on `phoibe/factory`): the card is still stopped and set aside, it counts as `first` (rings) when no active pause could be read, and the project's own set-aside cards still pause that project — tests in Tasks 3 and 5.
- The owner closes (« fermer ») the first card of a pause with no end time: the pause stops counting after 24 h, nothing restarts the closed card — test in Task 5.
- One run on an issue and its PR removes `factory:running` from both: two `unlabeled` events, one set-aside, one message, one alert — test in Task 5.
- The factory's Stop gate (`gate.mjs`) refuses the pilot's end of run after a mid-build stop (« ces étapes manquent ») and the pilot keeps working on a refused model: the gate lets a run stop once `plan-limit` is in the journal — test in Task 3.

---

### Task 1: Detection and pause rules (pure) — parallélisable

**Files:**
- Create: `agent/scripts/plan-limit.mjs` (pure exports only in this task; the CLI comes in Task 3), `test/plan-limit.test.mjs`

**Interfaces — Produces:**
- `planLimitOf(text: string, now: number): { scope: 'all'|'model', family: 'fable'|'opus'|'sonnet'|'haiku'|null, until: number|null } | null`. A plan limit when the text matches `/\b(?:hit|reached) your (?:(5-hour|weekly|session|daily|fable|opus|sonnet|haiku)\s+)?(?:usage\s+)?limit\b/i`, `/\busage limit reached\b/i` or `/\b(5-hour|weekly|fable|opus|sonnet|haiku) limit reached\b/i`; never for « monthly spend limit », « usage credits », « overloaded ». `family` from a model word, `scope` `'model'` then, else `'all'`. `until`: `|<10 digits>` epoch seconds; `resets in <n> h|hours|min|minutes`; an ISO date after « resets »; or `resets [at] [<Mon> <d>, [<yyyy>,]] <h>[:<mm>]am|pm [(<IANA zone>)]` read in that zone (UTC when absent or invalid), time-only = the next such time at or after `now - 60_000`, dated without a year = the nearest year not more than a day in the past. Anything else: `null`.
- `fromHook(input: object, now: number)`: `null` unless `input.error === 'rate_limit'`; else `planLimitOf(`${error_details} ${last_assistant_message}`)` or `{ scope: 'all', family: null, until: null }`, with `scope` `'model'` renamed `'pilot'` (the pilot's own model is the refused one).
- `UNKNOWN_PAUSE_MS = 86_400_000`; `pauseActive(p: { since: ISO, until: number|null, endedAt?: ISO } | null, now): boolean` — `!endedAt && (until != null ? now < until : now - Date.parse(since) < UNKNOWN_PAUSE_MS)`.
- Hub `pause.json`: `{ v: 1, since: ISO, until: number|null, scope, family, first: { repo: 'owner/name', issue: number } , endedAt?: ISO }`.
- `claimPause(hub|null, limit, card: { repo, issue }, now): { hub, changed: boolean, first: boolean, firstCard: { repo, issue } }` — active hub: `first: false`, `firstCard: hub.first`, `until` raised to the later of both when both are known (`changed` then); else a new hub with `since: new Date(now).toISOString()`, `first: true`, `firstCard: card`.
- `endPause(hub|null, since: ISO, now): { hub, changed: boolean }` — sets `endedAt` only when `hub.since === since` and not ended.
- Card note on the « Dernier lancement » comment: `PLAN_LIMIT_NOTE = '<!-- factory-plan-limit'`; `markPlanLimit(body, note): string` (one note, replaced in place, `<`/`>` escaped as in `writeRelaunch`); `readPlanLimitNote(body): Note | null`; `Note = { at: ISO, stage, issue: number|null, pr: number|null, scope: 'all'|'model'|'pilot', family, until: number|null, first: boolean, firstCard: { repo, issue } | null, hubSince: ISO|null }`.

- [ ] **Step 1: failing tests** in `test/plan-limit.test.mjs`, with `now = Date.parse('2026-11-28T14:30:00Z')` (Saturday, 15:30 in Paris):
  - `planLimitOf("You've hit your Fable limit · resets 6pm (Europe/Paris)", now)` deep-equals `{ scope: 'model', family: 'fable', until: Date.parse('2026-11-28T17:00:00Z') }`;
  - `"You've hit your weekly limit · resets Nov 30, 9am (Europe/Paris)"` → `{ scope: 'all', family: null, until: Date.parse('2026-11-30T08:00:00Z') }`;
  - `"You've hit your 5-hour limit · resets 1:30am (UTC)"` → `until: Date.parse('2026-11-29T01:30:00Z')` (time already passed today → tomorrow);
  - `"Claude AI usage limit reached|1764439200"` → `{ scope: 'all', family: null, until: 1764439200000 }`;
  - `'API Error: 429 {"type":"error","error":{"type":"rate_limit_error","message":"You\'ve hit your Opus limit · resets 6:30pm (Europe/Paris)"}}'` → `family: 'opus'`, `until: Date.parse('2026-11-28T17:30:00Z')`;
  - `"You've hit your session limit"` → `{ scope: 'all', family: null, until: null }`; `"You've hit your limit · resets soon"` → `until: null`;
  - `null` for `'API Error: 529 Overloaded'`, `"You've hit your monthly spend limit"`, `"You're out of usage credits"`, `'ECONNRESET'`, `''`;
  - `fromHook({ error: 'rate_limit', error_details: "You've hit your Opus limit · resets 6pm (Europe/Paris)" }, now).scope === 'pilot'`; `fromHook({ error: 'rate_limit' }, now)` deep-equals `{ scope: 'all', family: null, until: null }`; `fromHook({ error: 'overloaded', error_details: "You've hit your limit" }, now) === null`;
  - `pauseActive`: true before `until`, false at `until`, false with `endedAt`, unknown `until` true at +23 h and false at +24 h;
  - `claimPause(null, …)` → `first: true`, `firstCard` = the card; on that hub with another card → `first: false`, same `firstCard`, `changed: false`; with a later `until` → `changed: true` and the later `until`; on a hub past its `until` → a new `first: true`;
  - `endPause` ends only the matching `since`;
  - `readPlanLimitNote(markPlanLimit('Dernier lancement…\n<!-- factory-alive 2026-11-28T14:00:00Z -->', note))` deep-equals `note`, keeps the alive note, and a second `markPlanLimit` replaces the first.
- [ ] **Step 2:** `node --test test/plan-limit.test.mjs` → FAIL (module missing).
- [ ] **Step 3:** implement. Wall time in a zone → epoch: guess with `Date.UTC`, subtract the zone's offset read from `Intl.DateTimeFormat(…, { timeZone, hourCycle: 'h23', … }).formatToParts`, correct once.
- [ ] **Step 4:** `npm test` → PASS. **Step 5:** commit `feat(plan-limit): detect Claude's plan-limit refusal and the factory-wide pause rules`.

### Task 2: Messages and the card mention (pure) — parallélisable

**Files:**
- Create: `scripts/lib/plan-limit-text.mjs`, `test/plan-limit-text.test.mjs`
- Modify: `panel/relaunch.mjs` (add `clockText`, `atText`, `planLimitLine`), `scripts/lib/relaunch.mjs` (re-export them), `test/relaunch.test.mjs`

**Card state (written by Task 5, read by Tasks 4 and 5)** — a saved launch (`readRelaunch(body)`) with a `planLimit` field:
`{ stage, issue, pr, extra: { …, relaunch: true, planLimit: <hubSince or note.at> }, then?, owner?, since: ms, next: until|null, place?: true, planLimit: { at: ISO, scope, family, until: number|null, first: boolean, firstCard: { repo, issue }|null, held?: true } }`. Its PR copy: `{ next, of: <card>, planLimit: { until, first, held? } }`. `place`: a build card that keeps its place during the pause. `held`: an automatic launch (a fix) kept back by the pause, not stopped by the limit.

**Interfaces — Produces:**
- `clockText(ms, timeZone?)` → `'18:00'`, `'9:00'`.
- `atText(until, now, timeZone?)` → `'à 18:00'` the same day in that zone; `'lundi à 9:00'` within the next 6 days; `'lundi 7 décembre à 9:00'` further.
- `planLimitLine(state, timeZone?, now = Date.now())` → `null` without `state.planLimit`; `'Limite du forfait atteinte · attend votre réponse'` when `until` is null; `'Limite du forfait atteinte · reprise imminente'` once `until` passed; else `` `Limite du forfait atteinte · reprise prévue ${atText(until, now, timeZone)}` ``.
- `ROLE_PHRASES = { plan: 'Plans et organisation', code: "l'Écriture du code", review: 'la Revue', audit: "les Relectures d'une review générale", simple: 'les Tâches simples' }`; `rolesUsing(family, models /* resolveModels() shape */): string[]` (ids in `MODEL_ROLES` order); `rolesText(ids)` → `'A'`, `'A et pour B'`, `'A, pour B et pour C'`.
- `planLimitMessage({ scope, family, until, roles, now, timeZone = 'Europe/Paris' }): string` and `otherCardMessage({ firstCard, repo }): string` (no marker, no footer: the relay wraps them in `say()`); `examples(now): Array<{ name, text }>` with the five variants of criterion 2 (heure connue, heure inconnue, tous les moteurs, agent qui pilote, autre carte touchée).

Exact copy (`Name` = the family's `name` in `MODEL_FAMILIES`; `when` = `atText(until, now, tz)`; `ends` = same day ? `vers **${clockText}**` : `**${atText}**`; `R` = `rolesText(roles)`):
1. First line — model: `⏸️ **Limite du forfait atteinte** : Claude refuse pour l'instant de faire travailler **${Name}**, utilisé pour ${R}. J'ai arrêté cette tâche ; le travail déjà fait est gardé.` (no roles: `…travailler **${Name}**. J'ai arrêté…`); all: `…de faire travailler tous les moteurs. J'ai arrêté…`; pilot: `…de faire travailler **${Name}**, le moteur de l'agent qui pilote. J'ai arrêté…` (`family` null: `…travailler le moteur de l'agent qui pilote. J'ai arrêté…`).
2. Second paragraph — known: `La limite se termine ${ends}, d'après Claude. D'ici là, la factory ne prend plus de nouvelle demande et ne relance rien, sur tous vos projets.`; unknown: `Claude n'a pas dit quand la limite se termine : la carte attend votre réponse. D'ici là, la factory ne prend plus de nouvelle demande et ne relance rien, sur tous vos projets.`
3. Third paragraph — model: `Vous pouvez :` then `- attendre : la carte repart toute seule ${when}, là où elle s'était arrêtée ;` (unknown: `- attendre la fin de la limite, puis répondre ici (par exemple « réessaie ») : la carte repart tout de suite ;`) then `- choisir un autre moteur pour ${R} dans les Réglages généraux, puis répondre ici (par exemple « réessaie ») : la carte repart tout de suite.` (no roles: `- choisir un autre moteur dans les Réglages généraux, puis…`). All: `Tous les moteurs sont concernés : changer de moteur n'aidera pas, il faut attendre.`; pilot: `C'est le moteur de l'agent qui pilote, qui se règle sur claude.ai et pas dans les Réglages généraux : changer de moteur ici n'aidera pas, il faut attendre.`; both followed by (known) ` La carte repart toute seule ${when}, là où elle s'était arrêtée ; si vous répondez ici avant (par exemple « réessaie »), elle repart tout de suite.` or (unknown) ` Quand la limite sera passée, répondez ici (par exemple « réessaie ») : la carte repart tout de suite.`
4. Other card: `Limite du forfait atteinte (voir la [carte #12 de pulsar-wheel](https://github.com/phoibe/pulsar-wheel/issues/12)) : j'ai arrêté cette tâche, elle reprendra avec les autres. Rien à faire de votre côté.` — same repository: `(voir la carte #12)`; `firstCard` null: `Limite du forfait atteinte : j'ai arrêté…`. The project is named by its repository name, as the phone alerts do.

Paragraphs are separated by a blank line, list items by `\n`.

- [ ] **Step 1: failing tests** in `test/plan-limit-text.test.mjs` (`now = Date.parse('2026-11-28T14:30:00Z')`): the spec's example verbatim — `planLimitMessage({ scope: 'model', family: 'fable', until: Date.parse('2026-11-28T17:00:00Z'), roles: ['plan', 'review'], now })` equals the three paragraphs of the spec's quote (« …**Fable**, utilisé pour Plans et organisation et pour la Revue… vers **18:00**… à 18:00, là où elle s'était arrêtée ;… pour Plans et organisation et pour la Revue dans les Réglages généraux… »); `until: Date.parse('2026-11-30T08:00:00Z')` gives « La limite se termine **lundi à 9:00** » and « repart toute seule lundi à 9:00 »; unknown contains « Claude n'a pas dit quand la limite se termine : la carte attend votre réponse. »; `scope: 'all'` contains « Tous les moteurs sont concernés : changer de moteur n'aidera pas, il faut attendre. » and no « Réglages généraux, puis »; `scope: 'pilot'` contains « qui se règle sur claude.ai et pas dans les Réglages généraux »; `rolesUsing('opus', resolveModels(null))` = `['code', 'audit']`, `rolesText(['code','audit','simple'])` = « l'Écriture du code, pour les Relectures d'une review générale et pour les Tâches simples »; `otherCardMessage` three forms; `examples(now)` has 5 entries; no message matches `/quota|\btu\b/i`; `ROLE_PHRASES` has exactly the ids of `MODEL_ROLES`. In `test/relaunch.test.mjs`: `clockText(Date.parse('2026-11-30T08:00:00Z'), 'Europe/Paris') === '9:00'`; `atText` the three forms (`Date.parse('2026-12-07T08:00:00Z')` → « lundi 7 décembre à 9:00 »); `planLimitLine` four forms; `planLimitLine(readRelaunch(writeRelaunch('x', state)))` round-trips; `relaunchLine` unchanged.
- [ ] **Step 2:** `npm test` → FAIL. **Step 3:** implement (`Intl.DateTimeFormat('fr-FR', { weekday: 'long', … })`). **Step 4:** `npm test` → PASS. **Step 5:** commit `feat(plan-limit): owner messages and card mention`.

### Task 3: The agent stops itself (script, hook, instructions) — séquentielle (après la tâche 1)

**Files:**
- Modify: `agent/scripts/plan-limit.mjs` (CLI and I/O), `agent/scripts/journal.mjs` (`runFromPrompt` keeps `planLimit`), `agent/scripts/gate.mjs` (Stop gives way after a plan-limit stop), `scripts/sync.mjs` (`FACTORY_HOOKS` += `['StopFailure', 'rate_limit', 'plan-limit.mjs']`; `isFactoryHook` regex += `plan-limit`), `agent/AGENT.md`
- Create: `test/plan-limit-cli.test.mjs`; Modify: `test/journal.test.mjs`, `test/gate.test.mjs`, `test/sync.test.mjs`

**Interfaces — Consumes:** Task 1 exports; `SESSION_MARKER`, `trusted` (as `alive.mjs` uses them); `sessionRoot` (`run-root.mjs`); the run like `usage.mjs` finds it (`repoFromRemote`, `findTranscript`, first `runFromPrompt`).
**Produces:**
- `stopForPlanLimit({ limit, run: { repo, issue, pr, stage, planLimit? }, root, gh, git, now, factoryRepo = 'phoibe/factory' }): { first, firstCard, hubSince } ` — in this order, each step best-effort: (1) `run.planLimit` set → `endPause` on the hub first (this run resumed that pause: a new refusal is a new limit); (2) read the hub (`gh api repos/phoibe/factory/contents/pause.json?ref=claude/factory-pause`, 404 → null), `claimPause`, write it when `changed` (`PUT` with `sha`, creating the branch from `main`'s sha on its first use; on 409/422 re-read and claim again, 3 tries); a refused write gives `first = !pauseActive(read hub)`, `hubSince = null`; (3) `saveWork(root, git)`: on a `claude/…` branch, `git add -A`, commit `wip: limite du forfait atteinte` (`--no-verify`) when dirty, push when ahead; (4) `markPlanLimit` on the trusted `SESSION_MARKER` comment of the issue and of the PR (none: post one with `SESSION_MARKER`, `<!-- factory-agent -->` and the note); (5) remove `factory:running` from both (404 ignored); (6) append `{ t, kind: 'plan-limit' }` to the session journal.
- CLI (prints, never throws): `node .factory/scripts/plan-limit.mjs --model <famille> --text-file <fichier>` — not a plan limit: prints `Ce n'est pas la limite du forfait : continue comme d'habitude.`, exit 1; else `scope` `'model'` keeps the text's family or takes `--model`, then `stopForPlanLimit`, prints `Limite du forfait atteinte : run arrêté. Termine le run maintenant, sans rien publier d'autre.`, exit 0. `--hook`: stdin = the `StopFailure` input, `fromHook`, run from the session journal's first `run` entry; exit 0 always. `--end <since>`: `endPause` on the hub, prints `Pause terminée.`, exit 0 always. Stage `question`: does nothing, exit 0.
- `runFromPrompt` result gains `planLimit: string` when the payload has it.

- [ ] **Step 1: failing tests** in `test/plan-limit-cli.test.mjs` with fake `gh(args)`/`git(args)` recording calls: a first refusal PUTs the hub on `claude/factory-pause` with `first` = the card, notes `{ first: true, hubSince }` on the session comment of issue and PR, commits and pushes the `claude/issue-7-x` branch, removes `factory:running` from both, journals `plan-limit`; a second card with the hub active gets `first: false` and `firstCard` = the first, no hub write; a PUT answered 409 re-reads and joins; a hub write refused 403 still notes and unlocks (`first: true`, `hubSince: null`); a run with `planLimit` equal to the hub's `since` ends it before claiming (so `first: true`); `--hook` with `{ error: 'overloaded' }`, and any stage `question`, call nothing; `--text-file` with `ECONNRESET` exits 1 with the sentence and calls nothing. `test/journal.test.mjs`: `runFromPrompt('{"repo":"o/r","issue":3,"stage":"build","planLimit":"2026-11-28T14:30:00.000Z"}').planLimit`. `test/gate.test.mjs`: a `Stop` whose journal has a `plan-limit` entry and missing steps returns `null`. `test/sync.test.mjs`: `withJournalHook({}).hooks.StopFailure` is one group with `matcher: 'rate_limit'` running `plan-limit.mjs`, and applying it twice keeps one. A test that `agent/AGENT.md` contains `plan-limit.mjs --model`, `plan-limit.mjs --end` and « Limite du forfait atteinte ».
- [ ] **Step 2:** `npm test` → FAIL. **Step 3:** implement; in `agent/AGENT.md`:
  - after step 4: « 4 bis. Si le JSON contient `"planLimit"`, ton run précédent a été arrêté par la limite du forfait : lance d'abord `node .factory/scripts/plan-limit.mjs --end <valeur de planLimit>` depuis le dossier du projet, puis fais comme pour `relaunch: true`. »
  - in « Modèles par rôle », right after « Monter d'un cran en cas d'échec », a new rule: « **Limite du forfait atteinte : jamais de montée d'un cran.** Si un sous-agent (ou un outil) échoue avec un message de Claude qui parle d'une limite d'usage (« You've hit your … limit », « usage limit reached », « resets … »), ne relance rien, ni sur un autre moteur ni sur le rôle au-dessus. Écris le message d'erreur exact dans un fichier, puis lance `node .factory/scripts/plan-limit.mjs --model <models.<rôle>.model de ce sous-agent> --text-file <fichier>` depuis le dossier du projet. S'il répond « Limite du forfait atteinte : run arrêté. », termine le run tout de suite, sans rien publier ni retirer d'autre : il a gardé ton travail et prévenu la factory. S'il répond que ce n'est pas la limite du forfait, continue comme d'habitude. »
- [ ] **Step 4:** `npm test` → PASS; `node scripts/sync.mjs /tmp/x` on a scratch project shows the `StopFailure` hook in `.claude/settings.json`. **Step 5:** commit `feat(plan-limit): the agent stops itself and records the factory-wide pause`.

**Acceptance:** a refused sub-agent or a refused pilot leaves the card unlocked within seconds, with its note, its work pushed and the hub telling every project.

### Task 4: The board shows set-aside cards — séquentielle (après la tâche 2)

**Files:**
- Modify: `panel/live.mjs` (`relaunchWaits` excludes `planLimit` states; new `planLimitWaits(item)`; `laneFor`), `panel/screen-board.mjs` (mention line, no estimate line), `panel/style.css` (`.doing.plan-limit` like `.doing.relaunch`)
- Create: `e2e/plan-limit.e2e.mjs`; Modify: `test/panel-live.test.mjs`, `test/panel-projects.test.mjs`

**Interfaces — Consumes:** the card state and `planLimitLine` of Task 2. **Produces:** `planLimitWaits(item) → state|null` (label `factory:relaunch` and a `planLimit` state, on the card or its PR copy). `laneFor`: a `planLimit` state with `first` keeps its column's lane (blocked → `yours`, red); without `first`, `queued` in « bloquées » and `working` elsewhere (a held fix) — so other cards never turn the project's dot red.

- [ ] **Step 1: failing tests.** `test/panel-live.test.mjs`: `laneFor` for a blocked card whose state has `first: true` → `'yours'`, `first: false` → `'queued'`, `held: true` on a `factory:checks` PR → `'working'`; `relaunchWaits` false for all three. `test/panel-projects.test.mjs`: `projectDot` of a project whose only blocked card is a non-first set-aside card is `'working'`, with the first card `'blocked'`. `e2e/plan-limit.e2e.mjs` (cards built with `writeRelaunch` and `Date.now()`-relative `until`; labels `factory:feature`, `factory:building`, `factory:blocked`, `factory:relaunch`):
  - `une carte arrêtée par la limite du forfait est dans les bloquées avec « Limite du forfait atteinte · reprise prévue à … »` (text equals `planLimitLine(state)`, card has `.blocked-tag` « Bloqué »);
  - `sans heure de fin connue, la carte affiche « Limite du forfait atteinte · attend votre réponse »`;
  - `une autre carte touchée par la même limite porte la même mention sans rien vous demander` (not in the « À vous de jouer » list);
  - `une heure de fin éloignée affiche le jour : « reprise prévue lundi à 9:00 »` (compute the expected text with `planLimitLine`);
  - `un lancement en échec passager affiche toujours « Relance prévue à … »` (a plain #383 state next to a set-aside card).
- [ ] **Step 2:** `CHROMIUM_PATH=/opt/pw-browsers/chromium timeout 300 node --test e2e/plan-limit.e2e.mjs` and `npm test` → FAIL.
- [ ] **Step 3:** implement. `e2e/smoke-routes.txt` unchanged (no new screen).
- [ ] **Step 4:** the e2e file, `e2e/relaunch.e2e.mjs` and `npm test` → PASS. **Step 5:** commit `feat(panel): show cards set aside by the plan limit`.

### Task 5: The relay pauses, sets aside and resumes — séquentielle (après les tâches 1 et 2)

**Files:**
- Create: `scripts/relay/pause.mjs` (part `pausePart(ctx)`), `test/relay-plan-limit.test.mjs`
- Modify: `scripts/relay.mjs` (add `pausePart` to the parts), `scripts/relay/launches.mjs`, `scripts/relay/events.mjs`, `scripts/relay/watch.mjs`, `scripts/relay/state.mjs`, `scripts/lib/notify.mjs`, `test/notify.test.mjs`

**Interfaces — Consumes:** Task 1 (`planLimitOf`, `pauseActive`, `readPlanLimitNote`), Task 2 (`planLimitMessage`, `otherCardMessage`, `rolesUsing`, card state), `resolveModels`, `readRelaunch`/`writeRelaunch`, `lockStart`, `say`.
**Produces (in `pausePart`):**
- `planPause(): { active: boolean, until: number|null, hub }` — hub read once per relay run (`gh.request('GET', '/repos/phoibe/factory/contents/pause.json?ref=claude/factory-pause')`, any failure → null); active when the hub is active and started after `ctx.pauseEndedAt`, or a set-aside (not `held`) card of this project is active by `pauseActive({ since: planLimit.at, until })` and was set aside after `ctx.pauseEndedAt`.
- `setAside(card: number, note: Note, launch = { stage: note.stage, issue: note.issue, pr: note.pr, extra: { relaunch: true } })`: idempotent on `planLimit.at`; writes the card state of Task 2 (`extra.planLimit = note.hubSince || note.at`, `next = note.until`, `place: true` for a `factory:building` card that is not `factory:project`), the PR copy, `factory:relaunch` on both, `factory:blocked` on the card; removes `factory:running` and `factory:pending` left on them; posts `say(planLimitMessage(...))` with `roles = rolesUsing(family, resolveModels(settings.json read now))` for a first card, `say(otherCardMessage(...))` otherwise.
- `setAsideIfNoted(n): boolean` — the trusted `SESSION_MARKER` comment of `n` carries a note with `at >= lockStart(n)`: `setAside(note.issue || note.pr, note)`.
- `holdForPause(launch, pause)`: saves `{ ...launch, since: now, next: pause.until, planLimit: { at, held: true, until: pause.until, first: false } }` + `factory:relaunch`, no message.

**Changes elsewhere:**
- `events.mjs` `handleEvent`: an `unlabeled` `factory:running` event (and the `replay` of a stale lock) first calls `setAsideIfNoted`; when true, returns `{ type: 'plan-limit' }`.
- `launches.mjs`: `fireAgent` — a refused routine answer whose text `planLimitOf` recognizes (any status, stage not `question`) removes `factory:running` and throws `{ planLimit, models }` instead of the #383 `transient` error; `launch` catches it: `setAside` with the refused launch itself and a note `{ first: !hub active, firstCard: hub?.first, hubSince: hub?.since }`; `launch` with `owner` false and stage not `question` while `planPause().active` → `holdForPause`, returns false; `retryLaunch` treats a `planLimit` refusal the same way (returns `'failed'`) and removes `factory:blocked` when starting a `planLimit` state; `retryLaunches` returns at once while paused; a `planLimit` entry is due when not paused, except a `first` card with `until` null (it waits for the owner); not-due entries are skipped in the loop, and when a passing failure stops the loop the remaining `planLimit` entries are left as they are (never turned into a #383 schedule by `waitRelaunch`); `dequeue` returns at once while paused (log `plan limit pause: nothing new is started`), and its « a launch waits for its relaunch » check, like `relaunchIdle`'s, ignores `planLimit` entries (a first card waiting for the owner must not hold its project's queue once the pause is over); `relaunchOnMessage` — on a non-`held` `planLimit` card, any owner message except `drop`/`defer` runs `retryLaunch(target)`, then on `'started'` sets `ctx.pauseEndedAt = now()` and calls `retryLaunches()`.
- `watch.mjs`: `relaunchIdle` returns while paused and, after removing a stale lock, calls `setAsideIfNoted(n)` before relaunching.
- `state.mjs` `inFlight`: a blocked card whose state has `planLimit.place` still counts as building.
- `notify.mjs` `waitingCards`: a `planLimit` state alerts only when `first` (and its label is `factory:blocked`); every other `factory:relaunch` card as today.

- [ ] **Step 1: failing tests** in `test/relay-plan-limit.test.mjs` (`fakeGh` and `routine` as in `test/relay-relaunch.test.mjs`, plus `request` serving `settings.json` with `{ models: { plan: 'fable', review: 'fable' } }` and the hub):
  - `an agent stopped by the plan limit: its card leaves « en cours » and is set aside with the message naming Fable and its roles` (unlabeled event + note `first: true`: state `planLimit.first`, labels blocked + relaunch, one comment containing « **Fable**, utilisé pour Plans et organisation et pour la Revue »);
  - `the same run's issue and PR events give one set-aside and one message`;
  - `another card touched by the same limit gets the short message and no phone alert` (with `NTFY_TOPIC`: the first card sends one alert, the second none);
  - `during the pause nothing new starts: no queued card, no auto-pick, no relaunch of a stopped card, no fix` (hub active: `dequeue`, `relaunchIdle`, a red-checks `report` → no routine call; the fix is saved `held`);
  - `an owner message on another card launches normally during the pause`;
  - `at the end time the set-aside cards start again oldest first, then the queue` (payloads carry `relaunch: true` and `planLimit`; `factory:blocked` removed);
  - `the first card with no end time waits for the owner, the others start once the pause is over` (clock + 24 h);
  - `the owner's answer on a set-aside card starts it at once with the others behind it` (hub still active);
  - `once the pause is over, a first card still waiting for the owner does not hold the queue` (a queued card starts);
  - `closing a set-aside card closes it and nothing starts it again` (`fermer` → drop; then the end time passes);
  - `a set-aside build keeps its place and is not counted as a stop before finishing` (`inFlight`; after its resume, a real stop is relaunched once with the usual message, not blocked);
  - `a launch the routine refuses because the plan is full is set aside at once, without 3-hour retries` (429, text « You've hit your weekly limit · resets Nov 30, 9am (Europe/Paris) »: state `planLimit.scope === 'all'`, no `failures` schedule);
  - `a saturated service still gets « Relance prévue » retries` (529 « busy »: a #383 state, `next = +2 min`, no `planLimit`);
  - `the hub cannot be read: the project's own set-aside cards still pause it`.
  `test/notify.test.mjs`: `waitingCards` keeps a blocked `planLimit` card with `first: true`, drops one with `first: false`.
- [ ] **Step 2:** `node --test test/relay-plan-limit.test.mjs test/notify.test.mjs` → FAIL. **Step 3:** implement. **Step 4:** `npm test` → PASS (incl. `test/relay-relaunch.test.mjs` unchanged). **Step 5:** commit `feat(relay): factory-wide pause on the plan limit`.

**Acceptance:** criteria 3 and 4 of « Comment vérifier » hold in the simulated relay: the card is blocked within one event, one alert, nothing starts by itself, it starts again at the end time or on the owner's answer; a saturated service keeps « Relance prévue à … ».

### Task 6: Examples in the PR — séquentielle (après les tâches 2, 3, 4 et 5)

Done by the pilot, not a sub-agent: print `examples(Date.now())` (`node -e "import('./scripts/lib/plan-limit-text.mjs').then((m) => console.log(m.examples(Date.now()).map((e) => '#### ' + e.name + '\n\n' + e.text).join('\n\n')))"`) and paste the five messages in the PR description under « Exemples des messages » (criterion 2). The screenshots stage shows the board with the e2e cards of Task 4 (criterion 1). Note in the PR that `phoibe/factory` must be one of the routine's repositories for the single alert across projects (without it, each project alerts once per pause).
