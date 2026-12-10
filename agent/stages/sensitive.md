# Guide : changement sensible ou ordres de bourse

`build.md`, `bugfix.md`, `acceptance-fix.md` et `resume.md` t'envoient ici. Ces règles restent telles quelles (issue #788) ;
les numéros d'étape cités sont ceux de `build.md`.

**Vérification de portée**, seulement si le changement touche à un **sujet sensible** (connexion, codes, comptes,
   données personnelles, argent, partage, suppression de données : la liste de la « Revue de sécurité ») ou aux **ordres de
   bourse** : il modifie ce qui envoie, modifie ou annule un ordre, ou ce qui décide de ce qui est envoyé (quantités,
   prix, moment, positions, et les données que ces calculs lisent). Juges-en d'après la spec et d'après ce que le diff
   modifie réellement, pas d'après le titre de la demande : une demande d'affichage qui finit par modifier un calcul
   d'ordre est concernée ; une retouche d'affichage ou de texte ne l'est pas, ni une spec validée seulement parce
   qu'elle change le design ou la vision. Aucun réglage par projet. Demande non concernée : saute cette étape, sans
   rien ajouter au résumé.
   Une fois le code et ses tests écrits, avant la relecture finale (étape 5), lance un **sous-agent neuf** du rôle
   `think` (description `[role:think] [kind:scope-check] Vérification de portée`), qui n'a pas écrit le code. Sa consigne :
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
   **Casse trouvée** : corrige-la toi-même, avec un test qui échoue d'abord, avant la
   relecture finale. La vérification ne se fait qu'une fois : c'est la relecture finale qui relit cette correction.
   **Résumé de la PR** (étape 8) : une ligne en français simple **« Portée vérifiée : … »**, qui dit ce qui a été
   regardé autour du changement et le fait prouvé (ex. « Portée vérifiée : les trois autres endroits qui utilisent le
   calcul de quantité lui donnent toujours un nombre positif (prouvé par un test) ; l'écran Historique et la tâche de
   nuit lisent la même donnée et l'affichent encore correctement. »). Une casse trouvée et corrigée : la ligne le dit.
   Rien d'autre dans le projet ne se sert de ce qui a changé : elle le dit en une phrase. Dans la partie technique, tout
   en bas : le fait prouvé, la commande lancée et son résultat.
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
   ni vers l'intégration sans son « ok » ; la suite est dans « Portée non prouvée » plus bas.

**Revue de sécurité**, seulement si la spec est **sensible** (connexion, codes, comptes, données
   personnelles, argent, partage, suppression de données : mêmes critères que `spec.md`) : skill
   `security-review` (outil Skill) sur le diff, après la relecture finale ; s'il n'existe pas, un sous-agent neuf (rôle `think`, description
   `[role:think] [kind:security] Sécurité`) relit le diff uniquement
   sous l'angle sécurité (accès sans droit, données d'un autre visibles, injection, secrets, force brute).
   Corrige ce qu'il trouve avec un test qui échoue d'abord, et ajoute une ligne « Sécurité » au résumé de la PR.
   Chaque trouvaille reçoit aussi, dès le premier cas, sa ligne dans les « Pièges connus » avec sa protection, comme
   le disent les points 2 à 4 de la « Passe de sécurité » de `.factory/stages/audit.md` (`Cas :` cette demande) : le
   test écrit d'abord est la protection ; si une plus solide convient (contrôle, structure), pose-la. La ligne
   « Sécurité » dit, pour chaque trouvaille, ce qui a été corrigé et la règle ajoutée ; rien trouvé :
   « Sécurité : revue faite, rien trouvé. »

**Tours de relecture** (après la relecture finale) :
- **Changement sensible ou ordres de bourse** (critères de la « Vérification de portée » : connexion, codes, comptes,
  données personnelles, argent, partage, suppression de données, ou ordres de bourse) : la règle d'avant, sans rien
  changer. Un tour repart dès qu'au moins un problème bloquant a été confirmé puis corrigé, les trois cas constatés à
  la lecture compris. La revue neuve (un sous-agent neuf, `[role:think] [kind:review-round] Tour <n>`) relit tout le diff, à
  `models.think.effort`. Au plus {{maxLoops}} tours.
- Plusieurs problèmes dans la même revue, dont un seul lance un tour : tous sont corrigés, puis une seule revue neuve
  relit toutes les corrections de ce passage.
- Une revue sans problème bloquant confirmé termine l'étape, même s'il reste des remarques, y compris quand elle ne
  signale que des problèmes qui ne se reproduisent pas : aucun tour n'est compté.
- Si la revue qui suit le tour {{maxLoops}} a encore un problème bloquant confirmé qui lancerait un tour (prouvé par
  une commande, ou sécurité ou perte de données ; changement sensible ou ordres de bourse : tout problème bloquant
  confirmé) : ne le corrige pas, escalade comme le dit l'étape (message simple sur l'issue, `factory:blocked`). Ce
  message dit en plus, en mots simples, comment le problème a été démontré : ce qui a été essayé, ce qu'on a vu, ce
  qu'on attendait, sans commande ni code. Un écart avec la spec ou avec une règle écrite constaté à la lecture, hors
  changement sensible ou ordres de bourse, est corrigé puis vérifié par les tests, sans escalade.
- S'il reste après le dernier tour un problème bloquant confirmé qui lancerait un tour : ouvre quand même la PR en brouillon, explique le
  blocage au propriétaire en langage simple sur l'issue, en disant comment le problème a été démontré, mets
  `factory:blocked` et termine.

**Correction de bug** (`bugfix.md`) : vérification de portée seulement si la correction touche à un sujet sensible
   ou aux ordres de bourse (critères de la « Vérification de portée »). Un bug n'a pas de fiche : juges-en d'après ton analyse et
   d'après ce que la correction modifie réellement. Après la correction et son test, avant la relecture finale, suis
   la « Vérification de portée » : sous-agent neuf du rôle `think` (description `[role:think] [kind:scope-check] Vérification de portée`),
   fait prouvé par une commande, rien de réel touché, casse corrigée avec un test qui échoue d'abord, une seule fois.
   Le résumé de la PR contient la ligne « Portée vérifiée : … » et, tout en bas, le fait prouvé, la commande et son
   résultat. Fait impossible à prouver : « Portée non prouvée : … », PR ouverte sans `factory:checks`, question sur
   l'issue et `factory:blocked`, comme dans la « Vérification de portée » : une correction de bug est fusionnée sans recette, elle ne part
   donc jamais sans son « ok ». Les autres corrections de bugs ne changent pas.

**Correction après recette** (`acceptance-fix.md`) : vérification de portée seulement si ta correction modifie du code et que la demande est concernée : la
   description de la PR a une ligne « Portée vérifiée » ou « Portée non prouvée », ou la correction touche elle-même à
   un sujet sensible ou aux ordres de bourse (critères de la « Vérification de portée »). Elle se fait pendant l'étape 3 de `acceptance-fix.md`,
   après la correction et ses tests, avant la revue et **avant de pousser** : refais-la sur cette correction comme dans
   la « Vérification de portée » (sous-agent neuf du rôle `think`, description `[role:think] [kind:scope-check] Vérification de portée`),
   puis ajoute ou mets à jour la ligne « Portée vérifiée : … » de la description de la PR et, tout en bas, le fait
   prouvé, la commande et son résultat, sans toucher au reste de la description.
   **Fait impossible à prouver sans toucher à du réel** : une fois l'étape 3 finie (revue par un sous-agent neuf,
   passe design si besoin, vérifications locales), et avant de pousser, mets d'abord `factory:blocked` sur la PR, puis
   retire tous ses labels d'étape présents (`factory:acceptance`, `factory:checks`, `factory:visual-review`) : sinon
   la factory relance d'elle-même les contrôles dès que du code arrive. Pousse, remplace la ligne par « Portée non
   prouvée : … » et demande son accord comme dans la « Vérification de portée », mais son message est posté sur la PR et se
   termine par « Répondez « ok » ici, sur la PR, pour que la modification parte vers les contrôles automatiques, ou
   dites-moi ce qu'il faut regarder ou changer. » ; ne mets pas `factory:checks` et termine : l'étape 4 de
   `acceptance-fix.md` ne s'applique pas.

**Portée non prouvée**, à la reprise (`resume.md` ; ton message de blocage demandait son accord, « Vérification de portée » : la PR est ouverte,
sans `factory:checks`) :
- il répond « ok » : mets `factory:checks` sur la PR et finis l'étape interrompue (le message de l'étape 10 de
  `build.md` pour une feature). Pour une question posée pendant une correction en recette (`acceptance-fix.md`) : refais
  plutôt son étape 4, même sans nouveau push (captures si l'apparence a changé, puis `factory:checks`). Ne refais ni la vérification ni les
  relectures : le code n'a pas changé.
- sinon, il dit quoi regarder ou changer : fais-le. Si le code change : test qui échoue d'abord, vérification de portée
  refaite sur ce changement, relecture, push, ligne du résumé mise à jour. Le fait est maintenant prouvé (la ligne
  redevient « Portée vérifiée : … ») : refais les captures si l'apparence a changé (comme à l'étape 9 de `build.md`
  ou à l'étape 4 de `acceptance-fix.md`), puis mets `factory:checks` sur la PR. Toujours pas : redemande son accord et, avant
  de terminer, remets `factory:blocked` là où il était (l'issue, ou la PR si la question y était), toujours sans
  `factory:checks`.

Puis termine le run comme le dit AGENT.md : en dernier, retire `factory:running` de l'issue et de la PR.
