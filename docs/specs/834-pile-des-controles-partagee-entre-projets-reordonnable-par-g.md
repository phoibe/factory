# 834 · Pile des contrôles partagée entre projets, réordonnable par glisser-déposer

> Demande [#834](https://github.com/phoibe/factory/issues/834) · 2026-12-15

**En une phrase** : un bouton « Contrôles » dans le menu général du haut, à côté de « Réglages généraux », ouvre la pile des contrôles commune à tous les projets (maquette 1), où vous changez l'ordre de passage par glisser-déposer.

### Ce que j'ai décidé pour vous
- La vue suit la maquette 1 que vous avez validée : bandeau vert du contrôle en cours, puis la liste numérotée des suivants.
- Elle s'ouvre depuis le menu général, hors de tout projet, comme « Réglages généraux » ; sur téléphone, le bouton est dans le menu « Plus ».
- Chaque ligne montre le projet, la demande (numéro et titre), le genre (contrôles, suite de branche ou suite avant mise en ligne) et depuis combien de temps elle attend.
- Sur téléphone, chaque ligne a sa poignée et un bouton « Passer en tête ».
- La vue se met à jour toute seule environ toutes les 30 secondes.
- Un déplacement compte pour le prochain contrôle qui démarre et ne coupe jamais celui en cours ; il ne vaut que pour ce passage : ce qui arrive ensuite se range à la fin.
- Serveur de dev en secours GitHub : rien n'attend, la vue le dit en une phrase. Pile vide : une phrase aussi.

### Ce qui change
- Un nouveau bouton « Contrôles » dans le menu général du tableau de suivi.
- Une page « Pile des contrôles » : le contrôle en cours (projet, demande, depuis combien de temps), puis tous ceux qui attendent le serveur de dev, tous projets confondus, suites de branche comprises.
- Glisser une ligne (ou « Passer en tête ») change l'ordre : le serveur de dev lance ensuite les contrôles dans cet ordre au lieu de l'ordre d'arrivée.
- Les cartes de chaque projet continuent d'afficher leur rang, qui suit désormais l'ordre choisi.

### Comment vérifier
1. Ouvrez le tableau de suivi, touchez « Contrôles » dans le menu du haut : la pile s'affiche, quel que soit le projet ouvert avant.
2. Avec au moins deux demandes en attente, glissez la dernière en tête : elle passe en n° 1, et c'est elle qui démarre quand le contrôle en cours se termine.
3. Pendant le déplacement, le contrôle en cours continue sans être interrompu.
4. Sur téléphone (de 320 à 390 px de large), « Passer en tête » fait la même chose, sans défilement de côté.
