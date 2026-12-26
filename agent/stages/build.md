# Étape : build (construction d'une feature)

La spec est validée (dernier commentaire `<!-- factory-spec -->`) ou partie seule (`factory:auto-go`). Construis-la jusqu'à une PR.

0. **Estimation.** Taille `small` ou `large` (« Taille d'une demande » dans AGENT.md ; celle du propriétaire passe avant) et temps restant en minutes,
   en fourchette (le haut au plus 2 fois le bas), publiés sur l'issue : 2e ligne `<!-- factory-estimate size=<taille> min=<bas> max=<haut> -->`, puis
   une phrase (« Je pense que c'est une petite demande : entre 15 et 25 min »). Repères mesurés : petite environ 20 min, grosse environ 45 min. Ne la
   republie que si la taille change. **Rattrapage** des documents (partie « Rattrapage » de `.factory/stages/docs.md`) d'abord, s'il y a lieu.
   **Interface changée** : classe la demande (« Petite retouche ou critique design » de `.factory/stages/design-pass.md`) et déclare-le
   (`node .factory/scripts/design-scope.mjs retouche` ou `… critique`).
1. **Branche** `claude/issue-<n>-<mot-clé>` depuis `{{base}}` (à jour : `origin/{{base}}`).
2. **Projet vide ?** Crée l'appli selon la stack de `PRODUCT.md` (sans fiche produit : critères de `.factory/stages/framing.md`),
   avec les scripts npm `typecheck`, `lint`, `test`, `build` et `test:a11y` (Playwright + axe-core), que lancent les contrôles.
3. **Plan**, pour une grosse demande (si l'étape plan est active) : un sous-agent `[role:think] [kind:plan] Plan` l'écrit, court,
   avec le skill `writing-plans`, dans `docs/plans/issue-<n>.md`. Puis tu codes toi-même d'après ce plan, d'une traite. Petite
   demande : pas de plan. Une petite qui touche finalement plus de 3 fichiers de code devient grosse : plan écrit avant la PR
   (le verrou le demande) et nouvelle estimation `size=large`, sans déranger le propriétaire.
4. **Code en TDD** (si l'étape tdd est active) : charge le skill `test-driven-development`, lance le test qui échoue avec la commande de test du projet
   et vois-le échouer avant d'écrire le code (c'est la preuve TDD). **« Tests robustes »** : un test vérifie ce qui compte (l'action a été refusée,
   l'état final est le bon), jamais un message mot pour mot (sauf un texte que la spec fixe lui-même), ni une durée fixe : il attend que la chose
   attendue arrive, avec une limite large. Les tests existants ne sont repris que quand ils posent problème.
   **Projet sensible** (`"sensitive": true`) et changement qui touche à l'argent, aux ordres ou aux secrets : suis aussi `.factory/stages/sensitive.md`.
5. **Revue de code** (si active) : charge toi-même le skill `requesting-code-review`, puis **une seule relecture finale** par un sous-agent neuf
   `[role:think] [kind:final-review] Relecture finale`, avec `.factory/stages/code-review.md` dans sa consigne : un problème ne bloque que s'il est prouvé.
   Vérifie puis corrige toi-même les problèmes bloquants confirmés (skill `receiving-code-review`, même guide), relance les tests, **sans nouvelle
   relecture**. Changement concerné par `sensitive.md` : ses tours, au plus {{maxLoops}} tours.
6. **Passe design** (si active, si l'interface change et si ce n'est pas une petite retouche) : `.factory/stages/design-pass.md`,
   dans le respect de `DESIGN.md` et de sa règle « Textes à l'écran ». **Mises en page** (même passe design désactivée) : un
   écran disposé d'une façon nouvelle ajoute sa mise en page à `DESIGN.md` dans la même PR ; sinon ajoute son nom à la ligne
   « Écrans concernés » de son type d'écran (section « Mises en page » de `design-pass.md` : design repris, document sans cette partie).
   **Fiche stack** : une techno, bibliothèque ou service ajouté, retiré ou changé de version met `STACK.md` à jour (`stack.md`).
   **Spec rangée** : `node .factory/scripts/specs.mjs save <n>` (relis le fichier, retire seulement les phrases de conversation,
   puis `node .factory/scripts/specs.mjs index`) ; pour chaque spec rangée qu'elle modifie : `specs.mjs modified <ancienne> <n>`.
   **Journal des changements** : « Entrée du CHANGELOG » de AGENT.md. Un nouvel écran principal sans connexion va dans
   `e2e/smoke-routes.txt` (un chemin par ligne), que la factory ouvre sur la preview puis en ligne. L'écran suit la maquette choisie.
7. **Vérifie** (skill `verification-before-completion`), jamais de rouge : grosse demande, `npm run typecheck`, `lint`, `test`, `build`, `test:a11y`, `test:e2e`
   s'ils existent ; petite, `typecheck`, `lint`, `build`, puis seulement les tests des fichiers touchés (a11y, e2e : écrans touchés), ciblés : la PR rejoue tout.
8. **PR** (API REST) : résumé en français pour le propriétaire (ce qui change pour lui, la phrase du glossaire ou des décisions),
   `Closes #<n>`, partie technique en anglais avec la section `Code review` décrite dans `code-review.md`. Rien ne change à l'écran
   ni dans l'usage : `<!-- factory-nothing-to-test -->` sur une ligne et « Rien ne change pour vous » (mise en ligne sans recette).
9. **Captures** : si l'interface change et que l'étape screenshots est active, suis `.factory/stages/screenshots.md`, puis mets
   `factory:checks` sur la PR : la factory publie les captures et met elle-même la carte en « Captures à valider » (jamais
   `factory:visual-review` toi-même). Sinon, mets directement `factory:checks`. Portée non prouvée (`sensitive.md`) : pas de `factory:checks`.
10. L'issue garde `factory:building`. Poste sur l'issue un court message avec le lien de la PR et, s'il y a eu une passe design, la ligne
   « Score design : … » ; interface changée : le classement dans ton message de fin (« Petite retouche : pas de critique design »).

Puis termine le run comme le dit AGENT.md : en dernier, retire `factory:running` de l'issue et de la PR.
