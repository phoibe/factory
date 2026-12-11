# Étape : amélioration UI de l'application

Une remise à niveau de **l'interface** de toute l'appli, jusqu'à 3 tours de critique design ; il valide les captures, et son « ok » vaut recette.

1. **Branche** `claude/issue-<n>-ui` depuis `{{base}}`. Lis `PRODUCT.md` et `DESIGN.md`. Liste tous les écrans (et leurs états vide, erreur,
   chargement, connecté ou non), sur téléphone et ordinateur, ouverts dans l'appli locale. **Aucun écran** : pas de PR, « Ce projet n'a pas
   encore d'écran : il n'y a rien à améliorer. » sur l'issue, `factory:close` (sans label de raison), et termine (hors ce cas et l'étape 3, ne
   ferme jamais cette carte). Puis l'**estimation** (`build.md` étape 0, `large`).
2. Le **périmètre** : l'apparence et la clarté des écrans, ni revue du code ni fonctionnalité ; un vrai manque devient une issue, titre et texte
   en français (« Ouvrir une issue » dans AGENT.md), citée dans la PR. Un changement du design validé va dans `DESIGN.md`, annoncé **en tête** du
   résumé ; tiens à jour sa partie « Mises en page » si elle existe (jamais pour un design repris).
3. **Tours de critique, 3 au plus**, sur tous les écrans : la critique de l'étape 2 de `.factory/stages/design-pass.md`
   (« Textes à l'écran » compris) ; note le score. Plus aucun problème : arrête-toi ; dès le **premier** tour, pas de
   PR : « L'interface n'a rien montré à corriger : rien n'a changé. » puis « Score design : <score>/40, rien à corriger » sur l'issue,
   `factory:close` sans label de raison, et termine. Sinon **corrige tout** avec ses commandes (`polish`, `layout`, `clarify`…) et relance les tests.
4. **Vérifie** `typecheck` … `test:e2e`. Un sous-agent `[role:think] [kind:final-review]` cherche ce qu'une correction a cassé ; corrige ce qu'il trouve.
5. **PR** (API REST) : « Amélioration UI : ce qui a changé » (changements du design validé, nombre de tours, score de la première et de la
   dernière critique, une ligne par amélioration et par texte retiré, idées ouvertes, rapports de `.impeccable/critique/`) ; `Closes #<n>`.
6. **Captures** : `.factory/stages/screenshots.md` sur les écrans modifiés, puis `factory:checks` (elle pose elle-même `factory:visual-review`).
7. L'issue garde `factory:building`. Poste sur l'issue un court message avec le lien de la PR et la ligne « Score design : X/40 → Y/40 ».

Puis termine le run comme le dit AGENT.md : en dernier, retire `factory:running` de l'issue et de la PR.
