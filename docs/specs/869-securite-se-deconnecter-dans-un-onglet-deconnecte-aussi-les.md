# 869 · Sécurité : se déconnecter dans un onglet déconnecte aussi les autres

> Demande [#869](https://github.com/phoibe/factory/issues/869) · 2026-12-19

**En une phrase** : quand vous cliquez « Se déconnecter » dans un onglet du tableau de bord, tous les autres onglets ouverts sur cet appareil se vident aussi et reviennent à l'écran de connexion, sans plus rien lire de GitHub ni rien réécrire dans le navigateur.

### Ce que j'ai décidé pour vous
- Ça vaut aussi quand le jeton disparaît du navigateur autrement (données du site effacées) : l'onglet se comporte comme après « Se déconnecter ».
- Un onglet qui reçoit la déconnexion n'affiche pas de message d'erreur : il montre simplement l'écran de connexion, vide.
- Les lectures déjà en cours dans cet onglet au moment de la déconnexion n'écrivent plus rien en arrivant (ni à l'écran, ni dans le navigateur).
- L'onglet où vous cliquez « Se déconnecter » ne garde plus aucun contenu caché de la session (listes, conversations, réglages lus).

### Ce qui change
- Avant : les autres onglets restaient connectés en mémoire et continuaient à travailler après votre déconnexion.
- Après : chaque onglet suit la déconnexion en quelques instants, tout seul.

### Comment vérifier
1. Ouvrez le tableau de bord dans deux onglets, sur un projet privé.
2. Dans le premier, cliquez « Se déconnecter ».
3. Revenez au second : il affiche l'écran de connexion, sans aucun nom de projet visible.
