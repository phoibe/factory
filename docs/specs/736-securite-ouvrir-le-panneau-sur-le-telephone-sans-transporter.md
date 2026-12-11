# 736 · Sécurité : ouvrir le panneau sur le téléphone sans transporter la clé d'accès

> Demande [#736](https://github.com/phoibe/factory/issues/736) · 2026-12-09

**En une phrase** : le code à scanner et le lien de « Sur mon téléphone » ne contiennent plus aucun jeton ; le téléphone se connecte avec son propre jeton, créé sur GitHub depuis le téléphone et valable 90 jours.

### Ce que j'ai décidé pour vous

- Le bouton « Sur mon téléphone », le code à scanner et « Copier le lien » restent à leur place.
- La phrase « Ce code contient votre jeton GitHub : ne le montrez à personne. » devient : « Ce code ne contient aucun jeton. Sur votre téléphone, vous créerez un jeton réservé au téléphone. »
- Le jeton du téléphone a les mêmes droits que celui de l'ordinateur : tout marche pareil sur les deux.
- Le téléphone retient qu'il est un téléphone : quand son jeton expire, l'écran de connexion lui repropose un jeton de 90 jours, sans repasser par l'ordinateur.
- Si vous ouvrez le tableau de bord sur le téléphone sans passer par le code ni par le lien (en tapant l'adresse), l'écran de connexion est celui de l'ordinateur, avec un jeton d'un an.
- Le jeton de lecture de la discussion se crée sur le téléphone avec la carte de l'onglet « Agent », telle qu'elle existe aujourd'hui (rien n'y change).
- La question « Changer de compte GitHub ? », qui s'affichait quand un lien apportait un autre jeton, disparaît : plus aucun lien n'apporte de jeton.
- Aucun compte, service ou serveur nouveau.

### Parcours

**Sur l'ordinateur**

1. Vous cliquez « Sur mon téléphone ». La fenêtre « Ouvrir le panneau sur votre téléphone » s'ouvre comme aujourd'hui, avec le code à scanner, « Copier le lien » et « Fermer ».
2. Le code et le lien copié ne contiennent plus que l'adresse du tableau de bord. Vous pouvez les montrer, les envoyer ou les garder sans danger : ils ne connectent personne.
3. Sous le code, la nouvelle phrase explique qu'il faudra créer un jeton sur le téléphone.

**Sur le téléphone, la première fois**

1. Vous scannez le code (ou ouvrez le lien). Le tableau de bord s'ouvre sur l'écran de connexion.
2. L'écran dit que ce téléphone a besoin de son propre jeton. Le bouton « Créer le jeton sur GitHub » ouvre GitHub avec tout prérempli : un nom qui dit « téléphone », une durée de 90 jours, les mêmes droits que sur l'ordinateur.
3. Vous créez le jeton sur GitHub, vous le copiez, vous revenez le coller, puis « Se connecter ». Vous arrivez sur vos projets.
4. Pour discuter avec l'agent, l'onglet « Agent » affiche sa carte habituelle : vous créez un jeton de lecture sur le téléphone, une fois.

**Sur le téléphone, tous les 90 jours**

Quand le jeton du téléphone expire, le tableau de bord vous ramène à l'écran de connexion avec le message habituel (« GitHub a refusé le jeton : il a sans doute expiré… »). Le bouton propose de nouveau un jeton de 90 jours pour le téléphone.

**Avec un ancien lien** (copié ou photographié avant ce changement)

1. Le tableau de bord efface aussitôt le jeton de la barre d'adresse et ne s'en sert pas : il ne l'enregistre pas et ne l'envoie nulle part.
2. Si l'appareil n'est pas connecté, l'écran de connexion s'affiche avec : « Ce lien n'est plus accepté : connectez-vous avec un jeton. »
3. Si l'appareil est déjà connecté, il le reste avec son propre jeton, et le même message s'affiche brièvement.

### Règles et cas limites

- Aucun lien fabriqué par le tableau de bord ne contient de jeton, ni le jeton complet ni le jeton de lecture.
- Un jeton reçu dans un lien n'est jamais utilisé, quel que soit le lien et quel que soit l'appareil.
- Refuser les anciens liens n'annule pas le jeton qu'ils contiennent : seul GitHub peut le faire, et vous seul pouvez le lui demander.
- Le jeton de l'ordinateur ne change pas : un an, mêmes droits. Vous n'avez rien à refaire sur l'ordinateur.
- Un téléphone déjà connecté grâce à un ancien lien reste connecté : il garde le jeton qu'il avait reçu (celui de l'ordinateur) jusqu'à ce que vous vous déconnectiez ou que ce jeton soit supprimé.
- Téléphone perdu : vous supprimez le jeton du téléphone sur GitHub, l'ordinateur continue de marcher.
- L'écran de connexion et la fenêtre du code restent lisibles sur un petit téléphone (de 320 à 390 px de large), sans défilement de côté.
- La règle correspondante est ajoutée aux « Pièges connus », avec un test qui refuse tout lien contenant un jeton. Elle remplace l'ancienne règle sur les liens qui apportaient un autre jeton, devenue sans objet.
- La fiche produit est mise à jour : elle dit encore que le jeton de lecture est « emporté par le lien du téléphone ».

### Hors périmètre

- Pas d'alerte dans le tableau de bord sur votre jeton actuel : je vous rappellerai dans le message de livraison comment le supprimer sur GitHub et en créer un nouveau, à faire si le lien a pu traîner quelque part.
- Pas de connexion « sans rien copier » ni de lien protégé par un code : ces deux voies ont été écartées.
- La durée et les droits du jeton de lecture de la discussion ne changent pas.
- Le tableau de bord ne supprime et ne crée aucun jeton à votre place : GitHub ne le permet pas.

### Comment vérifier

1. Sur l'ordinateur, ouvrez « Sur mon téléphone » : la phrase sous le code est la nouvelle, sans le mot « contient votre jeton ».
2. Cliquez « Copier le lien » et collez-le dans une note : c'est une adresse courte, sans longue suite de lettres et de chiffres.
3. Scannez le code avec le téléphone (ou ouvrez le lien dans une fenêtre de navigation privée) : vous arrivez sur l'écran de connexion, pas sur vos projets.
4. Sur cet écran, le bouton de création ouvre GitHub avec un nom « téléphone » et une durée de 90 jours déjà choisis.
5. Créez le jeton, collez-le : vous êtes connecté. Dans l'onglet « Agent », la carte du jeton de lecture s'affiche.
6. Ouvrez un ancien lien (si vous en avez gardé un) dans une fenêtre de navigation privée : le message « Ce lien n'est plus accepté : connectez-vous avec un jeton. » s'affiche, la barre d'adresse ne montre plus le jeton, et vous n'êtes pas connecté.
7. Sur l'ordinateur, rien n'a changé : vous êtes toujours connecté, sans rien refaire.
