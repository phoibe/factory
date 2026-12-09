# Critique — page « Consommation », bloc « Qualité » (issue #711)

Method: two isolated sub-agents (Assessment A design review, Assessment B detector + browser evidence), synthesized by the pilot.
Questions skipped: run autonome de la factory.

**Design Health Score (first critique): 24/40**

## Assessment B — deterministic scan (summary)

- `impeccable detect` on `panel/screen-usage.mjs`, `panel/quality.mjs`: 0 findings. `panel/index.html`, `panel/style.css`: older page-wide findings only (overused-font Geist — documented in DESIGN.md, false positive; broken-image on lightbox — false positive; pulsing-dot on chat typing indicator; side-tab on chat blockquote; 12px gauge font) — none in the Qualité block, out of scope.
- In-page detector (CSP bypassed for inspection only): 0 findings inside `#quality` at 360/1200, light/dark.
- No horizontal overflow; `select#quality-project` 44 px tall; axe-core 0 violations in `#quality` (all AA contrasts pass: 19.2/15.7, 6.0/6.7, 5.6/7.7); visible 2 px focus ring.
- Facts: at 360 px « Allers-retours par demande » wraps on 4 lines (header row 95 px); empty cells have no accessible text.

The detector and the design review agree the block is technically sound; the design review's issues are about readability, which the detector cannot see.

## Assessment A — design review

# Assessment A: design review, « Consommation » page, « Qualité » block (issue #711)

Branch `claude/issue-711-qualite`. Read-only review: no project file changed, `impeccable detect` not run.

Evidence: screenshots made with the e2e fixture (`withPanel`, with the `quality` and `usage` options). Projects: `atelier` (deliveries over 7 weeks, hunts that found 3 rules and then 0), `carnet` (3 weeks with notes and one delivery without a note, so the grey line shows), `vide` (nothing delivered), `casse` (every read returns 500), plus the `factory` repo that the page adds on its own. Phone is 360x780 and desktop is 1200x900, each in light and dark, plus the « Chargement… » state.
Files are in `/tmp/claude-0/-home-user-factory/ad09cef2-d2ed-5778-a480-aa0acf01b050/scratchpad/critA/out/` (`<phone|desk>-<light|dark>-<all|atelier|carnet|vide|casse>.png`, `*-all-full.png` for the full page, `desk-loading-full.png`). Script: `/tmp/claude-0/-home-user-factory/ad09cef2-d2ed-5778-a480-aa0acf01b050/scratchpad/critA/shot.mjs`.
Code read: `panel/screen-usage.mjs` (lines 260-377), `panel/quality.mjs` (`qualityRows`, `fmtRounds`), `panel/style.css` (lines 886-902).

Measured: there is no horizontal page scroll on the phone (360 = 360). Each of the four `<th>` is 74 px wide on the phone and 224 px wide on desktop, because `table-layout: fixed` gives them equal widths. Figures are in Geist Mono through numbers.mjs, so the Mono Numbers Rule holds. The grey line is 13 px. The « Projet » list is 44 px high, which meets the touch target. On desktop it is 894 px wide.

## Design Health Score

| # | Heuristic | Score | Key Issue |
|---|-----------|-------|-----------|
| 1 | Visibility of System Status | 3 | « Chargement… » shows in the block only and the rest of the page does not wait for it, which is good. In « Tous les projets », nothing says the sums leave out the unreadable project (the red line is the only hint). |
| 2 | Match System / Real World | 2 | « Règles revenues » and « notes de fin de demande » are factory jargon. « La qualité de casse n'a pas pu être lue » is not natural French. « Allers-retours » here and « Relecture : N tours » in the notes name the same thing differently. |
| 3 | User Control and Freedom | 3 | The project list changes only this block, keeps the focus and redraws at once. A failed read cannot be retried without leaving the page. |
| 4 | Consistency and Standards | 2 | The error wording differs from the one 600 px higher on the same page. The list is full width while the three lists above fit their content. The phone header « Allers-retours par demande » takes 4 lines and is broken at the hyphen, but DESIGN.md says 2 lines. An empty cell means three different things depending on the column. |
| 5 | Error Prevention | 3 | Read-only block. When no chosen project could be read, it rightly avoids saying « Aucune demande livrée » (commit 38a213d). |
| 6 | Recognition Rather Than Recall | 3 | The labels stay visible. The meaning of an empty cell compared with « 0 » has to be remembered (see P1-2). |
| 7 | Flexibility and Efficiency | 2 | There is no summary line over the 8 weeks: to answer « ça s'améliore ? » you have to add and compare 8 rows in your head. A week does not lead to its requests. |
| 8 | Aesthetic and Minimalist Design | 3 | Calm and on-system (legend on the frame, mono figures, thin rules, no chart). Two problems: the grey explanatory sentence, and on desktop a list stretched across the whole width with four columns spread far apart. |
| 9 | Error Recovery | 1 | « La qualité de X n'a pas pu être lue. » is bold red with no action and no « Réessayer ». DESIGN.md's own pattern is a permanent message plus « Réessayer ». |
| 10 | Help and Documentation | 2 | Help is banned on purpose, so the labels have to carry the meaning on their own. « Règles revenues » and the direction of each figure (is lower better?) do not explain themselves. |
| **Total** | | **24/40** | **Acceptable** |

All ten heuristics were scored, none is n/a, and the maximum is 40.

## Design Specificity Verdict

**LLM assessment.** The block clearly belongs to the panel. It reuses the « Mon forfait » fieldset with its title on the frame, mono tabular figures, muted headers, 1 px rules, no colour and no chart. It reads as one family with the page. Nobody would mistake it for a generic dashboard widget, and it respects « aucun tableau de bord d'entreprise ».

The composition, however, is a bare spreadsheet: 8 rows by 4 equal-width columns, nothing that makes the answer stand out, and no closing line. The usage table just above ends on a bold « Total » row behind a 2 px rule. This block does not, which is a missed chance to follow the page's own pattern. The table states facts but never answers the only question the owner will bring to it: « Est-ce que la factory livre mieux qu'avant ? ».

**Deterministic scan:** out of scope for Assessment A (isolated from B).

## Overall Impression

It is a quiet, well-mannered and technically robust block. The independent loading, the no-false-« vide » guard, the cache of notes and the phone fit all work. As a reading tool it is weak. Pierre, on his phone, gets 24 numbers, a few blanks whose meaning shifts from column to column, and a jargon column, with no line that sums things up. The biggest opportunity is to add one summary row on 8 weeks, using the page's « Total » pattern, and to make empty cells mean one thing only. That turns a log into an answer without adding a single word of explanation.

## What's Working

- **Loading does not block anything.** The rest of the page renders while the block says « Chargement… » in grey inside its own frame (`desk-loading-full.png`). The frame keeps its place, so nothing jumps when the figures arrive.
- **The phone fit is real.** The four columns fit in 294 px without scrolling and the page has no overflow. The 44 px list is under the thumb. Mono tabular figures, aligned right, scan cleanly in both themes, and contrast is fine in dark (the red becomes #ff8a80 and stays readable).
- **States are honest.** The empty project gets one sentence in a dashed frame, with the list kept above it (`*-vide.png`). An unreadable project does not pretend nothing was delivered (`*-casse.png`). Switching projects touches only this block and keeps the focus on the list.

## Priority Issues

**[P1] The table gives no answer: there is no summary over 8 weeks**
- **Why it matters:** the block exists to show whether quality is moving. With 8 rows by 3 figures, Pierre has to compare 24 numbers in his head, and a single outlier (« 11 » or « 7,5 ») dominates the reading. It fails the « d'un coup d'œil » positioning, and on the phone the whole table takes about 1.5 screens.
- **Fix:** add a last row « 8 semaines » using the usage table's Total pattern: bold, 2 px rule above. It shows the mean rounds per delivered request across all noted deliveries (not a mean of the weekly means), the total of bugs opened and the total of rules that came back. Do not add arrows or colour. Optionally, add the same figure for the 4 previous weeks so there is something to compare against. Add a line to DESIGN.md first, since the layout section says « quatre colonnes » and does not mention this row.
- **Suggested command:** /impeccable layout

**[P1] An empty cell means three different things, and « 0 » appears next to it**
- **Why it matters:**
  - In « Allers-retours », a blank means either « livré mais sans note » or « rien livré ».
  - In « Bugs ouverts », a blank means « aucune livraison et aucun bug », while « 0 » means « livraisons, aucun bug ».
  - In « Règles revenues », a blank means « pas de chasse cette semaine », while « 0 » means « une chasse, aucune règle revenue ».

  In `carnet`, 16 nov. shows a blank rounds cell next to a « 0 » bug cell, and 23 nov. in « Tous les projets » shows « 0 » under « Règles revenues » while 30 nov. is blank. The owner cannot tell « nothing happened » from « not measured ». This is exactly the kind of thing he would ask about. Since no explanations are allowed, the grid itself has to be unambiguous.
- **Fix:** make one rule for the whole block: a blank always means « pas de mesure », and every column uses it in the same way. Concretely:
  - (a) Drop weeks where nothing at all happened (no delivery, no bug, no hunt), or render them as a single muted row without figures.
  - (b) Show « Règles revenues » only when at least one hunt happened in the 8 weeks.
  - (c) Leave bugs as they are: « 0 » is a real figure there.

  Record the chosen rule in DESIGN.md (« une case sans chiffre reste vide, jamais 0 » currently allows the ambiguity).
- **Suggested command:** /impeccable clarify

**[P2] Unreadable project: odd wording, no way out, placed before the list**
- **Why it matters:** « La qualité de casse n'a pas pu être lue. » is unnatural (it is the figures that could not be read, not « la qualité »). It differs from the page's own « Les chiffres de X n'ont pas pu être lus. ». It does not say what to do, which breaks the on-screen text rule. It sits above « Projet », so when that project is chosen the block is just a red line and a list, with the cause shown before the control that produced it (`phone-light-casse.png`). In « Tous les projets », the totals quietly leave that project out.
- **Fix:**
  - Use « Les chiffres de qualité de casse n'ont pas pu être lus. » followed by a quiet « Réessayer » button that re-runs `loadQuality` for the failed projects only. This is the DESIGN pattern « message permanent + Réessayer ».
  - Place the message after the list, where the table would be.
  - Use regular weight. The bold `.machine-status` red is heavier than the block's content.
- **Suggested command:** /impeccable harden

**[P2] The grey line explains how the figures are computed, which the text rule forbids**
- **Why it matters:** « Les demandes livrées avant les notes de fin de demande ne sont pas comptées. » is text that explains how the screen works, so under the rule it is a defect. It also brings in jargon (« notes de fin de demande ») that Pierre never sees on the panel. DESIGN.md explicitly allows it, so this is a spec-level tension to settle with the owner, not a bug in the build. Its trigger (fewer than 4 weeks with rounds) is also loosely tied to what it says. With `carnet`, it shows up because of history, not because of the empty 16 nov. cell next to it.
- **Fix:** delete the line. Once P1-2 is fixed, the empty cells speak for themselves. If the owner wants to keep a signal, use a short, factual label on the column instead of a sentence, for example a header that names the measured span. Update the DESIGN.md « Libellés et explications » line at the same time.
- **Suggested command:** /impeccable distill

**[P2] Labels: jargon, and the header breaks over 4 lines on the phone**
- **Why it matters:** « Règles revenues » means nothing to a non-coder: which rules, and came back from where? « Allers-retours par demande » breaks as « Allers- / retours / par / demande » at 360 px. DESIGN.md says the headers go on two lines, and here the header is taller than two data rows. Equal 74 px columns give the 6-character date column as much room as the longest header.
- **Fix:**
  - Rename the columns with two short words that a non-coder understands. For example « Allers-retours » (the unit « par demande » is implied by the mean) or « Relectures », in line with « Relecture : N tours ». « Bugs ouverts » can stay. Replace « Règles revenues » with something like « Erreurs revenues » or « Défauts revenus », to be checked with the owner.
  - Drop equal widths: set the first column to `width: 5.5em` and let the three figure columns share the rest. On desktop, cap the table at about 640 px so the figures are not 450 px away from their week.
- **Suggested command:** /impeccable clarify (labels), /impeccable adapt (column widths)

## Persona Red Flags

**Pierre (owner, non-coder, mostly on his phone)**: he opens « Consommation » from the gauges and scrolls past the usage table and « Mon forfait ». The « Qualité » block is about 2.5 screens down on a 360x780 phone, behind the reset lists that are not yet filled in.
- He meets « Règles revenues » and cannot guess what it counts.
- He reads « 7,5 » for 23 nov. without knowing whether that is bad.
- He sees « 0 » and blanks mixed in the same column.
- With `casse` chosen, he reads a red sentence with nothing to do.
- He cannot answer « est-ce mieux qu'il y a un mois ? » without comparing every row himself.
- Likely outcome: he glances at it and stops looking at this block.

**Casey (distracted mobile user)**:
- The figure he wants is the last thing on a long page. There is no anchor and no way to reach the block from the top.
- The 4-line header « Allers-retours par demande » pushes the first data row down.
- The empty « 19 oct. » row (every cell blank) wastes the final scroll.
- The list is easy to reach and to use with the thumb (44 px), which is good.

**Riley (stress tester)**:
- In « Tous les projets », one project fails and the figures still add up the others. Nothing next to the figures says they are partial, only the red line above the list.
- `factory` shows up in « Projet » (the page adds `FACTORY_REPO`) even though it is not in the « Projets » sidebar.
- The list order (app order, then `factory` last) is not the sidebar's alphabetical order.
- Average rounds are shown to one decimal (« 2,3 »), but a week with a single delivery shows a mean that is really just one sample. The figure is equally precise whether it rests on 1 delivery or 10.

## Cognitive Load

Checklist failures (3, moderate):
- **Visual hierarchy:** nothing is primary. The bold week labels are the loudest element, and the figures are regular weight.
- **Working memory:** the reader has to remember what a blank means in each column.
- **Chunking:** 8 rows by 3 figures and no summary, so the comparison is left to the reader.

Passes: single focus, grouping (fieldset), one thing at a time, progressive disclosure (loads on its own), minimal choices (a closed list; it has more than 4 options, but they are not visible all at once).

## Emotional Journey

This is the last block of the page, so it sets the « end » of peak-end. In the happy path it ends flat: a grid that trails into an empty « 19 oct. » row with no conclusion. In the failure path it ends on bold red with nothing to do, an emotional low at the very end of the screen. A summary row would give the page a real ending.

## Minor Observations

- On desktop the « Projet » list is 894 px wide (`.usage-field` stretches). The three lists above size to their content. Use `width: auto; min-width: 14em; max-width: 100%`.
- All week labels are bold (`.usage-table tbody th { font-weight: 600 }`), so the dates outweigh the figures. Use regular weight in the « Qualité » table, or bold only the summary row.
- « 2,3 » in Geist Mono: the comma takes a full mono cell and reads as « 2 , 3 » on the phone. Acceptable, but consider proportional figures with `tabular-nums` for decimals.
- The 8th week (19 oct.) is a partial window at the edge and is often entirely empty. See P1-2 (a).
- The block's top spacing (`.usage-quality { margin-top: 24px }`) matches the spec. The legend's h2 is 16 px, which matches « Mon forfait ».
- The `<fieldset>` and `<legend>` wrap a block that has no form controls apart from one list. It is announced as a « groupe Qualité », which is acceptable. The `aria-label` « Qualité par semaine » on the table is good.
- An empty cell reads as nothing (or « vide ») on a screen reader. If P1-2 keeps blanks, give them a visually hidden « pas de mesure ».
- `quality.selected` survives leaving and coming back to the page in the same session (good), but not a reload. That is fine, there is nothing to change.

## Questions to Consider

- If Pierre could read only one figure in this block, which would it be? Should that figure be the summary row and nothing else, with the weekly rows behind a « Détail par semaine » toggle?
- Does « Règles revenues » belong on Pierre's screen at all, or is it a factory self-check that belongs in the hunt's own report?
- Is a week the right unit when a project delivers 0 to 2 requests a week? Would « les 10 dernières demandes livrées » answer the question better than 8 calendar weeks that are mostly empty?

## Re-critique (after fixes 9e5db38, cd74443)

**Design Health Score: 29/40** (was 24/40). Both P1 resolved (« 8 semaines » summary row; one rule for blank cells, idle weeks greyed, hidden « aucune donnée » text). P2 unreadable-project message, labels and date column resolved.
Fixed after re-critique without new critique: grey line reworded to « Pas encore assez de semaines à montrer. » (no promise of a comparison); dashed empty frame capped at 640 px like the table.
Left: no « 4 dernières / 4 d'avant » comparison rows (beyond the spec, which asks for week-by-week figures); decimals in Geist Mono kept (figures always in mono per DESIGN.md).
