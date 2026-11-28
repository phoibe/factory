# 633 · Arrêter la tâche et me prévenir quand le quota d'un modèle est épuisé

> Demande [#633](https://github.com/phoibe/factory/issues/633) · 2026-11-28

**En une phrase** : quand Claude refuse de faire travailler un moteur parce que votre forfait est plein, la factory arrête aussitôt la tâche, met sa carte de côté, vous prévient une seule fois avec un message clair (quel moteur, pour quels rôles, jusqu'à quelle heure, quoi faire), se met en pause sur tous vos projets, puis repart toute seule à l'heure annoncée ou dès que vous répondez.

### Ce que j'ai décidé pour vous
- La tâche s'arrête tout de suite : pas de passage automatique sur un autre moteur, ni sur le rôle au-dessus quand il utilise le même moteur.
- Le message dit quel moteur est refusé et pour quels rôles (par exemple « Fable, utilisé pour Plans et organisation et pour la Revue »), l'heure de fin si elle est connue, et quoi faire : attendre, ou choisir un autre moteur pour ces rôles dans les Réglages généraux.
- Si c'est la limite de tous les moteurs, ou le moteur de l'agent qui pilote (réglé sur claude.ai, pas dans les Réglages généraux), le message dit que changer de moteur n'aidera pas et qu'il faut attendre.
- Le travail déjà fait est gardé : la tâche reprend là où elle s'était arrêtée.
- Votre téléphone sonne comme pour toute carte bloquée, une seule fois.
- Les autres échecs de lancement (service saturé, coupure) gardent leurs réessais pendant 3 heures : seule la limite du forfait change.
- La discussion de l'onglet « Agent » n'est pas concernée.
- Partout, je dis « limite du forfait atteinte » plutôt que « quota épuisé », pour ne pas confondre avec les jauges que vous recopiez sur la page « Consommation ».

### Parcours

**1. Claude refuse un moteur pendant une tâche.** Que ce soit l'agent qui pilote ou un des agents qu'il fait travailler, la tâche s'arrête sans rien essayer d'autre. La carte quitte « en cours » tout de suite (elle ne reste plus figée jusqu'à 2 h 30) et passe en « bloquée ». Même chose quand c'est le lancement lui-même que Claude refuse en disant que le forfait est plein : pas de réessais pendant 3 heures.

**2. Le message sur la carte.** Un seul message, par exemple :

> ⏸️ **Limite du forfait atteinte** : Claude refuse pour l'instant de faire travailler **Fable**, utilisé pour Plans et organisation et pour la Revue. J'ai arrêté cette tâche ; le travail déjà fait est gardé.
>
> La limite se termine vers **18:00**, d'après Claude. D'ici là, la factory ne prend plus de nouvelle demande et ne relance rien, sur tous vos projets.
>
> Vous pouvez :
> - attendre : la carte repart toute seule à 18:00, là où elle s'était arrêtée ;
> - choisir un autre moteur pour Plans et organisation et pour la Revue dans les Réglages généraux, puis répondre ici (par exemple « réessaie ») : la carte repart tout de suite.

Les variantes :
- **Heure de fin inconnue** : « Claude n'a pas dit quand la limite se termine : la carte attend votre réponse. »
- **Limite de tous les moteurs** : « Tous les moteurs sont concernés : changer de moteur n'aidera pas, il faut attendre. »
- **Moteur de l'agent qui pilote** : « C'est le moteur de l'agent qui pilote, qui se règle sur claude.ai et pas dans les Réglages généraux : changer de moteur ici n'aidera pas, il faut attendre. »
- **Une heure de fin éloignée** (début de semaine prochaine) : le jour est écrit en plus de l'heure (« lundi à 9:00 »).

**3. Sur le tableau.** La carte est dans les bloquées, avec la mention « Limite du forfait atteinte · reprise prévue à 18:00 » (ou « · attend votre réponse » si l'heure n'est pas connue). Votre téléphone sonne une fois pour cette carte.

**4. Pendant la pause, sur tous les projets.** La factory ne démarre plus d'elle-même aucune demande de la file, ne relance aucune tâche arrêtée et ne relance aucune correction. Les contrôles automatiques et les fusions, qui n'utilisent pas Claude, continuent normalement.

**5. Une autre tâche bute à son tour sur la limite.** Elle est arrêtée et mise de côté de la même façon, avec la même mention sur sa carte et un message court : « Limite du forfait atteinte (voir la carte #12 de Pulsar Wheel) : j'ai arrêté cette tâche, elle reprendra avec les autres. Rien à faire de votre côté. » Pas de nouvelle sonnerie, et ces cartes ne font pas passer le point de leur projet au rouge : elles n'attendent rien de vous.

**6. La reprise.**
- **À l'heure annoncée**, la pause se termine : chaque carte mise de côté pour la limite repart là où elle s'était arrêtée, la plus ancienne d'abord, dans la limite des places libres ; les autres attendent leur tour comme d'habitude. Puis la file reprend.
- **Si vous répondez avant** dans une carte mise de côté pour la limite (par exemple après avoir changé de moteur), elle repart tout de suite, avec votre message en plus, et la pause se termine pour toute la factory : les autres cartes mises de côté repartent derrière elle.
- **Si Claude refuse encore** après la reprise, tout recommence comme au point 1, avec un nouveau message et la nouvelle heure de fin.

### Règles et cas limites
- Seul un refus que Claude présente clairement comme la limite du forfait déclenche tout cela. Un service saturé, une coupure ou une autre erreur gardent leur parcours d'aujourd'hui (réessais pendant 3 heures, ou relance d'une tâche arrêtée).
- Une seule alerte pour toute la factory tant que dure la même limite, quel que soit le nombre de cartes et de projets touchés.
- Le message nomme les rôles qui utilisent ce moteur dans vos Réglages généraux au moment du refus.
- Un message que vous écrivez pendant la pause dans une autre carte (une réponse à des questions, un « go ») la lance normalement : si Claude refuse encore, elle est mise de côté comme au point 5, sans nouvelle sonnerie.
- Une carte mise de côté pour la limite que vous abandonnez (« fermer ») se ferme comme d'habitude et ne repart pas.
- La carte arrêtée ne compte pas comme un « arrêt avant d'avoir fini » : elle n'est pas mise de côté pour de bon au deuxième arrêt.

### Hors périmètre
- La discussion de l'onglet « Agent ».
- Un passage automatique sur un autre moteur.
- Lire vos jauges du forfait ou prévoir la limite avant qu'elle arrive : la factory ne réagit qu'au refus de Claude.
- Un bandeau sur tout le tableau : la pause se voit sur les cartes mises de côté.

### Comment vérifier
La limite ne peut pas être provoquée exprès : la construction la reproduit dans des essais automatiques, et les captures montrent les cartes.
1. Sur les captures du tableau, une carte mise de côté pour la limite affiche « Limite du forfait atteinte · reprise prévue à … », et une autre « · attend votre réponse ».
2. Dans la modification, un exemple de chaque message (heure connue, heure inconnue, tous les moteurs, agent qui pilote, autre carte touchée) se lit en français clair.
3. À la prochaine vraie limite : la carte passe en bloquée en quelques minutes, votre téléphone sonne une seule fois, aucune autre demande ne démarre d'elle-même, et la carte repart seule à l'heure annoncée, ou tout de suite si vous répondez.
4. Un service saturé, lui, continue d'afficher « Relance prévue à … » comme aujourd'hui.
