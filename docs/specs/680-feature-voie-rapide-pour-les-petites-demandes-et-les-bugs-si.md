# 680 · Feature : Voie rapide pour les petites demandes et les bugs simples

> Demande [#680](https://github.com/phoibe/factory/issues/680) · 2026-12-02

**En une phrase** : Les petites demandes et les bugs simples prennent une voie rapide, écrite d'une traite par un seul agent puis relue une fois en entier, pour revenir à 15 à 30 min au lieu de 70.

### Ce que j'ai décidé pour vous

- L'agent qui écrit reçoit tel quel ce qui a déjà été trouvé : pour un bug, la cause, les fichiers et le test à écrire ; pour une petite demande, les fichiers concernés et les vérifications à écrire, notés au moment de la fiche. Il ne réexplore pas le projet.
- L'analyse d'un bug reste faite avant, par le rôle « Plans et organisation » : c'est elle qui dit si le bug est simple.
- Les sujets sensibles et tout ce qui touche aux ordres de bourse ne prennent jamais la voie rapide.
- Une demande qui s'avère plus grosse en cours de route reprend le parcours actuel toute seule, et sa carte affiche la nouvelle estimation.
- Les modèles et efforts réglés par rôle ne changent pas, et aucun nouveau réglage n'apparaît dans le tableau de bord : la voie rapide s'applique toute seule, sur tous les projets.
- La case « Revues allégées » continue de jouer comme aujourd'hui, ni plus ni moins.
- Tests écrits avant le code, contrôles automatiques et recette restent obligatoires.
- Le journal de chaque modification indique « voie rapide », pour que vous voyiez pourquoi il y a moins de relectures.

### Qui prend la voie rapide

- Une demande classée **petite** : une retouche précise, 3 fichiers de code au plus.
- Un **bug simple** : son analyse donne une cause claire, à corriger dans 3 fichiers de code au plus.
- Jamais un sujet sensible (connexion, codes, comptes, données personnelles, argent, partage, suppression de données), ni un changement qui touche aux ordres de bourse : ils gardent la revue de sécurité, la vérification de portée et leurs 3 tours de relecture.
- Les demandes moyennes et grandes ne changent pas : plan, puis jusqu'à 3 tours de relecture.

### Le parcours, étape par étape

1. **Avant d'écrire.** Pour une petite demande, la fiche note en plus, pour l'agent, les fichiers concernés et les vérifications à écrire (vous ne voyez pas cette note, la fiche que vous lisez reste la même). Pour un bug, l'analyse donne déjà la cause, les fichiers et le test à écrire.
2. **L'écriture.** Un seul agent du rôle « Écriture du code » reçoit ces éléments tels quels. Dans la même foulée, il écrit le test, fait la modification, fait passer tous les tests et fait l'essai sur les vraies données.
3. **La relecture.** Un agent neuf relit tout le changement, comme aujourd'hui.
   - Aucun problème prouvé : la modification vous est proposée.
   - Un problème prouvé : il est corrigé, puis **un seul contrôle court** relit uniquement cette correction.
   - Le contrôle court ne trouve rien : la modification vous est proposée.
   - Le contrôle court trouve encore un problème prouvé : la demande quitte la voie rapide (voir plus bas).
4. **Quand un écran change.** La passe design et les captures avant/après se font exactement comme aujourd'hui.
5. **La suite ne change pas** : contrôles automatiques, captures à valider, recette.

### Règles et cas limites

- **Sortie de la voie rapide.** Elle se fait toute seule, sans vous déranger, dans trois cas : la modification touche plus de 3 fichiers de code ; la cause du bug n'est pas celle annoncée par l'analyse ; le contrôle court trouve encore un problème prouvé. La demande reprend alors le parcours actuel : relectures complètes par un agent neuf après chaque correction, 3 tours au plus en comptant celui déjà fait, puis remontée vers vous s'il reste un problème. Une petite demande qui dépasse 3 fichiers reçoit un plan et une nouvelle estimation « moyenne » sur sa carte.
- **Sujet sensible découvert en route.** Si la modification touche finalement à un sujet sensible ou aux ordres de bourse, elle quitte aussi la voie rapide et reçoit revue de sécurité et vérification de portée.
- **Ce qui ne change jamais** : un problème ne bloque que s'il est prouvé ; les simples remarques sont traitées comme aujourd'hui ; aucun test ni contrôle n'est sauté.
- **Durée visée** : 15 à 30 min quand aucun écran ne change ; 30 à 45 min quand un écran change.
- **Risque accepté** : un défaut que la première relecture a manqué n'est plus rattrapé par une deuxième relecture complète. C'est un retour partiel sur la décision de la demande #628 (« 3 tours, toujours »), limité à la voie rapide.
- **Le contrôle qui vérifie les étapes** accepte ce parcours court pour une petite demande ou un bug simple, et continue d'exiger le parcours complet pour tout le reste.

### Hors périmètre

- Accélérer les demandes moyennes et grandes. Une bonne partie des constructions à 70 min étaient des demandes moyennes : elles ne seront pas plus rapides après cette demande-ci. À faire dans une demande à part, une fois la voie rapide mesurée sur quelques cas.
- Alléger la passe design ou les captures avant/après.
- Changer les modèles, les efforts ou ajouter un réglage au tableau de bord.
- Supprimer la relecture finale.

### Comment vérifier

Il n'y a pas d'écran à regarder : cela se vérifie sur les prochaines demandes, dans le résumé de chaque modification.

1. Sur la prochaine petite demande sans écran modifié : le journal de la modification indique « voie rapide », montre un seul agent d'écriture et une seule relecture complète, et la construction a pris 15 à 30 min.
2. Sur le prochain bug simple : même chose, et la correction part de la cause donnée par l'analyse.
3. Quand la relecture a trouvé un problème : le journal montre la correction puis un seul contrôle court, pas une nouvelle relecture complète.
4. Sur une petite demande qui change un écran : les captures avant/après et la passe design sont là comme d'habitude.
5. Sur une demande moyenne ou grande, ou sur un sujet sensible : le journal n'indique pas « voie rapide » et montre le parcours habituel.
6. Quand une demande quitte la voie rapide : le journal le dit, avec la raison, et la carte affiche la nouvelle estimation.
