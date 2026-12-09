# Étape : build (construction d'une feature)

Le propriétaire a validé la spec (dernier commentaire `<!-- factory-spec -->`). Construis-la jusqu'à une PR.

0. **Estimation de durée.** Avant de commencer, évalue honnêtement la taille de la feature (`small`, `medium` ou `large`,
   voir « Taille d'une demande » dans AGENT.md : si le propriétaire l'a donnée ou corrigée dans l'issue, reprends la sienne)
   et le temps de travail réaliste qu'il te reste, en minutes, sous forme de fourchette (ni marge de sécurité excessive, ni
   vœu pieux ; le haut ne dépasse pas 2,5 fois le bas). Publie-la en commentaire sur l'issue, avec en 2e ligne le marqueur
   `<!-- factory-estimate size=<taille> min=<bas> max=<haut> -->` et une phrase en français pour le propriétaire
   (ex. « Je pense que c'est une petite feature : entre 10 et 20 min »). Le tableau lit ce marqueur.
   **Repères mesurés** (de la spec validée à la PR ouverte, revue et passe design comprises) : une petite feature
   prend 5 à 20 min, une moyenne 15 à 30 min, une grosse 30 à 60 min. Les estimations passées étaient 2 à 3 fois
   trop hautes (« 40 à 90 min » pour des features faites en 10 à 25 min) : pars de ces repères, pas d'un temps humain. Si en cours de route
   tu dépasses le haut de ta fourchette, publie une nouvelle estimation (même format) pour ce qu'il reste à faire.
0 bis. **Rattrapage des documents du projet** : si `grill-with-docs` est installé, lis la partie « Rattrapage » de
   `.factory/stages/docs.md` et fais-la d'abord si le projet n'a pas encore de glossaire (une seule fois par projet).
0 ter. **Classement design**, seulement si la demande change l'interface : classe-la dès cette première lecture,
   selon « Petite retouche ou critique design » de `.factory/stages/design-pass.md`, et déclare ton classement avec
   la commande qu'elle donne (`node .factory/scripts/design-scope.mjs retouche` ou `… critique`).
1. **Branche** `claude/issue-<n>-<mot-clé>` depuis `{{base}}` (à jour : `origin/{{base}}`).
2. **Projet vide ?** Si le dépôt n'a pas encore d'application, crée-la selon la stack de `PRODUCT.md` (sans fiche produit, choisis-la avec les critères de `.factory/stages/framing.md`), avec dès le
   départ les scripts npm `typecheck`, `lint`, `test`, `build`, `test:a11y` (Playwright + axe-core sur les
   pages principales) et `test:e2e` (voir l'étape 4 bis). Ces scripts sont ceux que lancent les contrôles automatiques.
3. **Parcours selon la taille** (ton estimation de l'étape 0). Pas de validation humaine du plan. Dans tous les cas,
   une relecture finale (étape 5, avec ses tours après correction) par un sous-agent du rôle `review`, et les mêmes tests et contrôles ;
   passe design et captures selon ce classement (étape 0 ter) :
   - **petite** : pas de plan écrit ; un sous-agent du rôle `code` (description `[role:code] [kind:build] …`) l'écrit
     d'une traite (tu ne codes plus toi-même,
     voir « Modèles par rôle » dans AGENT.md). Elle prend la **voie rapide**, sauf si la spec est sensible ou touche
     aux ordres de bourse (alors : ce parcours sans voie rapide, avec les étapes 4 ter et 5 bis et les tours de
     l'étape 5). Avant de lancer le sous-agent : `node .factory/scripts/journal-check.mjs lane fast` depuis le
     dossier du projet. Il reçoit **tels quels** la spec et sa note `<!-- factory-build-note … -->` (fichiers
     concernés, vérifications à écrire ; lue avec `thread.mjs` ; absente d'une spec plus ancienne : il reçoit la spec
     seule), avec la consigne de ne pas réexplorer le projet ; dans la même foulée il écrit les tests, fait la
     modification, fait passer tous les tests et fait l'essai en conditions réelles de l'étape 7 bis (il te rend ce
     qu'il a regardé et vu, pour le résumé de la PR). Une voie rapide ne prend **jamais** un sujet sensible ni les
     ordres de bourse. Si elle touche finalement plus de 3 fichiers de
     code, elle devient moyenne : lance `node .factory/scripts/journal-check.mjs lane exit files`, fais écrire le plan
     avant la PR (le verrou le demande) et publie une nouvelle estimation
     `size=medium` (même format), sans déranger le propriétaire. Un sujet sensible ou les ordres de bourse découverts
     en route : `node .factory/scripts/journal-check.mjs lane exit sensitive`, puis les étapes 4 ter et 5 bis et les
     tours habituels. Quelle que soit la raison de la sortie (`files`, `sensitive` ou `short-check`), publie une nouvelle estimation (même format) pour ce qu'il reste à faire, pour que la carte l'affiche ;
   - **moyenne** (si l'étape plan est active) : un sous-agent du rôle `plan` (description `[role:plan] [kind:plan] Plan`)
     écrit le plan (skill `writing-plans`),
     court, enregistré dans `docs/plans/issue-<n>.md` ; puis **un seul** sous-agent du rôle `code` l'exécute
     **d'une traite** (skill `executing-plans`), sans confier chaque tâche à un sous-agent ni la faire relire
     séparément ;
   - **grande** (si l'étape plan est active) : un sous-agent du rôle `plan` (`[role:plan] [kind:plan] Plan`) écrit le plan (skill `writing-plans`)
     dans `docs/plans/issue-<n>.md`, puis `subagent-driven-development` : chaque tâche confiée à un sous-agent du
     rôle `code` (`[role:code] [kind:build] Tâche <N>` ; rôle `plan` pour une tâche d'architecture) et relue (`[role:code] [kind:task-review] …`).
     **Tâches parallélisables** : dans le plan, marque chaque tâche « parallélisable » (elle n'attend aucune autre
     tâche et ne touche ni les mêmes fichiers ni les mêmes tests que les autres tâches encore à faire) ou
     « séquentielle (après la tâche N) ». Puis, avec le skill `dispatching-parallel-agents` :
     - committe tout avant de lancer (une copie ne voit que le travail committé), en ajoutant tes fichiers par leur
       nom : jamais `git add -A` ni `git add .` tant que des copies existent, sinon elles partiraient dans la PR. Puis
       lance ensemble les tâches parallélisables prêtes, **3 sous-agents au plus à la fois**, chacun avec
       `isolation: "worktree"` (sa propre copie du projet, c'est ce que le journal compte) et
       `run_in_background: true` (pour qu'une place libérée serve aussitôt). Donne à chacun le dernier commit de la
       branche de la demande : sa copie doit en partir (sinon il s'y replace avec `git reset --hard <commit>` avant
       de commencer). Dis-lui aussi d'installer les dépendances dans sa copie avant de tester, et de committer son
       travail sur la branche de sa copie. Cette
       règle remplace, pour ces tâches seulement, l'interdiction du skill `subagent-driven-development` de lancer
       plusieurs sous-agents de construction en même temps ;
     - quand l'un revient : fais relire sa tâche comme d'habitude, sur la branche de sa copie (du commit où elle est
       partie jusqu'à son dernier commit) ; les corrections se committent sur cette même branche (un nouveau
       sous-agent de correction part du dernier commit de cette branche, pas de celle de la demande). Puis fusionne-la
       dans la branche de la demande (`git merge`) et retire la copie (`git worktree remove`) ; la tâche prête suivante
       prend sa place. Une tâche séquentielle ne part qu'une fois la tâche dont elle dépend relue et fusionnée ;
     - **conflit à la fusion** : règle-le toi-même s'il est simple ; sinon abandonne cette fusion et refais la tâche
       en cause après l'autre, de façon séquentielle. Ne dérange jamais le propriétaire pour ça ;
     - après la dernière fusion, relance toute la suite de tests sur l'ensemble ; un test rouge se corrige (cause
       trouvée) avant la relecture finale ;
     - plan sans tâche parallélisable : tout s'enchaîne l'une après l'autre, comme avant. Modèles par rôle
       et montée d'un cran inchangés (voir « Modèles par rôle »). Petites et moyennes demandes : jamais de parallèle.
   Si l'étape plan est désactivée, le code s'écrit d'une traite par un seul sous-agent `code`, sans plan écrit.
   Le journal de la PR indique tout seul le parcours (« Parcours : petite demande… ») et la voie rapide (« Voie rapide : … »).
4. **Code en TDD** (si l'étape tdd est active) : skill `test-driven-development`, test qui échoue d'abord.
   Mets dans la consigne de chaque sous-agent `code` : il charge lui-même le skill `test-driven-development` (outil Skill), lance le test qui échoue avec la commande de test du projet et le voit échouer avant d'écrire le code (c'est la preuve TDD).
   **« Tests robustes »** : un test ne dépend ni de la formulation exacte d'un message, ni de la vitesse de la machine.
   - **Pas de dépendance au texte exact** : le test vérifie ce qui compte vraiment (l'action a été refusée, l'état
     final est le bon, l'alerte est bien partie), il ne compare pas un message mot pour mot. Exception : quand le
     texte lui-même est ce que la spec fixe (un libellé choisi par le propriétaire), le test peut le vérifier.
   - **Pas de dépendance à la vitesse** : le test n'attend pas une durée fixe en espérant que la machine aura fini ; il
     attend que la chose attendue arrive, avec une limite large pour ne pas échouer sur une machine plus lente.
   Mets aussi cette règle dans la consigne de chaque sous-agent `code` ; elle vaut aussi pour les parcours de l'étape 4 bis.
   Elle vaut pour les tests écrits à partir de maintenant : les tests existants du projet ne sont pas repris un par
   un, ils sont corrigés quand ils posent problème.
4 bis. **Parcours rejoués à chaque livraison** : chaque critère d'acceptation de la spec que l'on peut vérifier
   dans un navigateur devient un test de parcours Playwright dans `e2e/` (un fichier par feature, un test par
   critère, nommé en français avec les mots du critère : « je vois le créneau commun quand tout le monde est libre »).
   Lancés par `npm run test:e2e`, ils démarrent l'appli en local avec la base de test, comme `test:a11y`.
   Si le projet n'a pas encore `test:e2e`, ajoute-le dans cette PR (Playwright, `CHROMIUM_PATH` comme pour
   `test:a11y`) : les contrôles automatiques le lancent ensuite à chaque livraison, et une feature ne peut plus
   en casser une autre sans que ça se voie. Ajoute aussi chaque nouvel écran principal, sans connexion, à
   `e2e/smoke-routes.txt` (un chemin par ligne) : la factory ouvre ces écrans sur la preview avant de la
   montrer au propriétaire, puis sur le site en ligne après la mise en ligne. Skill `webapp-testing` s'il est
   installé, pour piloter le navigateur.
4 ter. **Vérification de portée**, seulement si le changement touche à un **sujet sensible** (connexion, codes, comptes,
   données personnelles, argent, partage, suppression de données : la liste de l'étape 5 bis) ou aux **ordres de
   bourse** : il modifie ce qui envoie, modifie ou annule un ordre, ou ce qui décide de ce qui est envoyé (quantités,
   prix, moment, positions, et les données que ces calculs lisent). Juges-en d'après la spec et d'après ce que le diff
   modifie réellement, pas d'après le titre de la demande : une demande d'affichage qui finit par modifier un calcul
   d'ordre est concernée ; une retouche d'affichage ou de texte ne l'est pas, ni une spec validée seulement parce
   qu'elle change le design ou la vision. Aucun réglage par projet. Demande non concernée : saute cette étape, sans
   rien ajouter au résumé.
   Une fois le code et ses tests écrits, avant la relecture finale (étape 5), lance un **sous-agent neuf** du rôle
   `review` (description `[role:review] [kind:scope-check] Vérification de portée`), qui n'a pas écrit le code. Sa consigne :
   - chercher ce que le changement peut casser **en dehors des fichiers modifiés** : les autres endroits qui se
     servent du code touché, les fichiers et données partagés, les écrans qui affichent la même information, les
     tâches planifiées qui lisent ce qui a changé ;
   - dire le **fait précis** qui rend le changement sûr (par exemple « aucun autre endroit ne donne une valeur vide à
     ce calcul ») et le **prouver** par une commande qui fait tourner le vrai code ou un test : montrer un morceau de
     code ou affirmer ne prouve rien. Un test qui sert de preuve reste dans le projet, avec les autres tests (tu le
     commites avec le reste) ;
   - ne toucher à **rien de réel** : aucun ordre envoyé, aucune vraie donnée modifiée, jamais l'appli lancée avec les
     réglages de production ;
   - te rendre le fait, la commande lancée et son résultat, les endroits regardés, et chaque casse trouvée avec la
     commande qui la montre. Il ne corrige rien lui-même.
   **Casse trouvée** : fais-la corriger par un sous-agent du rôle `code`, avec un test qui échoue d'abord, avant la
   relecture finale. La vérification ne se fait qu'une fois : c'est la relecture finale qui relit cette correction.
   **Résumé de la PR** (étape 8) : une ligne en français simple **« Portée vérifiée : … »**, qui dit ce qui a été
   regardé autour du changement et le fait prouvé (ex. « Portée vérifiée : les trois autres endroits qui utilisent le
   calcul de quantité lui donnent toujours un nombre positif (prouvé par un test) ; l'écran Historique et la tâche de
   nuit lisent la même donnée et l'affichent encore correctement. »). Une casse trouvée et corrigée : la ligne le dit.
   Rien d'autre dans le projet ne se sert de ce qui a changé : elle le dit en une phrase. Dans la partie technique, tout
   en bas : le fait prouvé, la commande lancée et son résultat. Les lignes « Essayé en vrai » et « Pas vérifié en
   vrai » ne changent pas.
   **Fait impossible à prouver sans toucher à du réel** (il faudrait, par exemple, envoyer un vrai ordre) : le
   sous-agent va aussi loin que possible sans rien toucher de réel, et la ligne du résumé devient **« Portée non
   prouvée : … »**, avec ce qui reste à regarder. Fais la suite normalement jusqu'à la PR ouverte (étapes 5 à 8, et les
   captures de l'étape 9), puis arrête-toi : ne mets pas `factory:checks` sur la PR. Écris sur l'issue ce qui n'a pas
   pu être prouvé et pourquoi, avec le lien de la PR, et termine par « Répondez « ok » ici pour que la modification
   parte vers les contrôles automatiques, ou dites-moi ce qu'il faut regarder ou changer. » Pour une correction de
   bug, ajoute : « Votre « ok » la met aussi en ligne directement dès que les contrôles sont verts, sans passer par la
   recette. » Mets `factory:blocked`
   sur l'issue (pas sur la PR) et termine : sa réponse doit être écrite sur l'issue (sur la PR, sans label, elle serait
   ignorée), et le message de l'étape 10 n'est pas posté : cette question le remplace. Rien ne part vers les contrôles
   ni vers l'intégration sans son « ok » ; la suite est dans `resume.md`.
5. **Revue de code** (si active) : charge d'abord toi-même le skill `requesting-code-review` (outil Skill),
   puis lance comme il l'explique un **sous-agent** (rôle `review` : c'est la relecture finale, description `[role:review] [kind:final-review] Relecture finale`) qui n'a pas écrit le code, avec un contexte neuf : il
   relit le diff contre la spec et les standards du dépôt, en suivant `.factory/stages/code-review.md` (mets-le dans
   sa consigne) : un problème ne bloque que s'il est prouvé, le reste est une simple remarque. Revues allégées
   allumées et petite feature : cette relecture finale reçoit l'effort `medium` au plus, comme le dit `.factory/AGENT.md`. Fais vérifier puis
   corriger les problèmes bloquants confirmés (skill `receiving-code-review`, même guide dans la consigne ; sous-agent
   `[role:code] [kind:review-fix] …`), puis, seulement si le guide le demande (problème prouvé par une commande, ou
   risque de sécurité ou de perte de données ; changement sensible ou ordres de bourse : règle d'avant), relance une
   revue neuve (`[role:review] [kind:review-round] Tour <n>`), qui relit ce que dit le guide. Au plus {{maxLoops}} tours, comptés comme le dit le guide.
   **Sur la voie rapide** (étape 3), après les corrections de la relecture finale, pas de `review-round` : **un seul
   contrôle court** (`[role:review] [kind:short-check] Contrôle court`, voir « Voie rapide : le contrôle court » dans
   le guide). Rien de prouvé : l'étape est finie. Un problème prouvé et confirmé : lance
   `node .factory/scripts/journal-check.mjs lane exit short-check`, publie une nouvelle estimation (même format, étape 0), fais-le corriger, puis les tours habituels
   (`[kind:review-round] Tour 2`…), {{maxLoops}} au plus **en comptant celui déjà fait**. Passe design et captures
   (étapes 6 et 9) inchangées.
   S'il reste après le dernier tour un problème bloquant confirmé qui lancerait un tour (un écart avec la spec ou une
   règle écrite se corrige, sauf changement sensible ou ordres de bourse, comme le dit le guide) : ouvre quand même la PR en brouillon, explique le
   blocage au propriétaire en langage simple sur l'issue, en disant comment le problème a été démontré, mets
   `factory:blocked` et termine.
5 bis. **Revue de sécurité**, seulement si la spec est **sensible** (connexion, codes, comptes, données
   personnelles, argent, partage, suppression de données : mêmes critères que `spec.md`) : skill
   `security-review` (outil Skill) sur le diff ; s'il n'existe pas, un sous-agent neuf (rôle `review`, description `[role:review] [kind:security] Sécurité`) relit le diff uniquement
   sous l'angle sécurité (accès sans droit, données d'un autre visibles, injection, secrets, force brute).
   Corrige ce qu'il trouve avec un test qui échoue d'abord, et ajoute une ligne « Sécurité » au résumé de la PR.
   Chaque trouvaille reçoit aussi, dès le premier cas, sa ligne dans les « Pièges connus » avec sa protection, comme
   le disent les points 2 à 4 de la « Passe de sécurité » de `.factory/stages/audit.md` (`Cas :` cette demande) : le
   test écrit d'abord est la protection ; si une plus solide convient (contrôle, structure), pose-la. La ligne
   « Sécurité » dit, pour chaque trouvaille, ce qui a été corrigé et la règle ajoutée ; rien trouvé :
   « Sécurité : revue faite, rien trouvé. »
6. **Passe design** (si active, si l'interface change et si ce n'est pas une petite retouche) : suis `.factory/stages/design-pass.md`
   (critique impeccable de chaque écran créé ou modifié, puis correction de tout ce qu'elle trouve), en
   respectant `DESIGN.md` (pas de nouvelle couleur ou police hors de ce fichier) et la règle
   « Textes à l'écran » de `design-pass.md`.
   **Mises en page** (même si la passe design est désactivée), quand `DESIGN.md` a sa partie « Mises en page » : quand
   ta PR crée un écran disposé d'une façon nouvelle, ajoute sa mise en page à cette partie (format de la section du
   même nom de `design-pass.md`) dans la même PR. Quand l'écran suit une mise en page déjà décrite, ajoute son nom à la
   ligne « Écrans concernés » de ce type d'écran. Deux exceptions (règles de cette section de `design-pass.md`) : un
   **design repris** ne change jamais cette partie, ses écrans la suivent ; un document **sans** cette partie ne la
   reçoit que si la demande la réclame.
6 bis. **Fiche stack** : si ta PR ajoute, retire ou change de version principale une techno, une bibliothèque ou un service, mets `STACK.md` à jour dans la même PR (format de `.factory/stages/stack.md`). Les contrôles automatiques refusent une PR qui change les bibliothèques sans toucher la fiche.
6 ter. **Spec rangée** : la spec validée devient un document du projet, dans cette PR (elle arrive dans le projet à
   la fusion ; une demande abandonnée n'en laisse donc aucune). Lance `node .factory/scripts/specs.mjs save <n>`
   depuis le dossier du projet : il range la dernière spec validée de l'issue dans `docs/specs/<n>-<titre>.md`
   (lien vers la demande et date en tête, sans les signatures ni la demande de validation) et met à jour le sommaire
   `docs/specs/README.md` (ne l'écris jamais à la main). Relis le fichier : il garde le contenu de la spec, en français ;
   retire seulement les phrases de conversation qui ne décrivent pas la feature (remerciements, « je passe à la spec »),
   puis relance `node .factory/scripts/specs.mjs index` pour que le sommaire suive.
   **Feature qui change une feature déjà rangée** : regarde le sommaire ; pour chaque ancienne spec que celle-ci
   modifie, lance `node .factory/scripts/specs.mjs modified <ancienne> <n>`. L'ancienne spec n'est jamais réécrite :
   elle reçoit seulement en tête la ligne « Modifiée par la demande n° … ».
   Pas de spec rangée pour un cadrage (`factory:project`) ni une revue générale (`factory:audit`), ni une amélioration UI (`factory:ui-polish`) ; les demandes livrées
   avant cette règle ne se rattrapent pas. Si `save` répond que l'issue n'a aucune spec validée, il n'y a rien à ranger :
   ignore la ligne « spec rangée » du contrôle du journal.
6 quater. **Présentation du projet** (`README.md`) : relis-la dans cette PR et mets-la à jour si la feature change
   quelque chose de visible (une possibilité, la page d'accueil, l'adresse du site, la façon de lancer), au modèle de
   `.factory/stages/readme.md` (en français, courte, capture de la page d'accueil, jamais de licence ajoutée). Une
   présentation pas encore au modèle est remise à niveau d'un coup. Cela ne bloque jamais la PR. Pas pour la factory elle-même
   (quand `repo` et `factory` du payload sont le même dépôt). Si la PR ajoute une ligne au CHANGELOG du projet, applique la règle « Entrée du CHANGELOG » de `.factory/AGENT.md` (« Code et Git »).
7. **Vérifie** localement : `npm run typecheck`, `lint`, `test`, `build` (et `test:e2e`) doivent passer
   (skill `verification-before-completion`). Ne termine pas sur du rouge.
   Écris la note de la demande, `docs/notes/<n>.md` (« Note de fin de demande » dans AGENT.md : tours de relecture, ce que la relecture a fait corriger).
   **Contrôle du journal** : lance `node .factory/scripts/journal-check.mjs`. S'il liste des étapes manquantes, fais-les maintenant (outil Skill), puis relance-le jusqu'à « rien ne manque ».
7 bis. **Essai en conditions réelles** (issue #385 : les deuxièmes demandes juste après une livraison venaient de
   tests qui ne tournaient que sur des exemples inventés). Après les tests et avant d'ouvrir la PR, rejoue le parcours
   de la demande sur les vraies données du projet, **en lecture seule** : le vrai dépôt GitHub (ses vraies issues, PR,
   labels via `gh api` en lecture, leurs messages via `node .factory/scripts/thread.mjs <numéro>`), le vrai site en ligne (ouvre-le, lis la page), le vrai message
   déjà publié, le vrai fichier de configuration. Fais tourner ton code sur ces données réelles (par exemple ta
   fonction appliquée à la vraie réponse de l'API, la page de la branche contre le vrai site) et compare avec ce
   que la spec attend. Si ton code écrit quelque part, donne-lui seulement les vraies réponses déjà lues : ne le
   laisse jamais appeler lui-même le vrai service. Ne démarre jamais l'appli ni une migration avec les réglages de
   production (vraie base de données, vraies clés) : lis seulement ce que la production montre. **Lecture seule stricte** : ne crée, ne modifie, n'envoie ni ne supprime rien de réel pour
   « essayer » (pas de message de test, pas de label posé pour voir, pas d'écriture en production, pas de
   formulaire envoyé). Si l'essai montre un problème, corrige-le (avec un test qui échoue d'abord) comme un test
   rouge, avant la PR.
   Dans le résumé de la PR, écris une ligne **« Essayé en vrai : … »** (ce que tu as regardé, sur quelles vraies
   données, et ce que tu as vu), et une ligne **« Pas vérifié en vrai : … »** pour chaque partie qu'on ne peut pas
   essayer en lecture seule (il faudrait écrire de vraies données, un service extérieur intervient, la mise en
   ligne elle-même) : le propriétaire sait ainsi quoi regarder pendant la recette. Rien à essayer (outillage pur) :
   « Pas vérifié en vrai : rien à essayer, … » en une phrase. Le verrou refuse d'ouvrir une PR sans l'une de ces lignes.
8. **PR** (via l'API REST, voir AGENT.md) avec en tête un résumé en français pour le propriétaire (ce qui change pour
   lui, et la phrase du glossaire / des décisions si la spec en contient une), puis `Closes #<n>`, puis les détails techniques en anglais
   (avec la section `Code review` décrite dans `code-review.md`).
   **Rien à tester pour lui ?** Si la PR ne change rien à l'écran ni dans l'usage de l'appli (tests, robustesse,
   nettoyage du code, outillage), mets `<!-- factory-nothing-to-test -->` sur une ligne de la description et dis-le
   dans le résumé (« Rien ne change pour vous »). La factory la mettra en ligne dès que les contrôles sont verts,
   sans lui demander de recette. Au moindre changement visible ou d'usage, pas de marqueur.
9. **Captures** : si l'interface change et que l'étape screenshots est active, suis
   `.factory/stages/screenshots.md`, puis mets `factory:checks` sur la PR : la factory publie les captures
   et met elle-même la carte en « Captures à valider » (issue #455 ; les contrôles tournent pendant que le propriétaire
   regarde les captures, son « ok » vaut recette). Ne pose jamais `factory:visual-review` toi-même.
   Sinon, mets directement `factory:checks` sur la PR.
   **Portée non prouvée** (étape 4 ter) : pas de `factory:checks`, arrête-toi comme elle le dit.
10. L'issue garde `factory:building`. Poste sur l'issue un court message avec le lien de la PR et, s'il y a eu une passe design, la ligne
   « Score design : … » (étape 7 de `design-pass.md`), et, si l'interface change, la ligne de classement dans ton message de fin
   (« Petite retouche : pas de critique design » ou « Critique design faite sur l'écran … »).

Puis termine le run comme le dit AGENT.md : en dernier, retire `factory:running` de l'issue et de la PR (issue #674 : un run qui l'oublie laisse la carte « Un agent travaille » alors qu'elle attend le propriétaire).
