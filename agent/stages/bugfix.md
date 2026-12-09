# Étape : bugfix

Un bug signalé dans l'issue. Pas de grilling.

**Rattrapage des documents du projet** : si `grill-with-docs` est installé, lis la partie « Rattrapage » de
`.factory/stages/docs.md` et fais-la d'abord si le projet n'a pas encore de glossaire (une seule fois par projet).

1. **Analyse** par un sous-agent du rôle `plan`, lancé avec la description `[role:plan:amont] [kind:bug]` (« Phase amont » dans
   AGENT.md), après le rattrapage éventuel et avant tout autre travail : il lit l'issue, cherche dans le code (skill
   `systematic-debugging`) et te rend soit la question à poser quand le comportement attendu n'est pas clair, soit la
   cause probable, les fichiers concernés et le test qui reproduira le bug. Il dit aussi si c'est un **bug simple** :
   cause claire, à corriger dans 3 fichiers de code au plus, ni sujet sensible ni ordres de bourse (critères de
   l'étape 4 ter de `build.md`). Un bug simple prend la **voie rapide**. Dès qu'il te l'a rendue, lance
   `node .factory/scripts/journal-check.mjs` depuis le dossier du projet (pour un bug simple :
   `node .factory/scripts/journal-check.mjs lane fast`, qui note aussi la voie rapide) : il note tout de suite dans le journal la
   preuve de cette analyse (si la correction reprend sur une autre machine, le relevé du sous-agent n'y sera plus) ;
   les étapes qu'il dit manquantes à ce moment se font dans la suite, rien de plus à faire ici. S'il te dit de
   committer `.factory/journal/`, ne committe rien à ce moment : le journal partira avec la branche de l'étape 2.
   S'il rend une question : pose-la (**une** question simple) sur l'issue, mets `factory:blocked` et termine.
2. Branche `claude/issue-<n>-fix` depuis `origin/{{base}}`. Un sous-agent du rôle `code` (description `[role:code] [kind:build]`)
   part de cette analyse : skill `systematic-debugging`, reproduis le bug par un test qui échoue (règle « Tests robustes »
   de l'étape 4 de `build.md`, à mettre dans sa consigne),
   trouve la cause racine, corrige, le test passe. **Sur la voie rapide**, il reçoit **tels quels** la cause, les
   fichiers et le test de l'analyse, ne réexplore pas le projet et fait dans la même foulée l'essai de l'étape
   3 quater ; si la cause n'est pas celle annoncée, il s'arrête et le dit : lance
   `node .factory/scripts/journal-check.mjs lane exit cause`, puis le parcours habituel (il cherche la cause racine
   comme d'habitude). Plus de 3 fichiers de code : `node .factory/scripts/journal-check.mjs lane exit files`.
   Si le bug se voit dans un navigateur et que le projet a
   `test:e2e`, ce test est un parcours dans `e2e/` : il protège ensuite chaque livraison.
   Si la PR ajoute une ligne au CHANGELOG du projet, applique la règle « Entrée du CHANGELOG » de `.factory/AGENT.md` (« Code et Git »).
   **Livraison retirée par la factory** (la description contient `<!-- factory-prod-check -->`) : la version en
   ligne ne marchait plus après une mise en ligne, et la factory l'a retirée. Suis la description : reprends les
   changements indiqués, trouve pourquoi ils cassaient le site en ligne (souvent une variable d'environnement, une
   migration de base, une page qui plante sans données), corrige, et ajoute l'écran concerné à `e2e/smoke-routes.txt`.
2 bis. **Vérification de portée**, seulement si la correction touche à un sujet sensible ou aux ordres de bourse
   (critères de l'étape 4 ter de `build.md`). Sur la voie rapide, d'abord
   `node .factory/scripts/journal-check.mjs lane exit sensitive`. Un bug n'a pas de fiche : juges-en d'après l'analyse de l'étape 1 et
   d'après ce que la correction modifie réellement. Après la correction et son test, avant la revue de l'étape 3, suis
   l'étape 4 ter de `build.md` : sous-agent neuf du rôle `review` (description `[role:review] [kind:scope-check] Vérification de portée`),
   fait prouvé par une commande, rien de réel touché, casse corrigée avec un test qui échoue d'abord, une seule fois.
   Le résumé de la PR contient la ligne « Portée vérifiée : … » et, tout en bas, le fait prouvé, la commande et son
   résultat. Fait impossible à prouver : « Portée non prouvée : … », PR ouverte sans `factory:checks`, question sur
   l'issue et `factory:blocked`, comme à l'étape 4 ter : une correction de bug est fusionnée sans recette, elle ne part
   donc jamais sans son « ok ». Les autres corrections de bugs ne changent pas.
3. Revue par un sous-agent neuf (rôle `review`, description `[role:review] [kind:final-review] …`, puis
   `[role:review] [kind:review-round] Tour <n>` pour les tours suivants ; skill `requesting-code-review`, comme dans `build.md`, au plus {{maxLoops}} tours, en suivant `.factory/stages/code-review.md` : un problème ne bloque que s'il est prouvé, et une revue neuve repart seulement dans les cas où le guide la demande). Sur la voie rapide : une relecture
   finale complète puis un seul contrôle court (`[role:review] [kind:short-check] Contrôle court`) au lieu des tours,
   comme à l'étape 5 de `build.md` ; sinon rien ne change. Si l'interface change :
   classe la demande selon « Petite retouche ou critique design » de `design-pass.md` et déclare ce classement
   (`node .factory/scripts/design-scope.mjs retouche` ou `… critique`). Un bug d'affichage est une petite retouche :
   pas de passe design, déclare-la seulement. Sinon, passe design (`design-pass.md`). Puis vérifications locales.
   Écris la note de la demande, `docs/notes/<n>.md` (« Note de fin de demande » dans AGENT.md).
   **Contrôle du journal** : lance `node .factory/scripts/journal-check.mjs`. S'il liste des étapes manquantes, fais-les maintenant (outil Skill), puis relance-le jusqu'à « rien ne manque ».
3 bis. **Fiche stack** : si ta PR ajoute, retire ou change de version principale une techno, une bibliothèque ou un service, mets `STACK.md` à jour dans la même PR (format de `.factory/stages/stack.md`). Les contrôles automatiques refusent une PR qui change les bibliothèques sans toucher la fiche.
3 ter. **Spec rangée** : seulement si l'issue contient une spec validée (commentaire `<!-- factory-spec -->`) :
   `node .factory/scripts/specs.mjs save <n>`, comme à l'étape 6 ter de `build.md`.
3 quater. **Essai en conditions réelles**, en lecture seule, comme à l'étape 7 bis de `build.md` : rejoue le bug
   sur les vraies données du projet (vrai GitHub, vrai site en ligne, vrai message publié) : vérifie d'abord que le
   bug s'y voit vraiment, puis que le code corrigé, nourri de ces mêmes données réelles (ou la page de la branche
   face au vrai site), ne le montre plus. Le tout sans rien créer, modifier, envoyer ni supprimer de réel. Le résumé de la PR contient une ligne
   « Essayé en vrai : … » et, pour ce qui ne peut pas être essayé en lecture seule, « Pas vérifié en vrai : … ».
3 quinquies. **Correction d'une livraison récente** (le bug vient d'une demande fusionnée ces derniers jours :
   regarde l'historique des fichiers touchés, `git log`, et les demandes citées dans l'issue) : ajoute au résumé
   une phrase **« Pourquoi ça n'avait pas été vu : … »** (ce que les tests de la livraison ne regardaient pas, en
   langage simple), et un test qui aurait attrapé le problème dès la première livraison (le test qui reproduit
   le bug, nourri autant que possible de données réelles relevées pendant l'essai), cité dans le résumé.
4. PR avec résumé en français et `Closes #<n>`, sa partie technique avec la section `Code review` décrite dans
   `code-review.md`. Si l'interface change : captures des
   seuls écrans touchés (`screenshots.md`) puis `factory:checks` (la factory publie les captures et pose elle-même `factory:visual-review`) ;
   sinon `factory:checks`. La factory fusionne seule quand
   les contrôles passent : pas de recette pour un bug.
   **Portée non prouvée** (étape 2 bis) : pas de `factory:checks`.
   Poste sur l'issue un court message de fin avec le lien de la PR ; si l'interface change, il porte la ligne de classement
   (« Petite retouche : pas de critique design » ou « Critique design faite sur l'écran … ») et, s'il y a eu une passe design, la ligne « Score design : … » (étape 7 de `design-pass.md`).

Puis termine le run comme le dit AGENT.md : en dernier, retire `factory:running` de l'issue et de la PR (issue #674 : un run qui l'oublie laisse la carte « Un agent travaille » alors qu'elle attend le propriétaire).
