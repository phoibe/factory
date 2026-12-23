# Voie rapide : une relecture complète puis un seul contrôle court, pour les petites demandes et les bugs simples

> **Remplacée par 0062** (#788) : plus de voie rapide ; une petite demande suit le même parcours court, avec une seule relecture finale.

Depuis le 24/11, une construction durait 69 min au lieu de 19 (valeur médiane) et une correction de bug 22 min au lieu de 7, et les deux tiers de ce temps passaient après l'écriture : relecture finale, corrections, puis une relecture neuve de tout le changement après chaque correction. Décidé avec le propriétaire (#680), en revenant en partie sur 0027 (« 3 tours, toujours ») : les petites demandes (3 fichiers de code au plus) et les bugs simples (cause claire, 3 fichiers au plus) prennent une voie rapide. Un seul agent y écrit le test, le code et fait l'essai d'une traite, à partir de ce qui a déjà été trouvé ; la relecture finale complète par un agent neuf est gardée ; ses corrections ne sont relues que par un seul contrôle court, limité à ces corrections. Si ce contrôle trouve encore un problème prouvé, la demande quitte la voie rapide et reprend le parcours habituel, sans déranger le propriétaire. Risque accepté : un défaut que la première relecture a manqué n'est plus rattrapé par une deuxième relecture complète.

Choix faits en connaissance de cause :

- Supprimer toute relecture sur la voie rapide a été écarté, bien que plus rapide : une correction de bug part en ligne sans recette du propriétaire, la relecture finale est son seul filet.
- Les demandes moyennes et grandes gardent leur plan et leurs 3 tours (0027 reste vrai pour elles), alors qu'une bonne partie des constructions à 70 min en étaient : les alléger serait une autre demande, une fois la voie rapide mesurée sur quelques cas.
- Les sujets sensibles et ce qui touche aux ordres de bourse ne prennent jamais la voie rapide : revue de sécurité, vérification de portée (0023) et 3 tours restent.
- La passe design et les captures avant/après ne sont pas allégées, puisque c'est ce que le propriétaire voit et valide : l'objectif de 15 à 30 min vaut sans écran modifié, 30 à 45 min avec.
- Une demande qui s'avère plus grosse en cours de route (plus de 3 fichiers, cause différente de celle annoncée) reprend le parcours habituel toute seule.
- Aucun réglage n'est ajouté au tableau de bord et les modèles par rôle ne changent pas (0012) : la voie rapide s'applique toute seule, sur tous les projets.
