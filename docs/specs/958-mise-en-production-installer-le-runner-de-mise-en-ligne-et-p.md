# 958 · Mise en production : installer le runner de mise en ligne et prévenir sur la carte

> Demande [#958](https://github.com/phoibe/factory/issues/958) · 2026-12-28
>
> Modifiée par la demande n° [#962](https://github.com/phoibe/factory/issues/962)

**En une phrase** : le script de mise en place installe lui-même les runners du projet sur le serveur de dev, et un runner de mise en ligne absent se voit dans le panneau avant le clic, puis sur la carte dès que la mise en ligne part.

### Ce que j'ai décidé pour vous
- **Adresse du serveur** : le script vous la demande une fois (par exemple `pierre@mon-serveur`), puis la garde sur votre ordinateur pour les projets suivants, comme le canal des alertes. Elle n'est jamais envoyée à GitHub. Une adresse qui ne répond pas est redemandée la fois suivante.
- **Mots de passe** : le script n'en demande ni n'en garde aucun lui-même. Si le serveur demande le vôtre, ou une connexion à GitHub la première fois, vous répondez dans la même fenêtre.
- **Serveur injoignable** : la mise en place du projet se termine quand même. Le script dit que les runners n'ont pas pu être installés et qu'il suffit de le relancer pour ce projet. Le panneau continue d'afficher la commande.
- **Projet sans commande « Déployer »** : pas de runner de mise en ligne le jour de la mise en place, il ne servirait à rien. C'est l'avertissement du panneau qui prend le relais dès que la commande apparaît.
- **Dans le panneau** : l'encadré orange déjà utilisé pour les runners, en haut du projet et non dans « Avancé », replié. C'est une retouche avec un bloc existant, donc sans maquette ; vous verrez les captures.
- **État connu à 15 minutes près** : le panneau et la carte se servent du dernier contrôle des runners. Le message le dit, pour ne pas vous inquiéter si vous venez d'installer le runner.
- **Le gardien ne prévient plus**, comme demandé. Conséquence : si le runner s'éteint juste après le départ de la mise en ligne, la carte ne le dira pas, mais le panneau le montrera au contrôle suivant.
- Rien à ajouter au glossaire ni aux décisions.

### Ce qui change
1. **Script de mise en place** (nouveau projet ou projet adopté, privé) : il se connecte au serveur de dev et y lance l'installation des runners. L'étape « collez cette commande » disparaît. Le rappel de cocher le projet dans la clé « factory runners » reste. Un projet public n'a toujours aucun runner sur le serveur.
2. **Panneau** : pour un projet privé réglé sur le serveur, avec une commande « Déployer » et sans runner de mise en ligne connecté, l'encadré dit « Le runner de mise en ligne de ce projet n'est pas connecté : une mise en production attendrait. » Il donne la commande à lancer sur le serveur, avec « Copier la commande ». Il distingue un runner jamais installé d'un runner éteint, à rallumer. Il disparaît seul une fois le runner connecté.
3. **Carte de mise en production** : le passage qui lance la mise en ligne regarde l'état du runner. S'il est absent, la carte le dit aussitôt, une seule fois, avec la commande, et précise que la mise en ligne repartira toute seule. Si la suite complète doit d'abord tourner, le message arrive quand la mise en ligne part, après elle.
4. **État inconnu** (aucun contrôle récent, clé expirée) : ni le panneau ni la carte n'affirment que le runner est absent. La carte dit que son état n'a pas pu être vérifié et vous invite à regarder s'il est allumé, plutôt que de rester muette.
5. **Gardien** : son message « Mise en ligne en attente » est retiré. Le guide du serveur de dev est mis à jour.

### Comment vérifier
- Mettre en place un projet privé : l'adresse du serveur est demandée la première fois seulement, et les runners du projet apparaissent sur sa page GitHub sans rien coller.
- Même chose avec le serveur éteint : la mise en place va au bout et dit clairement ce qui reste à faire.
- Projet avec « Déployer » et runner de mise en ligne absent : l'encadré apparaît dans le panneau après le contrôle suivant (toutes les 15 minutes environ), puis disparaît quand le runner est connecté.
- Clic « Mise en production » avec le runner absent : un seul message sur la carte, dès que la mise en ligne part. Runner connecté : aucun message.
- Projet public, réglé sur les machines GitHub ou sans commande « Déployer » : aucun avertissement.

### Hors de cette demande
- Le réveil régulier arrêté : c'est la demande n° 959.
- Les clés de mise en ligne du projet : vous les rangez toujours vous-même sur le serveur, dans le dossier que l'installation indique à la fin.

Ajoute : l'installation par ssh, l'encadré du panneau, l'avertissement au lancement de la mise en ligne · Retire : le message du gardien, l'étape « collez cette commande » · Durée d'une traversée : inchangée ; plus d'attente muette sur une mise en production.
