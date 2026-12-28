# Le réveil régulier vient du serveur de discussion, avec une clé qui ne sait que réveiller

> **Remplacée par 0079** (#959) : le réveil part de GitHub, sans clé de réveil.
>
> **Remplacée en partie par 0064** (#792) : le réveil planifié de GitHub et le réveil relancé à chaque évènement ont disparu ; en dehors des événements de chaque projet, le battement toutes les 5 minutes est le seul réveil.

Le gardien ne tournait qu'au réveil planifié par GitHub, qui saute beaucoup : le 09/12/2026, une carte de Pulsar Wheel est restée 2 h 45 sur « Contrôles automatiques en cours » sans qu'aucune tâche tourne. Décidé avec le propriétaire (#754) : le réveil de GitHub reste, et le serveur de discussion réveille en plus la factory toutes les 5 minutes, qui passe alors le gardien sur tous les projets. Il reçoit pour cela une clé de réveil, la plus étroite possible : elle ne permet ni de lire ni de modifier un projet. Contrepartie acceptée : une clé de plus à créer une fois par le propriétaire, et quelques secondes de machine payées à chaque réveil.

Choix faits en connaissance de cause :

- Le serveur de dev n'est pas une source de réveil : c'est justement lui qui est tombé le 09/12 (disque plein), et il peut être éteint.
- Un évènement d'un projet (message, étiquette, modification) réveille le gardien de ce projet seulement, au plus une fois toutes les 5 minutes. Réveiller aussi le gardien des autres projets a été écarté : il faudrait déposer dans chaque projet une clé qui agit sur les autres, pour gagner quelques minutes au plus ; les autres projets sont couverts par le réveil régulier.
