# 875 · Mise en production : ne pas rejouer les tests déjà verts, aussi quand le journal des changements est rangé

> Demande [#875](https://github.com/phoibe/factory/issues/875) · 2026-12-19

**En une phrase** : quand la suite complète est verte juste avant la mise en production, la commande « Déployer » ne rejoue plus les tests à cause du seul rangement du journal des changements que la factory fait au dernier moment.

### Ce que j'ai décidé pour vous
- L'exception ne vaut que si la version déployée diffère de la version testée **uniquement** par le rangement du journal fait par la factory (le journal lui-même et ses petits fichiers d'entrées rassemblés) ; le moindre autre fichier changé fait rejouer les tests, comme aujourd'hui.
- Les autres garde-fous restent : suite rouge, suite verte sur une autre version, dossier modifié au moment du déploiement → tests rejoués, avec la raison dans le message.
- Le message de la mise en production le dit simplement : « Tests déjà verts sur cette version, non rejoués. » (le rangement du journal ne compte pas comme un changement).

### Ce qui change
- Sur un projet qui tient un journal des changements et a sa propre commande « Déployer », la mise en production d'une version dont la suite est verte part sans rejouer les tests : elle est plus courte.
- Rien d'autre ne change à l'écran ni dans l'usage.

### Comment vérifier
- Des tests automatiques couvrent : suite verte puis seul rangement du journal → tests non rejoués ; suite verte puis rangement du journal **et** un autre fichier changé → tests rejoués ; suite verte sur la version exacte → toujours non rejoués.
