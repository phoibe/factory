# Toutes les suites de branche des projets passent par la file de la machine

> **Remplacée en partie par 0065** (#794), 0064 (#792) et 0063 (#790) : l'avertissement de « Paramètres », son bouton et la demande d'alignement sont retirés (0065), la règle de nuit a disparu (0064), et la branche `preprod` n'existe plus (0063). Reste vrai : les suites de tests d'un projet attendent leur tour sur la machine.

Depuis la décision 0049, une suite de branche ne passait après les modifications que si son projet l'avait lui-même branchée sur la file de la machine, et aucun ne l'avait fait : le 10/12/2026, deux suites de `main` d'un projet privé ont tenu le serveur de dev de 13 h 35 à 15 h 39 devant trois PR. Décidé avec le propriétaire (#783) : toutes les suites de tests qu'un projet lance lui-même sur le serveur de dev (sur `main`, sur `preprod` ou à heure fixe) attendent leur tour ; la factory signale dans « Paramètres » celles qui ne le font pas, et ouvre elle-même dans chaque projet concerné une demande d'alignement qui démarre seule.

Choix faits en connaissance de cause :

- Seuls les tests font la queue : une mise en ligne, un aperçu ou la remise à jour d'un environnement de dev partent aussitôt, car les faire attendre retarderait ce que le propriétaire a demandé sans rien protéger.
- Une suite avant mise en ligne passe le jour au même rang qu'une modification (exception à 0049) : une PR ne doit pas retarder d'une journée une mise en ligne demandée.
- De deux lancements de la même suite, du même projet, sur la même branche, qui attendent, seul le plus récent teste ; l'ancien s'arrête, apparaît annulé et n'est jamais vu comme réussi. Un commit de `main` peut donc ne jamais être testé seul, puisque le suivant le contient.
- Une suite non branchée est signalée par un avertissement, jamais bloquée : bloquer les PR d'un projet pour un défaut de ses suites de branche a été écarté.
- Les demandes d'alignement démarrent sans questions ni validation de la spec, même là où la validation de chaque spec est active : c'est la même petite modification partout, décidée ici.
