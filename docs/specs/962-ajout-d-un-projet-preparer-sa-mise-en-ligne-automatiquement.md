# 962 · Ajout d'un projet : préparer sa mise en ligne automatiquement, ou pas à pas

> Demande [#962](https://github.com/phoibe/factory/issues/962) · 2026-12-28
>
> Modifiée par la demande n° [#976](https://github.com/phoibe/factory/issues/976)

**En une phrase** : quand vous ajoutez un projet privé qui se met en ligne lui-même, la factory prépare aussi ses clés et son serveur de production, vous guide pour le reste, et ne dit « prêt » qu'après un essai du déploiement réussi.

### Ce que j'ai décidé pour vous
- **Vos trois réponses** : votre accès au serveur de production ne sert qu'une fois, après votre « oui » ; les projets déjà en ligne reçoivent des clés neuves et une fiche corrigée ; une préparation inachevée prévient sans bloquer « Mise en production ».
- **Deux endroits, une seule préparation** : votre accès au serveur de production est sur votre ordinateur, pas sur le serveur de dev. Le script de mise en place enchaîne donc tout depuis votre ordinateur. Si vous lancez plutôt la commande du tableau de bord sur le serveur de dev, elle fait sa part, puis vous donne une ligne à coller sur votre ordinateur pour cette seule étape.
- **Ce que chaque projet décrit** : l'adresse de son serveur de production, le compte qui y reçoit la mise en ligne et, s'il en faut, une commande de préparation. C'est un nouveau réglage facultatif. La factory n'a aucune règle propre à un projet.
- **Compte d'arrivée** : jamais un compte administrateur, car l'accès réservé ne serait plus limité. Si le compte n'existe pas encore, le script vous donne la commande pour le créer.
- **Version essayée** : la dernière version validée du projet. L'essai ne publie rien.
- J'ai ajouté au glossaire : « Préparation de la mise en ligne » ; décision notée : un accès réservé au projet, et une préparation qui prévient sans bloquer.

### Ce qui change
1. **À l'ajout d'un projet privé avec une commande « Déployer »**, après l'installation des runners :
   - une clé GitHub en lecture seule est créée dans le compte de mise en ligne du projet ; seule sa partie publique part chez GitHub ;
   - l'empreinte de GitHub est comparée à celle que GitHub publie ; une différence arrête tout ;
   - une clé pour le serveur de production est créée au même endroit. Le script vous montre le serveur, son empreinte, le compte visé et ce qu'il va ajouter, puis attend votre « oui » ;
   - la commande de préparation du projet (dépôt de production, garde-fou, adresse publiée) passe par cet accès réservé ;
   - une étape qui demande l'administrateur ou un mot de passe est guidée : la commande à coller ou la question, puis la vérification du résultat.
2. **À la fin**, l'essai du déploiement tourne sous le compte de mise en ligne : il vérifie que les clés marchent et que le serveur de production répond. Réussi : « prêt ». Raté, absent, ou étape sautée : « pas encore prêt », avec la liste de ce qui manque.
3. **Commande « Déployer » arrivée plus tard** : la commande que donne déjà le tableau de bord fera aussi la préparation. Interrompue ou relancée, elle reprend à ce qui manque, sans refaire ni doubler une clé.
4. **Projets qui se déploient déjà** : la factory ouvre dans chacun une demande qui décrit son serveur de production et corrige sa fiche de déploiement (clés sous le compte de mise en ligne, étapes à la main retirées). Vous relancez ensuite la commande d'installation. Après un essai réussi, elle propose de supprimer les anciennes clés que la fiche signale, et de retirer leur accès chez GitHub et sur le serveur de production. Rien n'est effacé sans votre « oui ».
5. **Le message final** de l'installation, qui vous demandait de copier les clés à la main, est remplacé par cette préparation.

### Ce qui ne change pas
- Une clé ne sert qu'à un seul projet. Aucune clé privée ni aucun mot de passe n'est affiché, écrit dans un journal ou envoyé à GitHub.
- Projet public, ou sans commande « Déployer » : rien de nouveau.
- Le bouton « Mise en production » reste utilisable. L'essai du déploiement, quand le projet en a un, passe toujours juste avant la mise en ligne et l'arrête s'il échoue.

### Comment vérifier
- Ajouter un projet privé avec « Déployer » : une seule demande d'accord pour le serveur de production, puis « prêt » après l'essai.
- Répondre « non » à cet accord : rien n'est ajouté sur le serveur de production, et le script dit « pas encore prêt ».
- Couper la préparation au milieu, puis relancer : elle reprend, sans seconde clé chez GitHub ni sur le serveur.
- Rendre une clé inutilisable : l'essai échoue, et le script ne dit pas « prêt ».
- Projet déjà en ligne : les anciennes clés restent en place tant que l'essai n'a pas réussi et que vous n'avez pas dit « oui ».
- Mes tests utiliseront de faux serveurs : le premier vrai essai se fera avec vous, sur un de vos projets.

Ajoute : la préparation des clés et du serveur de production, un réglage facultatif · Retire : la copie des clés à la main et les étapes manuelles des fiches de déploiement · Durée d'une traversée : inchangée.
