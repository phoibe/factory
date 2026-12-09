# Les tâches à clés tournent sous un second compte du serveur de dev, jamais avec le code des projets

Sur le serveur de dev, les tâches à clés et les tâches de code d'un projet privé partageaient un seul compte : un code de projet piégé (une bibliothèque compromise, par exemple) pouvait y fouiller ou y laisser quelque chose qui attend la tâche suivante (trouvaille de la passe de sécurité #732, demande #734). Décidé avec le propriétaire : les tâches à clés tournent sous un second compte, le compte des clés, fermé au compte du code, sur des runners des clés installés d'office (deux par projet), qui remplacent les « runners légers » en option. Une tâche à clés ne tombe jamais sur un runner qui fait tourner du code : sans runner des clés en ligne, elle part sur les machines GitHub.

## Options écartées

- Envoyer toutes les tâches à clés sur les machines GitHub, pour toujours : rien à refaire sur le serveur, mais ces tâches sont très nombreuses (une à chaque événement d'une demande) et le serveur de dev existe justement pour économiser le quota (décision 0001).
- Laisser les projets comme avant jusqu'à ce que le propriétaire relance la commande d'installation : ils seraient restés sans protection d'ici là. Un projet à sécuriser envoie donc de lui-même ses tâches à clés sur les machines GitHub, au prix d'un peu de quota, et revient sur le serveur dès que ses runners des clés sont en ligne.

## Conséquences

- L'agent de secours (un projet réglé pour faire travailler l'agent dans GitHub plutôt que dans Claude Code) porte la clé Claude et travaille dans le code du projet en même temps : on ne peut pas le couper en deux. Il tourne toujours sur les machines GitHub, jamais sur le serveur, même si cela consomme du quota (jusqu'à 2 heures par tâche).
- Sur un serveur qui a déjà son compte protégé par un pare-feu (comme pour Pulsar Wheel), ce compte reste le compte du code ; seul le compte des clés est ajouté.
- Le propriétaire relance une fois la commande d'installation sur le serveur pour chaque projet privé.
