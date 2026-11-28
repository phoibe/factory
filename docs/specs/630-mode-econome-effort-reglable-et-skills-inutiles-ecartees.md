# 630 · Mode économe, effort réglable et skills inutiles écartées

> Demande [#630](https://github.com/phoibe/factory/issues/630) · 2026-11-28

**En une phrase** : un interrupteur « Mode économe » et un réglage de l'effort pour chaque type de tâche, dans les Réglages généraux, font consommer moins la factory, et les skills qui ne lui servent pas sont écartées de ses lancements.

### Parcours

**1. Régler l'effort de chaque type de tâche.** Dans les Réglages généraux, bloc « Modèles », chaque ligne (Plans et organisation, Écriture du code, Revue, Relectures d'une review générale, Tâches simples) reçoit, à côté de la liste du moteur, une liste « Effort » : Faible, Moyen, Élevé. Au départ, tout est réglé comme aujourd'hui : Élevé pour les plans, la revue et les relectures d'une review générale, Moyen pour le code, Faible pour les tâches simples. Un changement s'enregistre avec la barre « Enregistrer » et sert dès le lancement suivant, sur tous les projets.

**2. Allumer ou couper le mode économe.** Dans les Réglages généraux, un interrupteur « Mode économe », valable pour tous les projets. Il est allumé dès la livraison ; vous le coupez d'un clic si la qualité baisse, puis vous enregistrez avec la même barre « Enregistrer ».

**3. Ce que fait le mode économe.** Seulement ce que les réglages d'effort ne savent pas dire :
- pour une petite demande, la relecture finale se fait à l'effort Moyen au plus (si vous avez réglé la Revue sur Faible, elle reste à Faible), toujours sur le moteur choisi pour la Revue ;
- les relectures 2 et 3 sont allégées : le nouveau relecteur ne relit que les corrections et ce qu'elles touchent, à l'effort Moyen au plus, au lieu de tout relire.

Mode économe éteint, rien de cela ne s'applique : les trois relectures restent complètes, à l'effort réglé pour la Revue.

**4. Comparer sur la page « Consommation ».** Chaque demande garde la trace du mode avec lequel elle a été faite. La page « Consommation » reçoit une liste « Mode économe » (Tous, Allumé, Éteint), à côté de « Période » et « Taille », pour comparer les deux. Les niveaux d'effort se comparent déjà : chaque couple moteur et effort a sa ligne.

**5. Écarter les skills qui ne servent pas à la factory.** Le module de skills générique de votre compte Claude (quinze skills, dont neuf que la factory installe déjà elle-même, et une présentation qui ordonne de charger une skill avant toute réponse, à l'opposé des consignes de la factory) et les autres skills de votre compte (une vingtaine : bureautique, navigateur, vos skills personnelles) sont écartés des lancements de la factory.
- Si un réglage de la factory le permet, c'est fait sans toucher à votre compte.
- Sinon, l'agent vous indique le réglage exact à changer dans votre environnement cloud Claude, et c'est vous qui le changez, en sachant que cela peut les retirer aussi de vos autres sessions dans cet environnement.

### Règles et cas limites
- Toujours 3 relectures au plus, mode économe allumé ou éteint. Le risque accepté du mode économe : un défaut du code de départ que la première relecture a manqué n'est plus rattrapé aux relectures suivantes.
- La première relecture finale d'une demande moyenne ou grande et celle d'une correction de bug gardent l'effort réglé pour la Revue. L'analyse de départ et les questions aussi : à ce moment-là, la taille n'est pas encore connue.
- Trois niveaux d'effort seulement. Les deux niveaux au-dessus d'« Élevé » restent écartés : ce sont les plus coûteux.
- L'agent qui pilote n'a ni réglage d'effort ni réglage de moteur : son moteur se change dans la routine sur claude.ai.
- Vos choix de moteurs ne changent pas. La passe design et les captures non plus : elles ne tournent déjà que lorsque la demande change l'écran.
- Les chiffres mesurés avant cette livraison comptent comme « Éteint » sur la page « Consommation » : le mode économe n'existait pas encore, la factory travaillait donc comme mode éteint.
- Pas de skill « télégraphique » pour rendre les agents moins bavards : le gain serait minime, et aucun message qui vous est adressé ne doit devenir plus sec.
- Le gain attendu du retrait des skills est modeste (quelques pour cent), mais il retire une consigne contradictoire.
- Le document de design est mis à jour avec la nouvelle liste « Effort » et l'interrupteur des Réglages généraux.

### Hors périmètre
- Régler le mode économe ou l'effort projet par projet.
- Passer de 3 relectures à 2.
- Changer le moteur de l'agent qui pilote depuis le tableau.

### Comment vérifier (sur la preview)
1. Dans les Réglages généraux, chaque type de tâche a une liste « Effort » réglée comme aujourd'hui ; changez-en une, enregistrez, rechargez : le choix est conservé.
2. L'interrupteur « Mode économe » est allumé ; coupez-le, enregistrez, rechargez : il reste coupé.
3. Sur la page « Consommation », la liste « Mode économe » filtre les lignes ; après un changement d'effort, une nouvelle ligne apparaît pour le type de tâche concerné dès le lancement suivant.
4. Sur une petite demande faite mode économe allumé, la relecture finale apparaît, en dépliant la Revue, dans la ligne à l'effort Moyen.
5. Le compte rendu de la demande dit si les skills ont été écartées par un réglage de la factory, ou donne le réglage exact à changer chez vous.
