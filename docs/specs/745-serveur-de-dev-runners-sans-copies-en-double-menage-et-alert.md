# 745 · Serveur de dev : runners sans copies en double, ménage et alerte avant que le disque soit plein

> Demande [#745](https://github.com/phoibe/factory/issues/745) · 2026-12-09
>
> Modifiée par la demande n° [#964](https://github.com/phoibe/factory/issues/964)
>
> Modifiée par la demande n° [#1003](https://github.com/phoibe/factory/issues/1003)

**En une phrase** : la factory surveille la place libre du serveur de dev, vous prévient avant qu'il soit plein, envoie les tâches sur les machines GitHub quand il est presque plein, et la commande d'installation n'ajoute plus un runner là où il n'y a pas la place.

Cette demande est livrée en trois tranches. Celle-ci est la première.
Ensuite : 2) une seule copie du logiciel des runners par serveur ; 3) le ménage automatique du serveur de dev. Chacune a sa propre demande, découpée de celle-ci.

### Ce que j'ai décidé pour vous

- La place libre mesurée est celle du disque où sont installés les runners. C'est le serveur lui-même qui la relève, au moins une fois par quart d'heure.
- Pour que le serveur commence à relever sa place, vous relancez une fois la commande d'installation sur le serveur. D'ici là, le panneau affiche « place libre inconnue » et rien ne change.
- Trois notifications, pas plus : au passage sous 15 %, au passage sous 5 %, au retour à la normale (au-dessus de 15 %). Aucun rappel toutes les 15 minutes.
- Si la place tombe d'un coup de plus de 15 % à moins de 5 %, vous recevez une seule notification, celle des 5 %.
- Le bandeau du panneau reste affiché tant que la place est sous 15 %, avec le chiffre.
- Sous 5 %, ce sont toutes les nouvelles tâches automatiques des projets du serveur qui partent sur les machines GitHub (les contrôles comme les autres), exactement comme quand le serveur est éteint.
- La commande d'installation refuse d'ajouter un runner si cela ferait descendre la place libre sous 5 %.
- À la relance, la commande retire d'abord le runner resté à moitié installé : son dossier, son démarrage automatique et son inscription chez GitHub.

### Parcours

**1. La place baisse sous 15 % (alerte de place)**
- Vous recevez une notification : « Serveur de dev : il reste 12 % de place libre. »
- Un bandeau apparaît en haut du panneau : « Serveur de dev : 12 % de place libre. » Le chiffre suit les relevés.
- Rien d'autre ne change : les tâches continuent de tourner sur le serveur.

**2. La place baisse sous 5 % (serveur de dev presque plein)**
- Vous recevez une notification : « Serveur de dev presque plein (4 % de place libre) : les tâches passent sur les machines GitHub. »
- Le bandeau devient : « Serveur de dev presque plein : 4 % de place libre. Les tâches passent sur les machines GitHub. »
- Les nouvelles tâches des projets du serveur partent sur les machines GitHub. Celles déjà commencées sur le serveur vont au bout.
- Les cartes des demandes concernées indiquent : « serveur de dev presque plein : contrôles sur les machines GitHub ».

**3. La place revient**
- Dès que la place libre repasse au-dessus de 10 %, les nouvelles tâches retournent sur le serveur et la mention disparaît des cartes. Le bandeau reste, avec le chiffre, tant que la place est sous 15 %.
- Au-dessus de 15 %, le bandeau disparaît et vous recevez la notification « Serveur de dev : la place est revenue (22 % de place libre). »

**4. Ajouter un runner quand la place manque**
- Vous lancez la commande d'installation sur le serveur. Avant d'écrire quoi que ce soit, elle regarde la place.
- Si l'ajout ferait descendre la place libre sous 5 %, elle s'arrête avec un message qui donne trois chiffres : la place libre, la place nécessaire, ce qu'il manque. Rien n'est écrit sur le serveur, aucun runner n'est inscrit chez GitHub.

**5. Relancer après une installation interrompue**
- Si une installation précédente s'est arrêtée au milieu, la commande le voit à la relance, vous dit quel runner elle retire, le retire entièrement, puis recommence l'installation (si la place le permet).

### Règles et cas limites

- **Entre 5 % et 10 %** : la factory ne change rien. Si les tâches étaient sur le serveur, elles y restent ; si elles étaient parties sur les machines GitHub, elles y restent jusqu'au retour au-dessus de 10 %. Cela évite les allers-retours quand la place oscille autour de 5 %.
- **Relevé manquant** (serveur pas encore réglé, ou relevé trop ancien) : le panneau affiche « place libre inconnue », aucune notification de place n'est envoyée et rien ne bascule à cause de la place.
- **Serveur éteint ou déconnecté** : le secours GitHub existant s'applique comme aujourd'hui, avec ses propres notifications ; la place est alors « inconnue ». Au retour du serveur, la factory attend un relevé récent avant de juger de la place.
- **Serveur presque plein** : le serveur reste allumé et ses runners restent connectés ; seules les nouvelles tâches sont envoyées ailleurs. Rien n'est effacé pour faire de la place (ce sera le rôle du ménage, tranche 3).
- **Quota GitHub** : tant que le serveur est presque plein, les tâches des projets privés consomment du quota GitHub. C'est le choix que vous avez validé, pour que rien ne reste bloqué.
- **Runner à moitié installé** : la commande ne retire que ce qu'elle a elle-même commencé à installer et n'a pas fini. Elle ne retire jamais un runner qui fonctionne, ni un runner occupé par une tâche, ni un runner installé à la main.
- **Serveur déjà presque plein au moment de la commande** : elle retire quand même le runner à moitié installé (cela libère de la place), puis refuse l'ajout si la place manque toujours, avec les trois chiffres.
- **Plusieurs runners à ajouter d'un coup** : la place est vérifiée pour l'ensemble avant le premier ; la commande n'en installe pas une partie pour s'arrêter au milieu.
- Les notifications et les messages ne citent jamais le contenu du disque, seulement des pourcentages et des tailles.

### Hors périmètre

- La copie unique du logiciel des runners (tranche 2) et le ménage automatique (tranche 3).
- Libérer de la place automatiquement : cette tranche prévient et protège, elle n'efface rien d'autre qu'un runner à moitié installé.
- Agrandir le serveur, ou faire tourner durablement les projets sur les machines GitHub : vous les avez écartés.
- La surveillance d'autres disques ou d'autres machines que le serveur de dev.
- Le détail de ce qui occupe la place sur le serveur.

### Critères d'acceptation

1. Après avoir relancé une fois la commande d'installation sur le serveur, le panneau affiche la place libre du serveur de dev, et le chiffre correspond à celui du serveur.
2. Avant cette relance, ou si le serveur ne donne plus de relevé, le panneau affiche « place libre inconnue » et aucune tâche ne change de machine.
3. Place libre sous 15 % : une notification arrive, une seule, et le bandeau s'affiche avec le chiffre tant que la place reste sous 15 %.
4. Place libre sous 5 % : une notification arrive, le bandeau dit « presque plein », une nouvelle tâche d'un projet privé tourne sur les machines GitHub, et la carte de la demande indique « serveur de dev presque plein : contrôles sur les machines GitHub ». Une tâche déjà en cours sur le serveur se termine normalement.
5. Place libre remontée à 7 % : les nouvelles tâches restent sur les machines GitHub. Remontée au-dessus de 10 % : elles retournent sur le serveur et la mention disparaît des cartes.
6. Place libre remontée au-dessus de 15 % : le bandeau disparaît et une notification de retour à la normale arrive.
7. Pendant plusieurs heures sous 15 %, aucune notification ne se répète.
8. Sur un serveur où la place manque, la commande d'installation refuse d'ajouter un runner, affiche la place libre, la place nécessaire et ce qu'il manque, et ne laisse ni dossier ni runner inscrit chez GitHub.
9. Après une installation interrompue, relancer la commande retire le runner à moitié installé (dossier, démarrage automatique, inscription chez GitHub) puis reprend ; les autres runners du serveur, ceux installés à la main compris, n'ont pas bougé et sont toujours connectés.
