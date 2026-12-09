# 706 · Repérer les tests instables ou qui diffèrent avant et après la fusion

> Demande [#706](https://github.com/phoibe/factory/issues/706) · 2026-12-09

**En une phrase** : La factory relance une fois un contrôle rouge pour repérer ceux qui échouent par moments, et vérifie chaque modification déjà mélangée avec la version du moment avant de l'intégrer.

### Ce que j'ai décidé pour vous

- Pas de nouvel écran d'historique des tests rouges pour l'instant : la trace, ce sont les messages « instable » dans les demandes et la demande de correction ouverte.
- La relance ne concerne pas les pannes passagères (GitHub, réseau, serveur de dev déconnecté) : elles restent réessayées à part, comme aujourd'hui.
- Un contrôle arrêté parce qu'il dépasse la durée maximale n'est pas relancé.
- Seul le contrôle rouge est relancé, pas tous les contrôles : la relance reste courte.
- La demande de correction porte sur le contrôle instable (« Tests », « Parcours »…) : une seule ouverte par contrôle et par projet. Elle donne le lien vers le détail de l'échec, où l'agent retrouve le test exact.
- Cette demande de correction suit le parcours habituel d'un bug et attend son tour comme les autres : elle n'est pas urgente.
- Si la version bouge encore pendant le tour de contrôles d'avant intégration, un nouveau tour repart : rien n'est intégré sans avoir été vérifié dans son mélange exact.
- Après ce tour de plus, votre accord déjà donné reste valable : je ne vous le redemande pas.
- Tout cela vaut pour tous les projets et tous les modes de mise en production (automatique, sur accord, externe comme Pulsar Wheel).
- La factory ne surveille pas les tests que Pulsar Wheel rejoue lui-même après l'intégration : ce serait une autre demande.
- La règle d'écriture des tests reste dans la demande #705.

### Parcours 1 : un contrôle échoue par moments

1. Les contrôles automatiques d'une modification tournent. L'un d'eux est rouge.
2. Avant d'envoyer l'agent, la factory relance ce contrôle une seule fois, sur la même modification, sans rien changer.
3. **Il passe à la relance** : il est déclaré instable.
   - La demande continue son chemin comme si tout avait été vert (recette, intégration). Aucune tentative de correction n'est comptée.
   - Un message apparaît dans la demande : « Le contrôle « Tests » a échoué puis est passé à la relance, sans que rien n'ait changé : il est instable. La demande continue normalement. J'ai ouvert la demande #… pour le rendre fiable. », avec le lien vers le détail de l'échec.
   - Dans le tableau des contrôles, sa ligne indique « instable » au lieu de ✅ ou ❌.
   - Une demande de correction s'ouvre toute seule dans le projet, intitulée « Rendre fiable le contrôle « Tests » : il échoue par moments ». Elle dit dans quelle demande il a été vu et donne le lien vers le détail.
4. **Il est rouge une deuxième fois** : c'est un vrai échec. L'agent corrige, comme aujourd'hui (« tentative 1 sur … »).

### Parcours 2 : les contrôles portent sur le mélange

1. Quand les contrôles démarrent, la factory réunit d'abord la modification avec la version du moment du projet (tout ce qui a été intégré depuis qu'elle a été écrite). C'est ce mélange qui est vérifié, et non plus la modification seule.
2. Les contrôles sont verts, et vient le moment d'intégrer (tout de suite, ou après votre « ok »).
3. **Rien d'autre n'a été intégré entre-temps** : la modification est intégrée, comme aujourd'hui.
4. **Une autre modification a été intégrée entre-temps** : la factory n'intègre pas tout de suite. Elle relance les contrôles sur le nouveau mélange, avec un message : « Une autre modification a été intégrée depuis les derniers contrôles : je les relance sur le nouveau mélange avant d'intégrer celle-ci. Rien à faire de votre côté. »
   - Verts : la modification est intégrée, sans vous redemander votre accord.
   - Rouges : c'est traité comme tout contrôle rouge (relance une fois, puis l'agent corrige si c'est un vrai échec).

### Règles et cas limites

**Contrôle instable**
- Sont relancés : tous les contrôles qui lancent quelque chose du projet (types, lint, tests, build, accessibilité, parcours, failles des dépendances, contrôles supplémentaires du projet). La factory elle-même est concernée aussi, avec sa propre suite de tests.
- Ne sont pas relancés : une panne passagère, un contrôle arrêté par la durée maximale, un contrôle dont le script manque, et le contrôle de la fiche stack (son résultat ne peut pas changer d'une fois à l'autre).
- Plusieurs contrôles rouges en même temps : chacun est relancé une fois. La demande ne continue que si tous passent. Si l'un reste rouge, l'agent corrige celui-là ; ceux qui sont passés à la relance sont quand même signalés instables.
- La durée maximale des contrôles s'applique à chaque passage séparément : la relance ne fait pas déclarer à tort un dépassement.
- Une seule demande de correction ouverte par contrôle instable et par projet. Si le même contrôle est de nouveau instable alors que sa demande est encore ouverte, la factory y ajoute une ligne (« Vu de nouveau dans la demande #… », avec le lien) au lieu d'en ouvrir une autre. Une fois cette demande terminée, un nouveau cas en ouvre une nouvelle.
- Si la demande de correction ne peut pas être ouverte (GitHub ne répond pas), la demande en cours continue quand même, et le message « instable » le dit sans numéro.
- La vérification de la preview avant la recette et celle du site en ligne après l'intégration gardent leur fonctionnement actuel.

**Mélange**
- La « version du moment » est celle où la modification va être intégrée : la version principale du projet, ou, pour un projet « sur accord », celle qui rassemble les modifications en attente.
- Si la modification est en conflit avec la version du moment, le mélange est impossible : comme aujourd'hui, l'agent met la modification à jour, puis les contrôles repartent.
- Les contrôles ne repartent qu'au moment d'intégrer, pas à chaque fois que la version bouge : une demande qui attend votre recette ne consomme rien entre-temps.
- Ce tour de plus n'est pas une tentative de correction : il ne compte pas dans les tentatives.
- Le contrôle de la fiche stack continue de ne regarder que ce que la modification change elle-même, pas ce que les autres ont apporté.
- Les petits envois de documents (glossaire et décisions), intégrés sans contrôles, ne changent pas.

### Hors périmètre

- Un écran ou un historique des tests rouges par projet.
- Rejouer des tests après l'intégration, ou au clic sur « Mise en production ».
- Surveiller les tests que Pulsar Wheel rejoue de son côté après l'intégration.
- Relancer plus d'une fois, ou mesurer à quelle fréquence un test échoue.
- La règle d'écriture des tests (demande #705).
- Changer la façon dont la preview est fabriquée.

### Critères d'acceptation

1. Sur une modification dont un contrôle échoue une fois puis passe : la demande n'est pas envoyée en correction, aucun message « tentative 1 sur … » n'apparaît, le message « instable » nomme le contrôle, et une demande « Rendre fiable le contrôle … » est ouverte dans le projet.
2. Le même contrôle instable une deuxième fois, dans une autre demande, alors que la demande de correction est encore ouverte : pas de deuxième demande de correction, mais une ligne de plus dans la première.
3. Sur une modification dont un contrôle échoue deux fois de suite : l'agent est envoyé corriger avec « tentative 1 sur … », comme aujourd'hui, et aucune demande « Rendre fiable… » n'est ouverte.
4. Une panne passagère ou un dépassement de la durée maximale se comportent exactement comme avant (pas de relance du contrôle, mêmes messages).
5. Deux demandes menées en même temps, chacune verte de son côté mais qui cassent un test une fois réunies : la première est intégrée ; la seconde n'est pas intégrée, ses contrôles repartent sur le mélange, sont rouges, et l'agent corrige.
6. Deux demandes menées en même temps et qui vont bien ensemble : la seconde affiche le message « Une autre modification a été intégrée depuis les derniers contrôles… », ses contrôles repartent une fois, puis elle est intégrée sans que vous ayez à redonner votre accord.
7. Une demande seule, sans autre intégration entre-temps : elle est intégrée dès les contrôles verts, sans tour de plus.
8. Le détail des contrôles d'une modification écrite avant une autre intégration montre qu'ils ont tourné sur le mélange (la nouveauté de l'autre modification y est présente).
