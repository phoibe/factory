# Guide : la relecture finale (un problème ne bloque que s'il est prouvé)

`build.md` (étape 5, et par elle le socle d'un nouveau projet), `bugfix.md` et `audit.md` t'envoient ici. Le relecteur, un sous-agent
neuf qui n'a pas écrit le code (`[role:think] [kind:final-review] …`), lit ce fichier et suit « Ce que rend le relecteur ». Ce guide
prime sur les niveaux (Critical, Important, Minor) des skills `requesting-code-review` et `receiving-code-review`. Il ne change rien à
la revue ni à la passe de sécurité, ni à la première lecture de tout le code d'une review générale. Sensible : `sensitive.md`.

## Ce que rend le relecteur

Deux listes : les **problèmes bloquants** et les **simples remarques**. Un problème n'est bloquant que s'il est **prouvé** par une
commande que le relecteur a lancée lui-même : il donne la commande exacte, ce qu'elle a affiché, et ce qu'elle aurait dû afficher.
Afficher un morceau de code (`cat`, `grep`, `git diff`) est une lecture, pas une preuve. Pour chaque problème bloquant, il dit aussi
son genre : prouvé par une commande, sécurité ou perte de données, écart avec la spec, écart avec une règle écrite. Trois cas restent bloquants sans commande :
- un problème de **sécurité ou de perte de données** qu'on ne peut pas démontrer sans toucher à du réel : il explique le scénario ;
- un **écart avec la spec** qui se voit à la lecture, par exemple un critère d'acceptation qui n'est pas fait : il cite le critère ;
- un **écart avec une règle écrite** du projet ou de la factory : il cite la règle et l'endroit qui ne la respecte pas.
Tout le reste est une **simple remarque**, qui ne bloque jamais, ne compte pas dans les tours et n'est jamais remontée au propriétaire.
Il dit aussi en une ligne si la PR ajoute un mécanisme sans en retirer un ; si oui, l'agent le note dans le résumé de la PR, sans bloquer.

## Avant de corriger

L'agent qui corrige (toi, skill `receiving-code-review`) relance lui-même la commande : le problème est **confirmé** s'il se reproduit
et si le résultat attendu par le relecteur est bien ce que demande la spec. Sinon il ne corrige rien : le problème devient une simple
remarque. Sans commande, il vérifie à la lecture le scénario, le critère ou la règle. Il corrige les problèmes confirmés et relance les
tests ; quand la preuve est un test qui échoue, ce test reste dans le projet. Les remarques simples qu'il a vérifiées lui-même (un test
oublié, un nom trompeur) sont corrigées aussi, sans nouvelle revue ; les autres, notées dans la PR. Puis c'est fini, sans nouvelle relecture.

Dans la PR, la partie technique (en anglais) a une section `Code review` : `Blocking problems` (chaque problème confirmé, avec sa commande, ce
qu'elle a affiché et ce qu'elle aurait dû afficher, ou le scénario, le critère, la règle ; puis ce qui l'a corrigé), `Remarks`
(chaque remarque, `fixed` ou `not fixed`), `Rounds` (les tours d'un changement concerné par `sensitive.md`) ; `none` quand une liste est vide.
