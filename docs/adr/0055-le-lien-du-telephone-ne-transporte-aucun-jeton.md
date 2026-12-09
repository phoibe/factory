# Le lien du téléphone ne transporte aucun jeton

Le code à scanner et le bouton « Copier le lien » de la fenêtre « Sur mon téléphone » emportaient le jeton complet (valable un an) et le jeton de lecture : quiconque récupérait ce lien, dans un message, une note ou l'historique d'une appli qui scanne les codes, avait les mêmes droits que le propriétaire (trouvaille de la passe de sécurité #732, demande #736). Décidé avec le propriétaire : le lien du téléphone n'ouvre plus que le tableau de bord, sans rien de secret, et le téléphone reçoit son propre jeton, créé sur GitHub depuis le téléphone et valable 90 jours, plus un jeton de lecture créé lui aussi sur le téléphone. Un jeton ne passe donc plus jamais d'un appareil à l'autre par un lien.

## Options écartées

- Une connexion « sans rien copier », où le téléphone affiche un petit code à valider sur GitHub : elle demande de déclarer une application sur GitHub et de faire passer la connexion par un serveur extérieur, qui verrait le jeton complet. Cela casserait la règle « le jeton complet ne quitte jamais le navigateur ».
- Garder le jeton dans le lien, protégé par un code à taper sur le téléphone : le jeton voyagerait toujours, seulement brouillé.
- Continuer d'emporter le seul jeton de lecture dans le lien : il ne peut rien modifier, mais il permet de lire le code des projets privés.

## Conséquences

- Les anciens liens, qui contiennent encore un jeton, ne connectent plus personne : le tableau de bord efface le jeton de la barre d'adresse et demande de se connecter. Cela n'annule pas le jeton lui-même : seul le propriétaire peut le supprimer sur GitHub.
- Le jeton du téléphone se refait tous les 90 jours (une minute) ; celui de l'ordinateur reste valable un an.
- Un téléphone perdu se coupe seul : le propriétaire supprime son jeton sur GitHub sans toucher à l'ordinateur.
- La question « Changer de compte GitHub ? », posée quand un lien apportait un autre jeton que celui déjà enregistré, n'a plus lieu d'être.
