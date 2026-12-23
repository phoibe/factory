# 924 · Réduire fortement la hauteur de l'en-tête des projets

> Demande [#924](https://github.com/phoibe/factory/issues/924) · 2026-12-23

**En une phrase** : l'en-tête d'un projet passe d'environ 320 à environ 120 points de haut (variante 2), pour que les cartes montent nettement.

### Ce que j'ai décidé pour vous
- Les états gardent leur couleur (suite verte ou rouge, écart avec la version en ligne) et leurs actions (« Lancer », « Voir », « Détail »).
- « Traversée moyenne » devient « Traversée » pour tenir sur la ligne.
- Sur téléphone, le lien du site, les demandes sur GitHub et les agents lancés restent dans « Plus », comme aujourd'hui.
- Les contrôles automatiques qui cherchaient les deux boutons retirés sont adaptés.

### Ce qui change
- **Première ligne** : le nom du projet, avec à droite un seul bouton « Plus ». « Plus » contient « Review générale », « Amélioration UI » et « Stack technique » (et, sur téléphone, les liens qu'il contenait déjà).
- **« Nouvelle fonctionnalité » et « Signaler un bug » disparaissent**, sur ordinateur comme sur téléphone. Les demandes se créent depuis l'onglet Agent.
- **Deuxième ligne** : les états (en ligne, suite complète, traversée avec « Détail ») et, sur ordinateur, les liens (site, demandes sur GitHub, agents lancés), regroupés sur une seule ligne compacte.
- « Mise en production » garde sa place à côté de « Plus » quand il y a quelque chose à mettre en ligne.

### Comment vérifier
1. Ouvrez un projet sur ordinateur : le nom et « Plus » sur la première ligne, une seule ligne d'états et de liens, puis les onglets ; les cartes commencent bien plus haut qu'avant.
2. Ouvrez « Plus » : les trois boutons Review générale, Amélioration UI et Stack technique y sont et marchent.
3. Ni « Nouvelle fonctionnalité » ni « Signaler un bug » ne sont visibles, nulle part.
4. Sur téléphone (de 320 à 390 de large) : rien ne déborde ni n'est coupé ; « Plus » contient aussi les liens.
5. « Détail » de la traversée s'ouvre toujours, et « Lancer » / « Voir » de la suite complète marchent toujours.

Décision notée : les boutons « Nouvelle fonctionnalité » et « Signaler un bug » ne reviennent pas dans l'en-tête.
