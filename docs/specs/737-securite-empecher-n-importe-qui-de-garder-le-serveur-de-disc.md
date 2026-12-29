# 737 · Sécurité : empêcher n'importe qui de garder le serveur de discussion allumé à vos frais

> Demande [#737](https://github.com/phoibe/factory/issues/737) · 2026-12-10
>
> Modifiée par la demande n° [#986](https://github.com/phoibe/factory/issues/986)

**En une phrase** : l'adresse du serveur de discussion devient secrète, connue seulement de vos appareils, pour que personne d'autre ne puisse le réveiller et le garder allumé à vos frais.

### Ce que j'ai décidé pour vous

- L'ancienne adresse cesse de fonctionner dès la mise en ligne de la correction.
- L'ouverture de l'onglet « Agent » continue de réveiller le serveur à l'avance, mais seulement depuis vos appareils.
- Pas de bouton pour changer l'adresse secrète : si elle fuit un jour, une demande suffira pour en tirer une nouvelle.
- La règle « l'adresse du serveur de discussion n'est jamais publiée » rejoint la liste des pièges connus, avec un contrôle qui aurait refusé la version d'aujourd'hui.
- Le nouveau jeton se colle directement dans la carte « Refaites votre jeton » : pas besoin de se déconnecter, et vos conversations, brouillons et jeton de lecture restent en place.
- Le bouton de la carte propose un nom de jeton différent de l'ancien (GitHub refuse deux jetons du même nom).
- Une fois le nouveau jeton enregistré, une ligne vous rappelle que vous pouvez supprimer l'ancien sur GitHub, avec le lien.

### Parcours

**1. Sur un appareil dont le jeton n'a pas encore le nouveau droit (ordinateur ou téléphone)**
- L'onglet « Agent » affiche en haut la carte « Refaites votre jeton pour retrouver la discussion rapide », avec une phrase : votre jeton actuel ne permet pas de lire l'adresse du serveur de discussion, devenue secrète ; en attendant, vos messages partent par le chemin lent (une minute ou plus).
- La carte contient le bouton « Créer le nouveau jeton sur GitHub », déjà rempli avec tous les droits (le droit de plus compris), un champ pour coller le nouveau jeton et un bouton « Enregistrer ».
- La zone de message reste utilisable : un message envoyé part par le chemin lent, avec la ligne habituelle qui le dit, et la réponse arrive comme aujourd'hui sur ce chemin.

**2. Le nouveau jeton est collé**
- La carte disparaît, et une courte ligne dit : nouveau jeton enregistré, vous pouvez supprimer l'ancien sur GitHub (lien vers la page de vos jetons).
- Si l'adresse secrète existe déjà, la discussion rapide revient tout de suite.
- Si c'est le tout premier appareil à avoir le nouveau jeton, le tableau de bord tire l'adresse secrète au hasard, la range chez GitHub et relance lui-même la mise en ligne du serveur. Pendant ces quelques minutes, vos messages passent par le chemin lent avec la ligne habituelle, puis la discussion rapide reprend seule.

**3. Connexion d'un nouvel appareil**
- L'écran de connexion propose le bouton de création du jeton déjà rempli avec le nouveau droit : un appareil connecté après la correction n'a rien à refaire.
- Le bouton du jeton du téléphone (demande #736, en construction) reçoit aussi ce droit.

### Règles et cas limites

- L'adresse secrète n'est écrite sur aucune page publique, dans aucun journal public de GitHub (même en partie, même dans un message d'erreur), ni dans le code de la factory.
- Elle est rangée dans un réglage caché que seuls votre compte et la mise en ligne du serveur peuvent lire : ni le public, ni une modification proposée par une personne extérieure au projet, même si elle change les tâches automatiques.
- Un appel à l'ancienne adresse ou à une adresse inventée ne réveille plus le serveur.
- Tant qu'aucune adresse secrète n'existe, le serveur de discussion n'a aucune adresse du tout : la discussion passe par le chemin lent. Le reste de ce que fait le serveur (comme le réveil régulier de la demande #754) continue.
- Deux appareils qui tirent une adresse en même temps : une seule est gardée, l'autre appareil relit celle-là.
- Si l'adresse rangée chez GitHub disparaît (effacée à la main), le premier appareil qui le voit en tire une nouvelle et relance la mise en ligne, comme la première fois.
- GitHub indisponible au moment de lire l'adresse : pas de carte « Refaites votre jeton » (le jeton n'y est pour rien) ; les messages passent par le chemin lent avec la ligne habituelle, et le tableau de bord réessaie plus tard.
- Un jeton collé dans la carte qui appartient à un autre compte GitHub est refusé : « Ce jeton est celui d'un autre compte GitHub : pour changer de compte, utilisez « Se déconnecter ». »
- Un jeton collé qui n'a toujours pas le nouveau droit est refusé : « Ce jeton n'a pas le droit de lire l'adresse du serveur : recréez-le avec le bouton ci-dessus. »
- Le jeton de lecture ne change pas : il reste demandé pour la discussion rapide. Une seule carte à la fois : celle du jeton de lecture n'apparaît, si besoin, qu'une fois le nouveau jeton enregistré.
- La carte tient sur un téléphone de 320 à 390 px de large, sans défilement de côté ni texte coupé.

### Hors périmètre

- Un bouton pour changer l'adresse secrète.
- Toute autre protection du serveur : il refuse déjà les appels qui ne viennent pas de vous ; seul le réveil coûtait.
- Les anciens journaux publics qui montrent l'ancienne adresse : elle ne mènera plus nulle part.

### Comment vérifier

1. Après la mise en ligne, sur l'ordinateur, sans refaire le jeton : l'onglet « Agent » affiche la carte « Refaites votre jeton… », et un message envoyé reçoit sa réponse par le chemin lent, avec la ligne qui le dit.
2. Le bouton de la carte ouvre GitHub avec un nom de jeton nouveau et le droit de plus déjà coché.
3. Une fois le nouveau jeton collé : la carte disparaît, la ligne propose de supprimer l'ancien jeton, et après quelques minutes au plus les réponses s'écrivent de nouveau en quelques secondes.
4. Même chose sur le téléphone : la carte se lit en entier, sans défilement de côté.
5. Un jeton d'un autre compte collé dans la carte est refusé avec le message prévu.
6. Dans l'onglet « Actions » de GitHub, le journal de la dernière mise en ligne du tableau de bord ne contient aucune adresse en « modal.run » (recherche dans la page).
7. L'ancienne adresse du serveur (je vous la donnerai dans le résumé de la construction), ouverte dans un navigateur, ne répond plus.
8. Sur la page de l'application chez Modal, le serveur ne se réveille plus quand personne n'utilise l'onglet « Agent ».
