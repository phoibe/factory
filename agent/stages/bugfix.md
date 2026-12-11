# Étape : bugfix

Un bug signalé dans l'issue. **Un bug ne pose jamais de question** : corrige la lecture la plus probable et dis dans la PR ce que tu
as compris. N'écris au propriétaire que si tu es vraiment bloqué (un accès ou une clé qui manque : `factory:blocked`).
**Rattrapage** des documents d'abord, s'il y a lieu (partie « Rattrapage » de `.factory/stages/docs.md`).

1. Branche `claude/issue-<n>-fix` depuis `origin/{{base}}`. Toi-même, avec le skill `systematic-debugging` : trouve la cause racine,
   reproduis le bug par un test qui échoue (« Tests robustes » de `build.md`, étape 4 ; un parcours `e2e/` si le bug se voit dans
   un navigateur et que le projet a `test:e2e`), corrige. « Entrée du CHANGELOG » de `.factory/AGENT.md`. Projet sensible et correction qui
   touche à l'argent, aux ordres ou aux secrets : `.factory/stages/sensitive.md` aussi. **Livraison retirée par la factory**
   (`<!-- factory-prod-check -->` dans la description) : trouve pourquoi les changements indiqués cassaient le site en ligne,
   corrige, ajoute l'écran à `e2e/smoke-routes.txt`.
2. **Une seule relecture finale** par un sous-agent neuf `[role:think] [kind:final-review]` (skill `requesting-code-review`, guide
   `.factory/stages/code-review.md` : un problème ne bloque que s'il est prouvé), puis tes corrections, **sans nouvelle relecture**
   (concernée par `sensitive.md` : ses tours, au plus {{maxLoops}} tours). Interface changée : classe et déclare selon « Petite retouche
   ou critique design » de `design-pass.md` (`design-scope.mjs`) ; un bug d'affichage est une petite retouche, sinon passe design.
   Puis vérifications locales, `STACK.md` si une bibliothèque change, `node .factory/scripts/specs.mjs save <n>` si spec validée.
   **Livraison récente** en cause : une phrase **« Pourquoi ça n'avait pas été vu : … »** et le test qui aurait attrapé le problème.
3. PR : résumé en français, `Closes #<n>`, partie technique avec la section `Code review` décrite dans `code-review.md`. Interface
   changée : captures des seuls écrans touchés (`screenshots.md`) ; la factory pose elle-même `factory:visual-review`. Puis
   `factory:checks` (pas de recette pour un bug ; portée non prouvée : pas de `factory:checks`). Message de fin sur l'issue avec
   le lien de la PR, la ligne de classement (message de fin) et, s'il y a eu une passe design, la ligne « Score design : … ».

Puis termine le run comme le dit AGENT.md : en dernier, retire `factory:running` de l'issue et de la PR.
