# 754 · Plus aucune carte figée : détecter une étape sans run et la relancer seule

> Demande [#754](https://github.com/phoibe/factory/issues/754) · 2026-12-09
>
> Modifiée par la demande n° [#959](https://github.com/phoibe/factory/issues/959)

**En une phrase** : quand une étape faite par des machines est annoncée sur une carte alors que plus rien ne tourne, la factory le voit en 10 minutes, la relance elle-même jusqu'à 3 fois, puis dit clairement que la carte est bloquée et pourquoi, grâce à un gardien réveillé de façon fiable.

### Ce que j'ai décidé pour vous

- Une tâche qui tourne ou qui attend son tour (par exemple des contrôles qui attendent le serveur de dev, parfois des heures) n'est jamais « figée » : la règle ne joue que quand il n'y a plus rien du tout.
- Une relance automatique ne compte ni comme une tentative de correction ni comme un contrôle instable, et le compteur repart de zéro dès que la modification change.
- Relancer la vérification du site en ligne ne refait jamais la mise en production : seule la vérification repart.
- Pendant une pause du forfait, les étapes de machines sont toujours relancées (elles ne consomment pas le forfait) ; aucun agent ne l'est.
- Les règles existantes pour une panne passagère reconnue (nouveaux essais pendant 3 heures) ne changent pas.
- Sur la carte : « Relancée automatiquement à 21h43 (essai 2 sur 3) » pendant les relances, à la place de « Plus long que prévu ». Pas d'alerte sur le téléphone pour une simple relance.
- Causes affichées, en une phrase : « le serveur de dev ne répond plus », « le disque du serveur de dev est plein », « GitHub n'a pas lancé la tâche », « GitHub a refusé un droit », et sinon « la tâche s'est arrêtée sans donner de résultat ».
- Cela vaut pour tous les projets, la factory comprise, et seulement pour les cartes de personnes de confiance (vous, votre équipe, la factory).
- Les trois scénarios de test demandés (rapport en échec, étape annoncée sans tâche, tâche disparue) sont écrits, chacun jusqu'au blocage après 3 essais, y compris quand GitHub échoue une fois en cours de route.

### Ce qui se passe, pas à pas

**1. Une étape se fige.** Une carte annonce une étape de machines (contrôles automatiques, rapport des contrôles, vérification de l'aperçu, vérification du site en ligne, lancement d'un agent pour une correction ou une mise à jour de branche). La tâche n'est jamais partie, a disparu, ou s'est arrêtée sans rendre son résultat. Plus rien ne tourne ni n'attend son tour pour cette carte, et il ne s'est rien passé depuis 10 minutes : l'étape est figée.

**2. Le gardien passe.** Il est réveillé de trois façons :
- par le réveil planifié de GitHub, comme aujourd'hui (il saute souvent, mais il reste) ;
- par chaque évènement du projet (message, étiquette, modification), qui réveille le gardien de ce projet, au plus une fois toutes les 5 minutes ;
- par le serveur de discussion, toutes les 5 minutes, qui réveille la factory ; elle passe alors le gardien sur tous vos projets. C'est le réveil régulier, celui qui ne saute pas.

**3. Il relance l'étape.** La factory refait partir l'étape, comme si vous aviez retiré puis remis l'étiquette à la main. La carte affiche « Relancée automatiquement à 21h43 (essai 1 sur 3) ». Votre téléphone ne sonne pas.

**4. Ça repart, ou non.** Si la tâche repart et rend son résultat, la carte continue son chemin normal et la mention disparaît. Si l'étape se fige de nouveau, elle est relancée une 2e puis une 3e fois, toujours après 10 minutes sans rien.

**5. Après 3 relances sans succès.** La carte passe « bloquée », avec la cause en une phrase (« le disque du serveur de dev est plein »…). Vous recevez une alerte sur le téléphone. La carte ne bouge plus toute seule : elle attend votre « réessaie », qui redonne 3 essais.

**6. Une panne qui touche plusieurs cartes.** Si la même cause bloque plusieurs cartes à la fois, vous recevez une seule alerte pour la panne, qui dit combien de cartes sont touchées. Chaque carte porte quand même sa phrase de cause.

### La clé de réveil (à créer une fois)

Pour réveiller la factory, le serveur de discussion reçoit une nouvelle clé, la plus étroite possible : elle ne donne accès qu'à la factory, pour y lancer ses tâches automatiques, et à aucun de vos projets, ni en lecture ni en écriture. Elle n'est jamais remise à l'agent de la discussion. Vous la créez une seule fois ; à la livraison, je vous donne les étapes une par une. Tant qu'elle n'est pas créée, tout le reste fonctionne déjà avec les deux autres réveils : il manque seulement le réveil régulier, et la factory vous le dit.

### Règles et cas limites

- **Ce qui compte comme figé** : plus aucune tâche en cours ni en file pour la carte, et aucun évènement depuis 10 minutes. Un rapport des contrôles en échec compte comme un résultat perdu : l'étape est relancée.
- **3 relances par version de la modification.** Dès que la modification change (nouveau travail de l'agent, mise à jour de branche), le compteur repart de zéro.
- **Aperçu et site en ligne** : l'attente actuelle de 1 h 30 à 2 h avant de juger la vérification perdue tombe à 10 minutes.
- **Agent arrêté en plein travail** : rien ne change (une seule relance après 30 minutes de silence, puis carte mise de côté). Seul le lancement d'un agent annoncé mais jamais parti suit la nouvelle règle.
- **Pause du forfait** : les étapes de machines sont relancées ; le lancement d'un agent ne l'est pas tant que la pause dure, et sa carte n'est pas déclarée bloquée pour cela.
- **Panne passagère reconnue** (GitHub, réseau, machine absente) : ses nouveaux essais pendant 3 heures continuent comme avant ; la nouvelle règle ne s'y ajoute pas.
- **Jamais deux relances à la fois** : si deux réveils arrivent en même temps, l'étape n'est relancée qu'une fois et un seul essai est compté.
- **Si GitHub échoue pendant une relance** : le passage suivant du gardien la reprend, sans compter un essai de trop ni en oublier un.
- **Cartes concernées** : celles de personnes de confiance seulement. Une demande ou une modification d'un inconnu ne déclenche ni relance ni alerte.
- **Discrétion** : le réveil régulier n'écrit le nom d'aucun projet dans un endroit public, et l'alerte d'une panne n'apparaît pas sur la carte d'un autre projet avec le nom des projets touchés.
- **Le réveil régulier ne dépend pas du serveur de dev** : éteint ou plein, il n'empêche pas le gardien de passer.

### Hors périmètre

- Qu'un évènement d'un projet réveille le gardien des autres projets (écarté : il faudrait une clé qui agit sur les autres projets dans chaque projet).
- Le serveur de dev comme source de réveil.
- De nouvelles tentatives toutes les heures après les 3 relances.
- Tout changement de la règle des agents arrêtés en plein travail, de la relance d'un contrôle rouge ou des pannes passagères.
- Réparer la cause elle-même (vider le disque, rallumer le serveur) : la factory la nomme, elle ne la corrige pas ici.

### Critères d'acceptation

1. Une carte en « Contrôles automatiques en cours » sans aucune tâche en cours ni en file : moins d'un quart d'heure plus tard, la carte affiche « Relancée automatiquement à … (essai 1 sur 3) » et une tâche de contrôles tourne, sans aucun geste de votre part.
2. Même chose quand le rapport des contrôles a échoué, et quand la tâche a disparu en route.
3. Après 3 relances sans résultat sur la même version, la carte est « bloquée » avec une des cinq phrases de cause, vous recevez une alerte, et plus rien ne repart tout seul.
4. Vous répondez « réessaie » sur la carte bloquée : l'étape repart, avec de nouveau 3 essais.
5. Des contrôles qui attendent le serveur de dev pendant plus de 10 minutes ne sont pas relancés et la carte ne parle pas de relance.
6. Deux cartes bloquées par la même cause : une seule alerte sur le téléphone, qui dit « 2 cartes ».
7. Une simple relance ne fait pas sonner le téléphone.
8. Dans la liste des tâches automatiques de la factory, le réveil régulier apparaît environ toutes les 5 minutes une fois la clé créée, même quand le réveil planifié de GitHub saute.
9. Un message écrit sur une demande d'un projet fait passer le gardien de ce projet dans les minutes qui suivent, et pas plus d'une fois toutes les 5 minutes.
10. Une vérification d'aperçu ou du site en ligne restée sans réponse repart après 10 minutes, et la mise en production n'est pas refaite.
11. Les tests de la factory contiennent les trois scénarios (rapport en échec, étape annoncée sans tâche, tâche disparue), chacun jusqu'au blocage après 3 essais, et passent aussi quand GitHub échoue une fois à chaque appel.
