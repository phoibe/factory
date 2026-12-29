# 642 · Chat agent : répondre plus vite et dire ce qu'il fait

> Demande [#642](https://github.com/phoibe/factory/issues/642) · 2026-11-28
>
> Modifiée par la demande n° [#986](https://github.com/phoibe/factory/issues/986)
>
> Modifiée par la demande n° [#992](https://github.com/phoibe/factory/issues/992)

**En une phrase** : l'onglet « Agent » repasse par la discussion en direct, qui répond en quelques secondes et dit à chaque instant ce que l'agent fait, et se rabat tout seul sur le chemin lent quand le direct ne répond pas.

### Ce que j'ai décidé pour vous
- Le délai habituel affiché suit le chemin pris : « d'habitude, quelques secondes » en direct, « d'habitude, environ 1 à 2 min » par le chemin lent.
- Par le chemin lent, l'attente dit au moins ce que le tableau sait : « Message envoyé, l'agent va démarrer… », puis « L'agent a démarré, il lit le projet… » dès qu'il est lancé.
- L'agent de la discussion en direct garde le moteur rapide qu'il utilise aujourd'hui ; il ne suit pas les réglages des rôles.
- Le reste de l'onglet ne change pas : cartes de demande, conversations « Terminées », images, copie.
- Quand vous joignez des images, la première étape est « J'envoie vos images… », avant « Je démarre… ».
- Entre deux étapes, la ligne garde la dernière étape commencée (jamais de retour à « Réfléchit… »).
- Si le secours se déclenche au milieu d'une conversation en direct, votre message part dans une nouvelle conversation par le chemin lent, qui porte le même titre et donne à l'agent l'échange qui précède ; elle s'ouvre aussitôt à l'écran.

### Parcours

**Écrire un message (cas normal, en direct)**
1. Vous écrivez dans l'onglet « Agent » et envoyez.
2. Sous votre message, une seule ligne qui change à chaque étape, à côté du temps écoulé et du délai habituel : « Je démarre… 0:03 · d'habitude, quelques secondes ».
3. La ligne passe par les étapes réelles, avec vos mots : « Je démarre… », « Je récupère le projet… », « Je lis la conversation… », puis selon ce que fait l'agent « Je cherche dans le projet… », « Je lis le code… », « Je regarde votre image… ».
4. Dès que l'agent écrit, la ligne dit « J'écris la réponse… » et le texte s'écrit sous vos yeux.
5. La réponse finie, la ligne dit « J'enregistre… » puis disparaît ; les cartes « Créer cette demande » apparaissent comme aujourd'hui.

**Premier passage sur un appareil sans jeton de lecture**
- Comme au début de la discussion en direct, une carte vous demande de créer le jeton de lecture sur GitHub, une seule fois par appareil (ou de rouvrir le téléphone avec le lien « Sur mon téléphone », qui l'emporte). Ensuite, la discussion s'affiche.

**Si la discussion en direct ne répond pas**
1. Votre message repart tout seul par le chemin lent ; une ligne le dit : « La discussion en direct ne répond pas : réponse plus lente, environ 1 à 2 min ».
2. L'attente affiche « Message envoyé, l'agent va démarrer… », puis « L'agent a démarré, il lit le projet… », avec le temps écoulé et « d'habitude, environ 1 à 2 min ».
3. La réponse arrive dans la conversation comme d'habitude.
4. Au message suivant, le direct est réessayé d'abord.

**Relire une ancienne conversation**
- La liste montre toutes vos conversations, celles faites en direct comme celles passées par le chemin lent, mélangées par date.
- Une conversation passée par le chemin lent se relit en entier ; ses cartes « Créer cette demande » encore en attente restent cliquables.
- Pour la continuer, un message vous invite à démarrer une nouvelle conversation (bouton « Nouvelle conversation »), qui part en direct.

### Règles et cas limites
- La cause du chemin lent de ces trois dernières semaines (le tableau de bord ne reconnaissait plus l'adresse du serveur de discussion depuis que l'hébergeur y a ajouté le nom de sa région) est réparée, et une vérification automatique empêche qu'elle se casse de nouveau sans bruit.
- Le secours ne se déclenche que si le serveur de discussion ne répond pas (panne de l'hébergeur, offre gratuite épuisée, aucun signe de vie après le réveil). Un court réveil du serveur endormi n'est pas une panne.
- Un jeton de lecture absent ou refusé ne déclenche jamais le secours : la carte du jeton s'affiche, comme aujourd'hui. Votre jeton complet n'est jamais envoyé au serveur de discussion.
- Les autres échecs restent des messages non envoyés, avec « Renvoyer » et « Modifier » comme aujourd'hui : connexion perdue de votre côté, message refusé ou trop long, réponse coupée. Si le chemin lent échoue lui aussi, le message est non envoyé.
- Une réponse arrivée mais pas enregistrée ne repart jamais par le chemin lent : l'agent travaillerait deux fois.
- Un message parti par le chemin lent n'est plus attendu du direct : jamais deux réponses au même message.
- Le temps écoulé repart de zéro à chaque message ; la ligne disparaît dès que la réponse est finie.
- Les lecteurs d'écran entendent l'étape en cours, sans répéter chaque seconde du temps écoulé.
- Le serveur de discussion s'endort tout seul après 10 minutes sans message et l'hébergement reste gratuit : aucun service permanent en plus.
- Le document de design et la fiche produit sont mis à jour pour décrire la nouvelle attente et le secours.

### Hors périmètre
- Rendre le chemin lent lui-même plus rapide (le démarrage d'un agent à neuf reste incompressible).
- Continuer dans la même conversation une conversation passée par le chemin lent.
- Changer le moteur de l'agent de la discussion en direct ou le relier aux réglages des rôles.
- Toute autre partie de l'onglet « Agent » : cartes de demande, « Terminées », images, copie, plein écran.

### Critères d'acceptation (à vérifier sur la preview)
1. Envoyez « Quels onglets a le tableau de bord ? » : la réponse commence à s'écrire en quelques secondes (un peu plus si le serveur dormait), sans rester sur « Réfléchit… ».
2. Pendant l'attente, une seule ligne change d'étape (« Je démarre… », « Je récupère le projet… », « Je lis la conversation… », « Je cherche dans le projet… » ou « Je lis le code… », « J'écris la réponse… », « J'enregistre… »), avec le temps écoulé et « d'habitude, quelques secondes ».
3. Joignez une image et demandez ce qu'elle montre : la ligne passe par « J'envoie vos images… » puis « Je regarde votre image… ».
4. Sur un navigateur où vous n'avez jamais créé le jeton de lecture, l'onglet « Agent » affiche la carte pour le créer ; une fois créé, la discussion s'affiche et répond en direct.
5. La liste montre vos conversations des trois dernières semaines et celles du début novembre, mélangées par date ; une ancienne s'ouvre et se relit, et une carte « Créer cette demande » encore en attente y reste cliquable.
6. Dans une conversation passée par le chemin lent, l'écran vous propose de démarrer une nouvelle conversation pour continuer ; celle-ci répond en direct.
7. Quand le serveur de discussion est coupé, un message envoyé affiche « La discussion en direct ne répond pas : réponse plus lente, environ 1 à 2 min », puis « Message envoyé, l'agent va démarrer… », « L'agent a démarré, il lit le projet… » et « d'habitude, environ 1 à 2 min », et la réponse finit par arriver sans que vous ayez touché « Renvoyer ».
8. Le serveur rallumé, le message suivant repart en direct.
