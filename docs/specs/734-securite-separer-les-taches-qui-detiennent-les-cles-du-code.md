# 734 · Sécurité : séparer les tâches qui détiennent les clés du code des projets sur le serveur de développement

> Demande [#734](https://github.com/phoibe/factory/issues/734) · 2026-12-09

**En une phrase** : sur le serveur de dev, les tâches qui portent les clés de la factory tournent sous un second compte, fermé au compte qui fait tourner le code des projets, pour qu'un code de projet ne puisse jamais atteindre ces clés.

### Ce que j'ai décidé pour vous

- Les projets publics ne changent pas : ils restent sur les machines GitHub.
- Les « runners légers » deviennent les **runners des clés** : deux par projet privé, installés d'office sous le second compte. L'option à part pour les demander disparaît. Ils ne font jamais tourner le code d'un projet.
- Le compte du code ne peut ni lire ni modifier ce qui appartient au compte des clés, et n'a toujours aucun accès à votre connexion GitHub, à l'administrateur ni à Docker.
- Sur un serveur qui a déjà son compte protégé par un pare-feu (comme pour Pulsar Wheel), le code des projets reste sous ce compte ; seul le compte des clés est ajouté.
- Relancer la commande reste sans risque : elle n'ajoute que ce qui manque et déplace les runners légers déjà en place.
- Le guide du serveur de dev est mis à jour.
- La règle est ajoutée aux « Pièges connus », avec un contrôle automatique qui refuse toute tâche à clés pouvant tomber sur un runner qui fait tourner le code d'un projet.
- Une précision que j'ajoute : je range aussi parmi les tâches à clés celles qui ont le droit de modifier le projet sans porter de clé de la factory (par exemple la mise à jour des consignes des agents dans le projet). C'est le choix le plus prudent.

### Ce qui change

**Deux familles de tâches, deux comptes.** Pour un projet privé installé sur le serveur de dev :

- les **tâches de code** font tourner le code du projet : les contrôles, la vérification de l'aperçu et celle de la mise en ligne. Elles ne portent aucune clé de la factory et ne peuvent que lire le projet. Elles tournent sous le compte du code, comme aujourd'hui ;
- les **tâches à clés** portent la clé qui lance les agents, votre sujet de notifications, ou le droit de modifier le projet : prendre en compte un événement d'une demande, publier le rapport des contrôles, intégrer une modification, publier le résultat de l'aperçu et de la mise en ligne. Elles tournent sous le compte des clés, sur les runners des clés, et ne font jamais tourner le code du projet.

Chaque projet privé a donc 4 runners sur le serveur : 2 pour le code, 2 pour les clés.

**L'agent de secours.** Quand un projet est réglé pour faire travailler l'agent dans GitHub plutôt que dans Claude Code, cette tâche tourne toujours sur les machines GitHub (une machine neuve à chaque fois), jamais sur le serveur.

### Parcours

**1. À la livraison, sans rien faire.** Pour chaque projet privé déjà installé sur le serveur, les tâches à clés passent d'elles-mêmes sur les machines GitHub. Les tâches de code restent sur le serveur. Vos demandes continuent d'avancer normalement ; cela consomme un peu de quota en attendant. Les runners légers déjà en place ne reçoivent plus aucune tâche. Vous recevez une notification, une seule fois, qui dit que vos projets privés sont à sécuriser et où trouver la commande.

**2. Dans le panneau.** Onglet « Paramètres », partie « Avancé », section « Machine des tâches » : chaque projet privé pas encore séparé affiche un avertissement orange (le même encadré que les alertes déjà existantes de cette section) : « À sécuriser : relancez la commande d'installation sur le serveur », avec la commande déjà remplie pour ce projet et un bouton pour la copier.

**3. Sur le serveur.** Vous collez la commande dans le terminal du serveur, une fois par projet privé. Elle :
- crée le compte des clés s'il n'existe pas encore, fermé au compte du code ;
- déplace les runners légers déjà en place vers ce compte, ou installe les deux runners des clés s'il n'y en avait pas ;
- laisse les runners du code tels quels ;
- vérifie elle-même que le compte du code ne peut ni lire ni modifier ce qui appartient au compte des clés, et l'écrit (« Séparation vérifiée ») ; si cette vérification échoue, elle s'arrête avec un message en français et n'affiche pas « C'est prêt » ;
- affiche « C'est prêt » avec le lien pour vérifier.

**4. Ensuite.** Au plus tard 15 minutes après, la factory voit les runners des clés en ligne : les tâches à clés du projet reviennent sur le serveur, l'avertissement disparaît du panneau et la ligne redevient « Serveur de dev : en ligne. ».

**5. Pour un nouveau projet privé.** La commande donnée par les outils Mac installe d'un coup les deux comptes et les 4 runners : rien de plus à faire.

### Règles et cas limites

- Une tâche à clés ne tourne jamais sur un runner du code, dans aucun cas. Sans runner des clés en ligne, elle part sur les machines GitHub.
- Chaque famille suit ses propres runners : si seuls les runners des clés sont arrêtés, seules les tâches à clés passent sur les machines GitHub, et inversement. Serveur éteint : tout passe sur les machines GitHub, comme aujourd'hui, avec la même notification.
- Une tâche à clés en attente sur un runner des clés qui s'arrête est annulée puis relancée sur les machines GitHub, comme c'est déjà le cas pour les runners légers.
- Un projet privé réglé sur « machines GitHub », ou qui n'a jamais été installé sur le serveur, n'affiche pas l'avertissement : il n'a rien à sécuriser.
- Relancer la commande quand tout est en place ne change rien et le dit (« Rien à ajouter »).
- Un runner occupé par une tâche n'est pas touché : la commande demande de la relancer un peu plus tard.
- L'ancienne option des runners légers n'existe plus. Si vous collez une ancienne commande qui la contient, la commande fonctionne quand même et dit que l'option n'est plus utile.
- La notification de livraison n'est envoyée qu'une seule fois, tous projets confondus. Elle n'est pas envoyée s'il n'y a aucun projet à sécuriser.
- Un compte qui aurait accès à l'administrateur ou à Docker n'est jamais repris, ni comme compte du code ni comme compte des clés.

### Hors périmètre

- Les projets publics et tout ce qui tourne déjà sur les machines GitHub.
- La séparation entre deux projets privés sur le serveur (ils partagent toujours le compte du code).
- Un pare-feu ou d'autres protections du serveur au-delà des deux comptes.
- La clé d'accès des runners et le contrôle du quart d'heure, qui tournent déjà sur les machines GitHub.

### Critères d'acceptation

1. Juste après la livraison, sans rien faire : vous recevez une seule notification « à sécuriser », et vos demandes sur un projet privé continuent d'avancer (une réponse de votre part est prise en compte, un rapport de contrôles est publié).
2. Dans le panneau, sur un projet privé installé sur le serveur : « Paramètres », « Avancé », « Machine des tâches » affiche « À sécuriser : relancez la commande d'installation sur le serveur », avec la commande du projet et un bouton pour la copier.
3. Sur un projet public, la section affiche toujours « Projet public : ses tâches tournent toujours sur les machines GitHub, gratuites pour lui. », sans avertissement.
4. Vous collez la commande sur le serveur pour un projet privé : elle affiche « Séparation vérifiée » puis « C'est prêt ». La page des runners du projet chez GitHub montre 4 runners avec un point vert et le mot « Idle ».
5. Au plus tard 15 minutes après, l'avertissement a disparu du panneau pour ce projet et la ligne affiche « Serveur de dev : en ligne. ». Les autres projets privés pas encore faits gardent leur avertissement.
6. Vous relancez la même commande : elle affiche « Rien à ajouter ».
7. Le guide du serveur de dev décrit les deux comptes et les 4 runners, et ne parle plus de l'option des runners légers.
8. La liste « Pièges connus » contient la nouvelle règle, avec son contrôle automatique. Le résumé de la modification montre la preuve : ce contrôle refuse l'ancienne organisation des tâches et accepte la nouvelle.

Je vous demande votre accord avant de construire, même si la validation de chaque spec est désactivée, parce que c'est un sujet de sécurité.
