# 868 · Sécurité : les clés de « Déployer » ne sont pas sur le même compte que le code des modifications

> Demande [#868](https://github.com/phoibe/factory/issues/868) · 2026-12-19
>
> Modifiée par la demande n° [#958](https://github.com/phoibe/factory/issues/958)
>
> Modifiée par la demande n° [#962](https://github.com/phoibe/factory/issues/962)

**En une phrase** : sur votre serveur, la commande « Déployer » d'un projet privé tourne désormais sous un compte réservé à la mise en ligne de ce seul projet, où ses clés sont hors de portée du code de tous les projets.

### Ce que j'ai décidé pour vous
- La règle va dans les « Pièges connus », tenue par un test qui échoue avant la correction : « Déployer » ne tourne jamais sur un runner du code, ni sur un runner des clés, ni sur les machines GitHub.
- L'aide du serveur de dev explique ce nouveau compte, et ne range plus « mettre en ligne » parmi les tâches du compte des clés.
- Un projet sans commande « Déployer » ne reçoit ni ce compte ni ce runner : rien ne change pour lui.
- Un projet public (machines GitHub) n'est pas concerné.

### Ce qui change
- **Un compte de mise en ligne par projet** : la commande d'installation des runners crée, pour chaque projet privé qui a une commande « Déployer », un compte du serveur et un runner réservés à sa mise en ligne. Ni le compte du code, ni le compte des clés, ni la mise en ligne d'un autre projet ne peuvent y entrer ; la commande le vérifie elle-même et l'écrit.
- **« Déployer » ne tourne que là** : jamais sous le compte du code (où tournent les contrôles de toutes les modifications), jamais ailleurs.
- **Runner éteint ou pas encore installé** : la mise en ligne attend ; la carte dit « Mise en ligne en attente : installez (ou rallumez) le runner de mise en ligne de ce projet sur le serveur », et elle repart seule dès qu'il est connecté.
- **Vos clés** : en fin de course, la commande d'installation vous donne le dossier exact où ranger les clés de ce projet dans son nouveau compte, et vous rappelle d'effacer celles laissées sous le compte du code (la factory ne peut ni les trouver ni les déplacer pour vous).

### Comment vérifier
- Relancez la commande d'installation pour un projet privé qui a une commande « Déployer » : elle annonce un runner de plus, le compte créé, la vérification qu'aucun autre compte n'y entre, puis le dossier où ranger les clés.
- Sur la page des runners du projet dans GitHub, un runner de mise en ligne apparaît, à côté de celui du code et de celui des clés.
- Une mise en ligne suivante tourne sur ce runner ; runner arrêté, la carte affiche le message d'attente, puis la mise en ligne repart quand vous le rallumez.

Ajoute : un compte et un runner de mise en ligne par projet qui se déploie · Retire : les clés de mise en ligne du compte du code · Durée d'une traversée : aucun effet.
