# 794 · Simplification 4/5 : ramener chaque projet au contrat

> Demande [#794](https://github.com/phoibe/factory/issues/794) · 2026-12-11
>
> Modifiée par la demande n° [#962](https://github.com/phoibe/factory/issues/962)

**En une phrase** : la factory ouvre une seule fois, dans chaque projet qu'elle suit, la même demande « Se conformer au contrat de la factory », qui ramène le projet à ses règles communes, et tout nouveau projet naît déjà conforme.

### Décisions

- Tout vient de la page de référence « Comment marche la factory » (« Les projets » et « Le nettoyage », point 4).
- La demande est ouverte au nom de la factory, déjà décidée : elle part directement en construction dans le projet, sans « Idées à trier ».
- Si le projet a déjà cette demande (ouverte ou fermée), la factory n'en ouvre pas une deuxième, même si le bouton est pressé de nouveau.
- Le texte de la demande est le même pour tous les projets et ne cite aucun nom de projet.
- L'étape 5 n'est pas touchée (plafond de taille, test « aucun nom de projet », tri des idées).

### Ce qui change

1. **La demande « Se conformer au contrat de la factory »** s'ouvre dans chaque projet suivi à sa première mise à jour après la mise en stable, ou quand vous appuyez sur un bouton du panneau. Elle demande à l'agent du projet de :
   - déclarer ses commandes : « Contrôles rapides » (moins de 5 minutes visées), « Suite complète », et « Déployer la version X » s'il se déploie lui-même ;
   - retirer tout ce qui refait le travail de la factory : ses propres tests sur chaque fusion, la vérification des fusions et ses alertes, un second verrou de machine, ses propres aperçus, les verdicts de préproduction, les tests planifiés (les essais d'intégration rejoignent la suite complète) ; les alertes de l'application elle-même restent ;
   - garder le déploiement en marche de bout en bout, avec son arrêt d'urgence, déclenché par « Déployer la version X » (ou le signal actuel) ;
   - pour un projet qui lui semble sensible, mettre la recherche de secrets et de failles dans la suite complète, et vous le signaler (c'est vous qui cochez l'interrupteur) ;
   - ramener ses consignes à 300 lignes au plus, les leçons déplacées dans son journal, pas supprimées ;
   - vous donner, une par ligne, les commandes à lancer sur les machines pour retirer ce qu'une PR ne peut pas retirer ;
   - lister dans sa PR ce qui part, ce qui le remplace, le nombre de lignes, et la durée mesurée des contrôles rapides.
2. **Le modèle de nouveau projet** naît conforme : plus de réveil planifié, formulaire « Nouvelle feature » à jour, commandes déclarées vides.
3. **L'avertissement « Les tests « … » de main de ce projet prennent le serveur sans attendre leur tour » disparaît** de « Paramètres », avec son bouton « Demander la correction », et la factory n'ouvre plus de demande d'alignement des suites : aucun projet ne rejoue plus de suite sur `main`, la suite complète passe par la factory, et la demande « Se conformer au contrat » les remplace.

### Comment vérifier

- Tous les tests de la factory passent.
- Un projet ne peut pas recevoir cette demande deux fois, et son texte ne contient aucun nom de projet.
- Effet attendu : sur un projet aux suites lourdes, une modification ne joue plus que ses contrôles rapides, et plus rien dans le projet ne relance la suite après une fusion.
