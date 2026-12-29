# 903 · Mesurer le temps passé par étape et par carte

> Demande [#903](https://github.com/phoibe/factory/issues/903) · 2026-12-23
>
> Modifiée par la demande n° [#1009](https://github.com/phoibe/factory/issues/1009)

**En une phrase** : la traversée moyenne d'un projet se détaille en quatre étapes (File d'attente, Construction, Contrôles, Fusion), chacune avec sa moyenne sur les 20 dernières demandes livrées, pour voir où la factory perd du temps.

### Ce que j'ai décidé pour vous
- Le détail se calcule par projet, comme la traversée moyenne.
- Les demandes livrées avant ce changement sont reprises d'après leur historique quand c'est possible ; sinon elles comptent seulement dans la traversée, pas dans le détail.
- Aucun nouveau réglage, aucun nouveau compteur : c'est la traversée existante qui est découpée.
- La somme des quatre étapes d'une demande vaut sa traversée (arrondis mis à part).

### Ce qui change
- Pour chaque demande livrée, la factory garde le temps passé dans :
  - **File d'attente** : prête à construire, en attente d'une place ;
  - **Construction** : le travail de l'agent (plan, écriture, relecture finale, captures) ;
  - **Contrôles** : la machine, attente du serveur de dev comprise ;
  - **Fusion** : de « tout est vert » à la fusion.
- Le temps où la carte vous attend (questions, spec, captures à valider, recette) n'est compté nulle part, comme dans la traversée.
- La relecture reste comptée dans la Construction pour l'instant.
- Sous « Traversée moyenne : … » du projet, un lien discret « Détail » ouvre quatre lignes (par exemple « Construction · 24 min »), triées de la plus longue à la plus courte. Replié par défaut ; aucune couleur d'alerte ; rien d'autre ne bouge sur l'écran.

### Comment vérifier
- Sur le tableau de suivi, sous la traversée moyenne d'un projet qui a des demandes livrées, cliquez sur « Détail » : quatre lignes apparaissent, la plus longue en premier.
- Les quatre durées additionnées font à peu près la traversée moyenne affichée au-dessus.
- Sur téléphone (de 320 à 390 px de large), les lignes tiennent sans défilement de côté.
