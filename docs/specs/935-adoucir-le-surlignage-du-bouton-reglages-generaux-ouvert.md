# 935 · Adoucir le surlignage du bouton « Réglages généraux » ouvert

> Demande [#935](https://github.com/phoibe/factory/issues/935) · 2026-12-26

**En une phrase** : le bouton « Réglages généraux » ouvert (et celui de la pile de demandes ouverte) prend le même repère discret que le projet choisi dans la liste de droite, sans cadre blanc ni trait épais en bas.

### Ce que j'ai décidé pour vous
- Les deux boutons (« Réglages généraux » et la pile de demandes) changent ensemble, avec exactement le même style.
- Le repère reprend les couleurs du projet choisi : fond légèrement plus clair, bord à peine marqué, texte en gras ; aucune nouvelle couleur.
- Le bouton garde son annonce « ouvert » pour les lecteurs d'écran ; seule l'apparence change.

### Ce qui change
- Écran ouvert : son bouton en haut du tableau a un fond un peu plus clair que les autres boutons, un bord à peine plus marqué et son texte en gras.
- Plus de cadre blanc plein ni de trait blanc en bas.
- Les autres boutons (Outils Mac, Sur mon téléphone, Contrôles, Se déconnecter) ne changent pas.

### Comment vérifier
1. Ouvrez « Réglages généraux » : son bouton se distingue des autres par un fond plus clair et un texte en gras, sans cadre blanc ni trait en bas.
2. Fermez-le : le bouton redevient comme les autres.
3. Faites de même avec la pile de demandes.
4. Vérifiez en thème clair et en thème sombre : on voit toujours quel bouton est ouvert.
