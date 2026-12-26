# 937 · Accélérer les petites demandes : test figé, npm test ciblé, pas de suite locale complète

> Demande [#937](https://github.com/phoibe/factory/issues/937) · 2026-12-26

**En une phrase** : les petites demandes ne perdent plus de temps sur un test qui se fige ni sur des suites de tests complètes lancées en double avant la PR.

### Ce que j'ai décidé pour vous
- La demande ne change rien à l'écran.
- La cause du test qui se fige est cherchée puis corrigée. Le test reste entier : rien n'est désactivé ni sauté.
- « Lancer les tests de quelques fichiers » vaut pour les tests de la factory. Les tests d'accessibilité et de parcours se ciblent de la même façon.
- Pour une petite demande, les contrôles de la PR rejouent toujours tout. Ce sont eux qui décident, comme aujourd'hui.
- Les grosses demandes gardent leurs vérifications complètes avant la PR.
- Rien à ajouter au glossaire ni aux décisions.

### Ce qui change
1. Le test du contrat des suites de branche ne se fige plus dans les conteneurs de Claude et ne laisse plus de processus derrière lui.
2. Lancer les tests en nommant des fichiers ne lance que ces fichiers. Sans fichier nommé, toute la suite tourne, comme avant.
3. Pour une petite demande, l'agent ne lance plus que son test et ceux des fichiers qu'il a touchés (et les tests d'écran seulement pour les écrans touchés) avant la PR. Les consignes de la factory (la règle « Avant de demander une relecture ou de pousser… » et l'étape « Vérifie » de la construction) sont ajustées.

### Comment vérifier
- Le test du contrat des suites de branche passe en moins de 5 min dans un conteneur de Claude, et aucun processus ne reste en vie après lui.
- Lancer les tests en nommant un seul fichier ne lance que celui-là, et la commande seule lance tout.
- Les consignes d'une petite demande ne demandent plus les trois suites complètes avant la PR, et celles d'une grosse demande n'ont pas changé.
