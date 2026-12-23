# Une étape figée est relancée trois fois, puis la carte attend le propriétaire

> **Remplacée par 0064** (#792) : plus de relance des étapes figées ; une carte qui ne bouge plus depuis une heure passe par le détecteur de carte coincée.

Une étape de machines annoncée dont la tâche n'était jamais partie, avait disparu ou n'avait pas rendu son résultat laissait la carte sur un faux « en cours », parfois des heures (incidents du 02/12 et du 09/12/2026). Décidé avec le propriétaire (#754) : quand plus rien ne tourne ni n'attend son tour et qu'il ne s'est rien passé depuis 10 minutes, la factory relance elle-même l'étape, 3 fois au plus pour une même version de la modification ; ensuite la carte passe « bloquée » avec la cause en une phrase et attend le « réessaie » du propriétaire, qui redonne 3 essais. Cela vaut pour toutes les étapes de machines ; pour la vérification de l'aperçu et du site en ligne, l'attente de 1 h 30 à 2 h tombe donc à 10 minutes.

Choix faits en connaissance de cause :

- Pas de nouvelle tentative toutes les heures après les 3 relances : moins de gestes quand un serveur tombe, mais une carte « bloquée » qui bouge toute seule ne dit plus au propriétaire si on l'attend ou non.
- Un agent qui s'arrête en plein travail garde sa règle (une seule relance après 30 minutes de silence, puis carte mise de côté) : chaque relance d'agent consomme le forfait, une relance d'étape de machines non.
- Une alerte par panne commune, pas par carte : quand la même cause bloque plusieurs cartes, le téléphone sonne une fois et dit combien de cartes sont touchées ; chaque carte porte quand même sa phrase de cause.
- Une tâche qui attend son tour, même des heures, n'est jamais figée (décision 0075 : attendre n'est pas échouer), et les nouveaux essais d'une panne passagère reconnue ne changent pas.
