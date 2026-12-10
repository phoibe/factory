# L'adresse du serveur de discussion est secrète, tirée et rangée par le tableau de bord

L'adresse du serveur de discussion était écrite sur la page publique du tableau de bord et dans le journal public de sa mise en ligne : n'importe qui pouvait, d'un appel toutes les neuf minutes, garder le serveur allumé jour et nuit aux frais du propriétaire (trouvaille de la passe de sécurité #732, demande #737). Le serveur ne peut pas se défendre lui-même, puisque c'est l'appel qui l'allume : seul Modal peut refuser l'appel avant, ce qu'il fait pour une adresse qu'il ne connaît pas. Décidé avec le propriétaire : l'adresse contient une longue partie tirée au hasard, que le tableau de bord tire la première fois et range chez GitHub dans un réglage caché que seul son compte peut lire ; chaque appareil la relit avec son jeton complet, qui reçoit pour cela un droit de plus, à refaire une fois par appareil. Un appareil qui n'a pas encore ce droit affiche la carte « Refaites votre jeton » et envoie ses messages par le chemin lent, sans les bloquer.

## Options écartées

- Un code secret collé à la main par le propriétaire sur chaque appareil : à refaire à chaque nouvel appareil ou navigateur vidé, alors que le jeton du téléphone se refait déjà tous les 90 jours.
- Un bouton pour changer l'adresse secrète : si elle fuit un jour, une demande suffit pour en tirer une nouvelle.

## Conséquences

- L'ancienne adresse cesse de répondre dès la mise en ligne de la correction.
- L'adresse secrète n'est écrite dans aucun fichier publié ni dans aucun journal public, même en partie : la règle rejoint les pièges connus, avec un contrôle.
