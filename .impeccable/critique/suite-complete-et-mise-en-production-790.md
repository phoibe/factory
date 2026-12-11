# Critique design — Suite complète, mise en production et réglages du projet (#790)

Deux évaluations indépendantes (A : revue design ; B : détecteur + navigateur, 320 à 1280 px, clair et sombre).

**Score : 28/40** (visibilité 3, langage 2, contrôle 3, cohérence 2, prévention 2, reconnaissance 2, flexibilité n/a, minimalisme 3, erreurs 3, aide n/a ; n/a comptés 4).

## Points forts
- « Projet sensible » : une case qui verrouille « Sur mon accord », sans troisième mode ni texte d'aide.
- La ligne « Suite complète » reprend la forme de la ligne « En ligne » : une ligne, l'état, l'heure, une seule action.
- Aucun défilement de côté de 320 à 390 px, aucun texte coupé, axe-core : 0 violation, contrastes AA en clair et en sombre.

## À corriger (tout a été corrigé)
1. [P1] Champs « Commandes du projet » sans style (26 px de haut, pas pleine largeur) : style des champs du panneau, 44 px, pleine largeur.
2. [P1] Numéro de version obligatoire sans exemple : exemple « ex. 1.1.0 » d'après la dernière version.
3. [P1] Suite rouge sans moyen de savoir pourquoi : lien « Voir » vers le passage en échec.
4. [P1] « Enregistrer » coupé en deux à 320–375 px : plus de retour à la ligne dans le bouton.
5. [P2] Code de commit dans la ligne : remplacé par « version actuelle » ou « version d'avant ».
6. [P2] Mots de code dans les contrôles : « Consignes de l'agent courtes (300 lignes au plus) », « Vérification de l'aperçu », « Vérification du site en ligne, avec retour arrière ».
7. [P2] « Voir » trop étroit (28 px) : 44 px au moins. Bord des nouveaux champs trop pâle : renforcé. Choix grisés par « Projet sensible » : libellés grisés aussi, et la case passe en tête.
8. [P3] « Lancer » en bleu au milieu de liens gris : même style que les autres actions de la ligne ; bord rouge sur un numéro refusé ; « Voir » dit qu'il ouvre un nouvel onglet.

Questions skipped: run autonome de la factory

## Recritique (une évaluation, après corrections)
**Score : 33/40.** Aucun P0 ; les P1 de la première critique sont réglés, aucun texte explicatif ajouté. Corrigé ensuite : « Déployer une version » sans parenthèse, exemples des commandes raccourcis, ligne d'aide vide masquée.

## Points restants
- [P1] La fenêtre « Mise en production » ne rappelle pas une suite complète rouge (la factory la relance de toute façon avant de mettre en ligne et refuse si elle reste rouge).
- [P2] Une suite rouge sans passage connu n'a pas de lien « Voir ».
- [P3] Le libellé « Projet sensible : argent, commandes, données personnelles ou secrets » prend 3 lignes à 360 px.
