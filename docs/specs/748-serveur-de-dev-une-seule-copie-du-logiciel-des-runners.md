# 748 · Serveur de dev : une seule copie du logiciel des runners

> Demande [#748](https://github.com/phoibe/factory/issues/748) · 2026-12-10

**En une phrase** : tous les runners d'un serveur de dev se servent d'une seule copie du logiciel des runners au lieu d'en avoir chacun une, et la commande d'installation y fait passer les runners existants sans les casser.

Deuxième tranche de #745 (la première : surveillance de la place et alerte ; la troisième : le ménage automatique).

### Ce qui a été décidé (validé dans #745)

- La copie partagée du logiciel des runners appartient à l'administrateur du serveur : les tâches des projets peuvent la lire, jamais la modifier. Un projet ne peut donc pas piéger les runners d'un autre.
- Les runners installés par la factory passent à la copie partagée sans rien demander.
- Les runners installés à la main n'y passent qu'après votre « oui » : la commande affiche d'abord ce qu'elle va faire et la place gagnée.
- Un runner à la fois, jamais pendant qu'il exécute une tâche.
- L'ancienne copie d'un runner n'est effacée qu'une fois ce runner revu connecté chez GitHub ; s'il ne se reconnecte pas, il est remis comme avant.
- Le démarrage automatique écrit à la main pour les runners installés à la main et leur pare-feu ne sont pas réécrits.

### Parcours

**1. Installer un nouveau runner**
- Vous lancez la commande d'installation pour un projet. Le nouveau runner se sert de la copie partagée ; s'il n'y en a pas encore sur le serveur, la commande la crée une fois.
- Le runner n'occupe plus que son propre dossier de travail, au lieu d'une copie complète du logiciel.

**2. Faire passer les runners existants de la factory**
- En relançant la commande pour un projet déjà installé, elle annonce les runners à faire passer et la place qui sera gagnée, puis les traite un par un.
- Pour chacun : elle attend qu'il soit au repos, le fait passer à la copie partagée, vérifie qu'il est de nouveau connecté chez GitHub, puis efface son ancienne copie.
- À la fin, elle indique le nombre de runners passés et la place gagnée.

**3. Faire passer les runners installés à la main**
- La commande les reconnaît comme installés à la main. Elle affiche ce qu'elle ferait pour chacun et la place gagnée, puis attend votre « oui ».
- Sans « oui », elle ne les touche pas et le dit ; vous pourrez relancer plus tard.
- Avec « oui », elle procède comme pour les autres, un par un, sans réécrire leur démarrage automatique ni leur pare-feu.

### Règles et cas limites

- **Runner occupé** : la commande attend qu'il ait fini sa tâche ; elle n'interrompt jamais une tâche. Si l'attente est trop longue, elle passe au suivant et dit lequel reste à faire à la prochaine relance.
- **Runner qui ne se reconnecte pas** : il est remis exactement comme avant (son ancienne copie n'a pas été effacée), la commande s'arrête là et dit lequel a posé problème. Les runners déjà passés restent sur la copie partagée.
- **Commande interrompue au milieu** : à la relance, elle reprend où elle en était ; aucun runner ne reste dans un état intermédiaire.
- **Place nécessaire** : le passage demande un peu de place le temps de garder l'ancienne copie. Si elle manque, la commande refuse avant de commencer, avec la place libre, la place nécessaire et ce qu'il manque (même règle que la tranche 1).
- **Nouvelle version du logiciel des runners** : la copie partagée est mise à jour par la commande d'installation, sous l'administrateur ; les runners ne la modifient jamais eux-mêmes.
- **Dossier de travail de chaque runner** : il reste propre à chaque runner et n'est ni déplacé ni vidé par le passage.
- Les deux comptes du serveur (compte du code et compte des clés) lisent la même copie partagée ; aucun des deux ne peut l'écrire.
- Pendant le passage d'un runner, les tâches du projet tournent sur ses autres runners ou attendent ; rien ne part en erreur à cause du passage.

### Hors périmètre

- Le ménage des dossiers de travail, des navigateurs des tests et des bases grype (tranche 3).
- La réécriture du démarrage automatique et du pare-feu des runners installés à la main.
- Le changement du nombre de runners par projet.
- Les machines GitHub : rien n'y change.

### Critères d'acceptation

1. Après installation d'un nouveau runner, la place occupée sur le serveur n'augmente que de son dossier de travail, pas d'une copie complète du logiciel (environ 680 Mo de moins par runner).
2. Après le passage des runners d'un projet de la factory, tous sont connectés chez GitHub, un contrôle de ce projet tourne normalement sur le serveur, et la commande annonce la place gagnée.
3. Pour les runners installés à la main, la commande affiche son plan et attend ; sans « oui », rien n'a changé sur ses runners.
4. Avec « oui », les runners installés à la main passent un par un, restent connectés, et leur démarrage automatique et leur pare-feu sont identiques à avant.
5. Un runner en train d'exécuter une tâche n'est pas touché tant qu'elle n'est pas finie.
6. Si un runner ne se reconnecte pas après le passage, il se retrouve comme avant et fonctionne de nouveau.
7. Une tâche d'un projet ne peut pas modifier la copie partagée (un essai d'écriture depuis une tâche est refusé).
8. Après un redémarrage du serveur, tous les runners repartent seuls.

**À savoir** : comme les runners ne modifieront plus eux-mêmes la copie partagée, ils ne pourront plus se mettre à jour tout seuls ; quand GitHub sortira une nouvelle version, il faudra relancer la commande d’installation (GitHub cesse d’envoyer des tâches à un runner resté environ un mois en retard).
