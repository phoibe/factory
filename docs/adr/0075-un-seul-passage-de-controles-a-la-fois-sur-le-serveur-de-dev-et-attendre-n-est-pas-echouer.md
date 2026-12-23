# Un seul passage de contrôles à la fois sur le serveur de dev, et attendre n'est jamais échouer

> **Remplacée en partie par 0064** (#792) : plus d'attente maximale (ni signal au bout d'une heure, ni arrêt au bout de six heures). Reste vrai : un seul passage de contrôles à la fois, et attendre n'est jamais échouer.

Sur le serveur de dev, chaque étape des contrôles reprenait la machine à son compte : une autre suite pouvait se glisser au milieu d'un passage, et l'étape suivante devenait rouge sur « attente dépassée » alors que le code était sain (Pulsar Wheel, 09/12/2026 : 52 minutes perdues et un agent lancé pour corriger un code juste). Décidé avec le propriétaire (#740) : un passage de contrôles réserve la machine une seule fois, avant sa première étape, et la garde jusqu'à sa fin, relance des rouges comprise ; un seul passage tourne à la fois sur tout le serveur, tous projets confondus ; l'attente de la machine n'est ni un contrôle rouge, ni du temps compté dans la durée maximale des contrôles.

Choix faits en connaissance de cause :

- Un seul passage à la fois plutôt que deux : une modification d'un petit projet attend derrière les contrôles longs d'un autre, alors qu'elle n'attendait pas avant. C'est le plus sûr ; on pourra passer à deux si cette attente gêne à l'usage.
- La réservation vaut d'office pour tout projet qui tourne sur le serveur de dev, sans rien à régler ; elle peut être enlevée projet par projet. Sur les machines GitHub (projet public, réglage, secours GitHub), rien n'est réservé.
- Entre modifications qui attendent, la première arrivée passe ; aucun projet n'est prioritaire.
- Seuls les contrôles réservent la machine : les petites tâches ne réservent rien et n'attendent pas.
- Une attente très longue est signalée au bout d'une heure ; au bout de six heures le passage est arrêté et relancé plus tard, comme pour une panne passagère, sans contrôle rouge ni envoi de l'agent.
