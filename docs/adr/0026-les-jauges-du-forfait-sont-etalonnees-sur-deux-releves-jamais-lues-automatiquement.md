# Les jauges du forfait sont étalonnées sur deux relevés saisis à la main, jamais lues automatiquement

> **Remplacée en partie par 0037** (#651) : la factory relève désormais elle-même les deux jauges avec la clé d'abonnement Claude qu'elle a déjà ; l'étalonnage sur deux relevés saisis à la main reste tel quel.

Le propriétaire veut voir ce que pèse la factory sur les deux jauges hebdomadaires de son forfait Claude (#628). Claude n'offre aucun accès officiel pour qu'un programme lise ces jauges. Décidé avec lui : il recopie lui-même les deux pourcentages sur la page « Consommation », et la factory en déduit ce que vaut 1 % de chaque jauge à partir de deux relevés entre lesquels il déclare n'avoir pas utilisé Claude ailleurs.

Deux autres voies ont été écartées :

- Lire les jauges par l'accès non officiel dont se sert l'écran de Claude : il faudrait confier à la factory une clé du compte Claude, l'accès peut changer ou fermer sans prévenir, et il ne saurait pas mieux séparer la factory du reste.
- Un seul relevé par semaine, comparé à ce que la factory a consommé depuis la remise à zéro : le propriétaire utilise aussi Claude en dehors de la factory, la factory aurait donc toujours cru peser plus qu'en réalité.

Limites acceptées : le résultat reste une estimation (toujours précédée de « ≈ »), il faut au moins 5 points d'écart entre les deux relevés, et un usage hors factory oublié fausse l'étalonnage, qu'il suffit alors de refaire.
