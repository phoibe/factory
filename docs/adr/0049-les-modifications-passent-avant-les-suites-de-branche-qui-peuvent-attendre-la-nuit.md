# Les modifications passent avant les suites de branche, qui peuvent attendre jusqu'à la nuit

> **Remplacée par 0064** (#792) : la machine de dev sert un passage de contrôles à la fois dans l'ordre d'arrivée, sans horaires de jour ni de nuit.

Une suite de branche (`main`, `preprod`) lancée par un projet pouvait prendre le serveur de dev devant une modification qui attendait ses contrôles. Décidé avec le propriétaire (#740) : le jour, une suite de branche ne prend la machine que si aucune modification ne l'attend ; la nuit (de 22 h à 7 h, heure de Paris, les mêmes heures pour tous les projets), elle prend simplement son tour dans l'ordre d'arrivée.

Choix faits en connaissance de cause :

- Une suite de branche peut attendre toute une journée chargée et ne passer qu'à la nuit. Lui donner la machine d'office après un certain temps d'attente (deux heures, par exemple) a été écarté : ce serait faire attendre une modification, contre la règle « les modifications d'abord ».
- Ces suites sont lancées par chaque projet, pas par la factory : la règle ne vaut pour un projet qu'une fois ses suites branchées sur la factory, par une petite demande dans ce projet. D'ici là, sa suite peut encore passer devant une modification qui attend, mais plus jamais au milieu d'un passage de contrôles.
