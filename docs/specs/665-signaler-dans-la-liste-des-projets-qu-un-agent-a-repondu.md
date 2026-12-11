# 665 · Signaler dans la liste des projets qu'un agent a répondu

> Demande [#665](https://github.com/phoibe/factory/issues/665) · 2026-12-01

**En une phrase** : La liste des projets montre, sur chaque projet, le nombre de nouvelles réponses de l'agent que vous n'avez pas encore lues, pour savoir d'un coup d'œil où l'agent vous a répondu.

### Ce que j'ai décidé pour vous

- Le nombre compte les mêmes réponses que celui de l'onglet « Agent » : les nouvelles réponses des conversations encore ouvertes, pas celles des conversations terminées.
- Il s'affiche aussi sur le projet ouvert, et disparaît en même temps que celui de l'onglet « Agent » : dès que la réponse est à l'écran dans l'onglet « Agent » de ce projet.
- Une réponse arrivée après que vous avez quitté le projet (vous posez une question, puis vous changez de projet) est bien signalée.
- Les autres projets sont vérifiés au même rythme que leurs points de couleur (toutes les 10 à 30 secondes), sans coût notable en lectures GitHub.
- Aucun son, aucune notification, rien dans le titre de l'onglet du navigateur (vous l'aviez déjà refusé).
- Au survol et pour un lecteur d'écran, le signal se lit « 1 nouvelle réponse » ou « 2 nouvelles réponses ».

### Le parcours

**Sur ordinateur, dans la liste des projets**

1. Vous posez une question à l'agent dans l'onglet « Agent » d'un projet, puis vous ouvrez un autre projet.
2. Quand l'agent a répondu, un petit ovale foncé avec un nombre (« 1 », « 2 »…) apparaît au bout de la ligne du premier projet, à droite de son nom. C'est exactement le même petit nombre que celui de l'onglet « Agent ».
3. Le point de couleur à gauche du nom (rouge, bleu ou gris) ne change pas : il continue de parler des demandes du projet. Les deux peuvent s'afficher ensemble sur la même ligne.
4. Vous cliquez sur ce projet : il s'ouvre sur « Suivi », comme d'habitude. Le nombre est toujours là, dans la liste et sur l'onglet « Agent ».
5. Vous ouvrez l'onglet « Agent » et la réponse s'affiche : le nombre disparaît aussitôt, aux deux endroits.

**Sur téléphone**

1. La liste des projets est cachée. Quand un **autre** projet que celui qui est ouvert a une nouvelle réponse de l'agent, un point sombre apparaît sur la flèche à côté du nom du projet, en haut.
2. Si un point rouge ou bleu y est déjà (un autre projet vous attend), il reste : le rouge et le bleu sont prioritaires, le point sombre ne s'affiche pas en plus.
3. Vous touchez le nom du projet : la liste s'ouvre en plein écran, avec le petit nombre sur le bon projet.

### Règles et cas limites

- **Apparence** : ovale foncé, jamais bleu ni rouge, pour ne pas le confondre avec « à vous de jouer » ou « bloqué ». Lisible de jour comme de nuit.
- **Nom long** : le nom du projet se coupe par « … » avant le nombre ; le nombre reste toujours entier et visible.
- **Aucune nouvelle réponse** : rien ne s'affiche (pas de « 0 »).
- **Plusieurs réponses** : le nombre est le total des nouvelles réponses du projet, toutes conversations ouvertes confondues, identique à celui de l'onglet « Agent » de ce projet.
- **Projet ouvert** : son nombre dans la liste est toujours le même que celui de son onglet « Agent », et les deux changent en même temps.
- **Réponse lue pendant qu'elle s'écrit** : si vous regardez la conversation quand la réponse arrive, elle est déjà lue ; aucun nombre n'apparaît.
- **Conversation terminée** : ses réponses ne comptent plus.
- **« Lu » appareil par appareil** (comme aujourd'hui) : chaque navigateur retient séparément ce que vous avez lu. Une réponse lue sur l'ordinateur peut donc encore être signalée sur le téléphone tant que vous n'y avez pas ouvert la conversation. Et une conversation jamais ouverte sur un appareil n'y est pas signalée.
- **Téléphone** : le point sombre sur la flèche ne parle que des autres projets ; pour le projet ouvert, c'est le nombre de l'onglet « Agent » qui vous prévient, comme aujourd'hui.
- **Délai** : sur un autre projet, le nombre apparaît dans les 10 à 30 secondes qui suivent la réponse, et plus vite quand vous revenez sur le tableau de bord.
- **Si la vérification d'un projet échoue** (connexion coupée) : son nombre reste tel qu'il était, sans message d'erreur ; il se remet à jour à la vérification suivante.
- **Accessibilité** : le nombre se lit « 1 nouvelle réponse » ou « 2 nouvelles réponses », au survol comme pour un lecteur d'écran ; sur téléphone, le point sombre de la flèche se lit de la même façon que les points rouge et bleu, avec son propre texte.

### Hors périmètre

- Partager « lu » entre vos appareils.
- Un son, une notification du téléphone ou de l'ordinateur, un nombre dans le titre de l'onglet du navigateur.
- Changer le sens, les couleurs ou les règles des points d'état rouge, bleu et gris.
- Ouvrir directement l'onglet « Agent » quand on clique sur un projet qui a une nouvelle réponse : le projet s'ouvre toujours sur « Suivi ».
- Changer l'ordre des projets dans la liste.

### Critères d'acceptation

À vérifier sur la preview :

1. Sur ordinateur, posez une question dans l'onglet « Agent » d'un projet A, puis ouvrez un projet B. Dans la minute qui suit la réponse, un petit ovale foncé « 1 » apparaît à droite du nom du projet A dans la liste, sans recharger la page.
2. Le point de couleur à gauche du nom du projet A est le même qu'avant (ou toujours absent).
3. Au survol du nombre, on lit « 1 nouvelle réponse ».
4. Cliquez sur le projet A : il s'ouvre sur « Suivi », et le « 1 » est visible à la fois dans la liste et sur l'onglet « Agent ».
5. Ouvrez l'onglet « Agent » : dès que la réponse est à l'écran, le nombre disparaît de l'onglet et de la liste en même temps.
6. Restez sur la conversation pendant que l'agent répond : aucun nombre n'apparaît dans la liste.
7. Terminez une conversation qui a une réponse non lue : elle ne compte plus dans le nombre.
8. Sur téléphone, avec une réponse non lue sur un autre projet et aucun autre projet qui vous attend : un point sombre est visible sur la flèche à côté du nom du projet. Touchez le nom : la liste montre le nombre sur le bon projet.
9. Sur téléphone, quand un autre projet a un point rouge ou bleu, la flèche garde ce point rouge ou bleu, pas le point sombre.
10. Le titre de l'onglet du navigateur ne change pas, et il n'y a ni son ni notification.
11. En thème sombre, le nombre et le point restent bien lisibles.
