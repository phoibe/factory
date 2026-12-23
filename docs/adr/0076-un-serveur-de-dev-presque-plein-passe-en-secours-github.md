# Un serveur de dev presque plein passe en secours GitHub, plutôt que de faire attendre les contrôles

Le 09/12/2026, le disque du serveur de dev s'est rempli à 100 % sans que personne le voie, sur la machine où tourne aussi la pile de Pulsar Wheel, qui place des ordres réels. Décidé avec le propriétaire (#745) : sous 5 % de place libre, les nouvelles tâches des projets du serveur partent sur les machines GitHub, comme quand il est éteint (décision 0001), et y reviennent dès que la place libre repasse au-dessus de 10 % ; les tâches déjà commencées vont au bout. Faire attendre les contrôles jusqu'à ce que la place revienne a été écarté : aucun quota consommé, mais les demandes s'arrêteraient tant que personne ne libère le disque.

Cela ne revient pas sur la décision 0050, qui écarte les machines GitHub comme moyen permanent de raccourcir les contrôles des Pulsars : ici c'est un secours passager, qui consomme du quota seulement tant que le serveur est presque plein.
