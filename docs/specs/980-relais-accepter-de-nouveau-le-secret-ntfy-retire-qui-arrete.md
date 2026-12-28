# 980 · Relais : accepter de nouveau le secret ntfy retiré, qui arrête les projets qui le transmettent

> Demande [#980](https://github.com/phoibe/factory/issues/980) · 2026-12-28

**En une phrase** : la factory accepte de nouveau l'ancienne clé ntfy, sans s'en servir, pour que les projets qui la transmettent encore redémarrent.

J'ai vérifié la cause dans le code : le retrait de ntfy (#975) a supprimé cette clé de la liste de celles que la factory accepte. Un projet qui la transmet encore par son nom est alors refusé par GitHub avant même de démarrer.

### Ce que j'ai décidé pour vous
- ntfy ne revient pas : la clé est acceptée puis ignorée, et vos notifications continuent de passer par GitHub.
- La clé reste facultative : un projet qui ne l'a pas, ou qui l'a supprimée, fonctionne pareil.
- C'est la seule clé à remettre : aucune autre clé acceptée par le passé n'a été retirée.
- Rien n'est à changer dans les projets.

### Ce qui change
1. Un projet qui transmet encore l'ancienne clé ntfy démarre de nouveau normalement : cartes, contrôles et fusions reprennent.
2. Un test garde la liste des clés acceptées : si une modification en retire une, ou en rend une obligatoire, ce test devient rouge avant la fusion.

### Comment vérifier
- Les tests de la factory sont verts, et le nouveau test échoue bien si l'on retire la clé.
- Une fois la correction en version stable, le prochain passage du projet arrêté démarre au lieu d'échouer.

### Passage en stable
Après la fusion, le bouton « Déclarer stable » du tableau de bord est le chemin le plus rapide : il lance les tests, puis donne la correction aux projets. Sans ce geste, le passage se fait seul, au plus tôt une heure après la dernière modification de la factory, et seulement si aucune carte de la factory ne s'est bloquée entre-temps.

Ajoute : une ligne de déclaration et un test · Retire : rien · Durée d'une traversée : inchangée.
