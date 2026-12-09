# 735 · Sécurité : réduire les droits de l'agent quand il tourne sur le moteur GitHub Actions

> Demande [#735](https://github.com/phoibe/factory/issues/735) · 2026-12-09

**En une phrase** : quand un projet fait travailler l'agent sur « GitHub Actions (vos minutes GitHub) », chaque étape ne reçoit plus que les droits dont elle a besoin (Répondre, Préparer ou Construire), au lieu des mêmes droits larges pour toutes.

### Ce que j'ai décidé pour vous

- Rien ne change pour le « Cloud Claude (abonnement) » : ses droits ne se règlent pas au même endroit, ce serait une autre demande.
- Les projets déjà installés reçoivent la correction tout seuls, à la prochaine mise à jour de la factory, sans rien avoir à régler.
- Rien ne change à l'écran : le réglage « Moteur des agents » garde ses deux choix, avec les mêmes mots.
- Sur ce moteur, les messages de l'agent seront signés par le robot de la factory plutôt que par Claude : la factory fait confiance aux deux de la même façon.
- Une étape qui prolonge une demande (« Réponse à votre message », « Reprise après blocage ») reçoit le niveau de l'étape où se trouve la carte : Préparer tant qu'on en est aux questions ou à la spec, Construire une fois la construction lancée.
- Une étape que la factory ne sait pas classer reçoit le niveau le plus bas (Répondre), jamais le plus haut.
- La règle est ajoutée aux « Pièges connus », avec un contrôle automatique qui refuse la situation d'aujourd'hui et accepte la version corrigée.

### Le problème aujourd'hui

Le réglage « Moteur des agents » d'un projet propose « Cloud Claude (abonnement) » et « GitHub Actions (vos minutes GitHub) ». Avec le second, l'agent reçoit exactement les mêmes droits quelle que soit l'étape : modifier les fichiers du projet, écrire sur les demandes, ouvrir et modifier des propositions de modification, et en plus un droit de « prouver son identité » auprès de services extérieurs. Une simple réponse dans l'onglet « Agent » a donc autant de pouvoir qu'une construction. Si un agent était trompé par un contenu piégé pendant une étape anodine, il pourrait faire bien plus de dégâts que ce que cette étape justifie.

La factory elle-même tourne sur le Cloud Claude : seuls les projets réglés sur « GitHub Actions » sont concernés.

### Ce qui change

Le moteur « GitHub Actions » reste disponible comme solution de secours. Sur ce moteur, chaque lancement de l'agent reçoit un seul des trois niveaux de droits, choisi par la factory d'après l'étape, avant que l'agent démarre. L'agent ne choisit pas son niveau et ne peut pas en changer en cours de route.

| Niveau | Étapes | Ce que l'agent peut faire | Ce qu'il ne peut pas faire |
|---|---|---|---|
| **Répondre** | la conversation de l'onglet « Agent » | lire le projet, écrire sa réponse | modifier un fichier, ouvrir une proposition de modification, poser une étiquette |
| **Préparer** | questions, spec, fiche projet (cadrage), fiche technique | écrire sur les demandes, poser les étiquettes, ouvrir des demandes, enregistrer les documents du projet (fiche produit, glossaire, décisions) | toucher au code |
| **Construire** | construction, correction de bug, corrections après les contrôles, review générale, chasse aux erreurs répétées, et les autres étapes qui modifient le code d'une demande en construction (fondations, amélioration UI, retouche des captures, correction après recette, mise à jour de la branche, rattrapage des étapes) | comme aujourd'hui pour le code : sur une branche de travail et dans une proposition de modification | rien de plus qu'aujourd'hui |

Le droit de « prouver son identité » auprès de services extérieurs est retiré aux trois niveaux. Il ne servait qu'à faire signer les messages par Claude : c'est pourquoi ils seront signés par le robot de la factory. Si la construction découvre qu'il sert à autre chose, elle s'arrête et vous le dit au lieu de le garder en silence.

### Parcours

**Vous, dans les réglages.** Rien à faire. L'écran des règles du projet est identique : « Moteur des agents », avec « Cloud Claude (abonnement) » et « GitHub Actions (vos minutes GitHub) ».

**Un projet réglé sur « GitHub Actions », au quotidien.** Vous écrivez dans l'onglet « Agent », vous créez une demande, vous répondez aux questions, vous dites « go » : tout se passe comme avant. La seule différence visible est la signature des messages de l'agent sur les cartes (le robot de la factory).

**Quand l'agent bute sur une limite.** Si une étape essaie de faire quelque chose au-dessus de son niveau, GitHub le lui refuse. L'agent s'arrête et écrit sur la carte, en français simple, ce qu'il n'a pas pu faire et à quelle étape. La carte apparaît bloquée, comme pour tout autre blocage. L'agent ne cherche jamais à obtenir des droits plus larges par un autre chemin. Pour la conversation de l'onglet « Agent », le refus est dit dans la réponse elle-même.

### Règles et cas limites

- Le niveau dépend seulement de l'étape, jamais de ce qui est écrit dans une demande ou un message.
- Au niveau Préparer, GitHub ne sait pas faire seul la différence entre un document et du code : la factory ajoute sa propre vérification, qui refuse l'enregistrement dès qu'il contient autre chose que les documents du projet.
- Une étape qui a vraiment besoin d'un droit de plus : cela passe par une nouvelle demande, jamais par un élargissement décidé par l'agent.
- Un projet réglé sur « Cloud Claude » ne voit aucune différence.
- Un projet réglé sur « GitHub Actions » qui n'a pas encore reçu la mise à jour de la factory garde le comportement d'aujourd'hui jusqu'à cette mise à jour, qui arrive seule.
- Les autres tâches automatiques de la factory (file d'attente, contrôles, mise en production) ne sont pas touchées.

### Hors périmètre

- Les droits de l'agent sur le Cloud Claude.
- Retirer le moteur « GitHub Actions » des réglages.
- Changer les mots ou la disposition du réglage « Moteur des agents ».
- Les droits des autres tâches automatiques (déjà traités par la demande #734).

### Critères d'acceptation

Ce que vous pouvez vérifier vous-même :

1. Dans les règles d'un projet, « Moteur des agents » propose toujours les deux mêmes choix, inchangés.
2. Sur un projet de test réglé sur « GitHub Actions » : une question dans l'onglet « Agent » reçoit sa réponse ; une demande passe par les questions, la spec, puis la construction jusqu'à sa proposition de modification, sans blocage nouveau.
3. Sur ce projet, les messages de l'agent sur la carte sont signés par le robot de la factory, et la factory continue d'y réagir normalement (elle ne se relance pas sur ses propres messages, elle prend bien vos réponses).
4. Sur un projet réglé sur « Cloud Claude », tout fonctionne comme avant.

Ce que les contrôles automatiques prouvent pour vous (je vous en donnerai le résultat dans le résumé de la modification) :

5. Chaque étape de l'agent est rangée dans un des trois niveaux, et une étape inconnue tombe au niveau Répondre.
6. Au niveau Répondre, l'agent n'a aucun droit de modifier les fichiers, les demandes ou les propositions de modification au-delà de sa réponse ; au niveau Préparer, un enregistrement qui contient du code est refusé.
7. Le droit de « prouver son identité » n'est plus donné à l'agent, à aucun niveau.
8. Quand un droit est refusé, la carte reçoit un message clair et se bloque, et l'agent ne retente pas par un autre moyen.
9. La règle figure dans les « Pièges connus », avec un contrôle automatique qui refuse l'état d'avant (les mêmes droits larges pour toutes les étapes) et accepte la version corrigée.
