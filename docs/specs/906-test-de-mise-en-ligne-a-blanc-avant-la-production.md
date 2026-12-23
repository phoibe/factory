# 906 · Test de mise en ligne à blanc avant la production

> Demande [#906](https://github.com/phoibe/factory/issues/906) · 2026-12-23

**En une phrase** : avant chaque mise en production d'un projet qui se déploie lui-même, la factory fait un essai du déploiement qui ne publie rien ; s'il échoue, la mise en production s'arrête avant toute mise en ligne et vous dit pourquoi.

### Ce que j'ai décidé pour vous
- Le retour arrière automatique actuel reste en place, comme filet de sécurité.
- Les projets que leur hébergeur publie (GitHub Pages, Vercel…) ne changent pas : ils n'ont pas de commande « Déployer » à essayer.
- Un projet sans réglage « Tester le déploiement » se met en production exactement comme aujourd'hui.
- L'essai tourne au même endroit que la vraie commande « Déployer » (même machine, mêmes clés), pour tester les vraies conditions.
- Le réglage « Tester le déploiement » de chaque projet qui a une commande « Déployer » s'écrit dans une demande de ce projet, pas dans celle-ci : ici, la factory apprend à le lancer, et la demande « Se conformer au contrat de la factory » le demande désormais à ces projets.

### Ce qui change
- Les règles d'un projet acceptent un nouveau réglage facultatif, « Tester le déploiement » : une commande qui prépare la version et vérifie les clés, sans rien mettre en ligne.
- À chaque mise en production (automatique ou au bouton « Mise en production »), si ce réglage existe, l'essai tourne d'abord ; la vraie commande « Déployer » ne part que s'il réussit.
- Essai raté : rien n'est publié, les modifications restent en attente (le bouton « Mise en production » les compte toujours), la carte de mise en production dit en clair que l'essai a échoué avec un lien vers le détail, et la factory ouvre seule une demande urgente pour réparer la commande, comme après un retour arrière.
- Une mise en production prend quelques minutes de plus pour ces projets.

### Comment vérifier
- Un projet dont l'essai réussit : la mise en production se passe comme avant, avec l'essai visible juste avant le déploiement.
- Un projet dont l'essai échoue : rien n'est mis en ligne, la carte explique l'échec avec un lien, le nombre sur « Mise en production » ne baisse pas, et une demande de réparation urgente est ouverte.
- Un projet sans le réglage, ou publié par son hébergeur : aucun changement.
