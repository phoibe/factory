# Issue #831: the review générale scores every suggestion before opening it

**Goal:** in `agent/stages/audit.md`, each suggestion that would become an issue/idea gets a « Note de pertinence » and a cost; under
the fixed threshold it is a « Suggestion écartée » (no issue, listed in the PR). Fixes made in the PR are not scored. No panel setting.
**Decisions:** ADR 0068 and GLOSSARY already on main. STACK unchanged. No `CHANGELOG.md`, `docs/CHANGELOG.md` nor `changelog.d/`:
no changelog entry (AGENT.md, « Entrée du CHANGELOG »).
**Order:** tasks 1 → 3, one commit each, test first (`npm test -- test/<file>`; never a bare `node --test`).

## Task 1: test `test/suggestion-filter.test.mjs` (red first)
- Reads `agent/stages/audit.md`; asserts: the three scores (probabilité×gravité, fréquence×effet, fréquence de la gêne×temps perdu,
  each 1-5, note 1-25); cost 1-5; kept only if note ≥ 6 **and** note ≥ 3 × cost **and** apport written; otherwise « écartée », no issue;
  exception (security flaw touching money, secrets or another person's data is never discarded automatically); PR section
  « Suggestions » lists kept and discarded ones with note and reason; each idea path (3 bis, 4 « Hors périmètre », hunt point 4
  « Structure trop lourde », hunt point 8, security pass point 5) names the filter.

## Task 2: the rule in `agent/stages/audit.md` (102 lines, budget 110, no prose line > 160 chars)
- New short section `## Filtre des suggestions` (≤ 5 lines) after the main steps: scores, cost, apport (chiffré si possible),
  threshold, exception, « écartée » goes only to the PR section « Suggestions » with note and reason.
- Point to it inside existing lines (no new line): 3 bis « devient une idée (point 4) », step 4 « Hors périmètre », step 6
  (« les issues ouvertes » → section « Suggestions » : gardées avec leur issue, écartées avec note et raison), hunt point 4 and 8,
  security pass point 5 (« Filtre des suggestions », exception included).
- Green: test/suggestion-filter, security-pass, error-hunt, instructions-size, then `npm test`.

## Task 3: keep the engine at its ceiling (`node scripts/engine-size.mjs --base origin/main`, lines Écart ≤ 0)
- Merge wrapped prose lines in `agent/stages/sensitive.md`, same words, each result ≤ 160 chars: 21-22, 23-24, 41-42, 55-56,
  74-75, 100-101, 113-114 (−7). 17-18 would be 167 chars: take 26-27 (146) instead if one more line is needed.
- No `engine-ceiling.json` change, no `<!-- factory-engine-grows -->`; PR summary carries the « Ajouts / retraits / effet sur la
  durée » section (effect: fewer issues opened, so fewer idea cards to sort; no added wait on a traversal).

## Manual step (not code, during the build)
- On the followed project with 15 open suggestions: re-score each with the rule, close those under the threshold with a short
  comment (note, cost, reason). Never name the project in the factory branch, a commit or another project's card.
