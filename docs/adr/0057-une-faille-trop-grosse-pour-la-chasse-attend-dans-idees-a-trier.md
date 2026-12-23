# Une faille trop grosse pour la chasse attend dans « Idées à trier »

> **Remplacée en partie par 0066** (#801) : la carte de la chasse elle-même n'est plus lancée d'office, elle attend aussi le bouton « Garder ».

Depuis la passe de sécurité (#712), une faille trop grosse pour être corrigée pendant la chasse devenait une demande gardée d'office (`factory:kept`) : elle se lançait toute seule, sans que le propriétaire l'ait choisie. Décidé avec le propriétaire (#755) : elle s'ouvre désormais comme une idée ordinaire de l'agent, sans `factory:kept`, et attend dans « Idées à trier », où il la garde ou la jette d'un clic. Son titre commence toujours par « Sécurité : ». Cela vaut pour tous les projets, pour la chasse lancée seule comme pour la passe de sécurité d'une review générale ; les demandes déjà lancées continuent leur parcours.

Choix faits en connaissance de cause :

- Une trouvaille qui attend encore dans « Idées à trier » à la chasse suivante n'est pas ouverte une deuxième fois : le résumé renvoie à celle qui attend.
- Une trouvaille jetée par le propriétaire n'est jamais rouverte, même si la faille est toujours là : le résumé la cite en une ligne, « non corrigée, écartée par vous », avec le lien de la demande fermée. Elle n'est donc jamais passée sous silence, sans revenir à chaque chasse.
- Une trouvaille nouvelle s'ouvre toujours, même si elle ressemble à une idée ordinaire déjà refusée : une faille n'est pas une idée.
- Ni alerte ni rappel pour une trouvaille pas encore triée.

Inchangé : les failles corrigées sur place pendant la chasse ; le résumé qui cite chaque trouvaille « non corrigée ici » avec son lien ; aucun détail exploitable dans l'issue, le résumé ou un commit ; une trouvaille gardée suit le parcours habituel et sa correction ajoute sa règle aux « Pièges connus » ; la carte de la chasse elle-même reste lancée d'office.
