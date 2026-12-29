# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Code JavaScript sans dépendance d'exécution (modules Node.js et JS du navigateur), tests intégrés (`node --test`), GitHub Actions pour les contrôles, la fusion et la file d'attente, GitHub Pages pour le panneau. Le jeton GitHub est gardé dans le navigateur ; la discussion en direct n'envoie au serveur de discussion qu'un second jeton, limité à la lecture. Seuls outils de développement : Playwright et axe-core pour le contrôle d'accessibilité. La discussion en direct du panneau passe par un petit serveur en Python hébergé sur Modal (offre gratuite), qui lit le code sans jamais le modifier.

## Users

Pierre, seul utilisateur, pour le moment (usage personnel uniquement). Il écrit en français, ne lit jamais de code, ne juge que le fonctionnel et l'apparence. Il suit ses projets au bureau sur ordinateur, et surtout sur téléphone pour répondre « go » en quelques secondes.

## Product Purpose

Une fabrique logicielle générale : Pierre écrit une idée en français dans GitHub, un agent IA la transforme en spec qu'il valide, puis en logiciel testé, relu, avec captures et mise en ligne. Il n'intervient qu'à trois moments : valider la spec, valider les captures, faire la recette. Réussite : des logiciels (pas seulement web) fabriqués sans que Pierre lise une ligne de code.

## Positioning

Le panneau montre d'un coup d'œil ce qui attend la réponse de Pierre, et le reste seulement en un clic. Aucun tableau de bord d'entreprise : un outil précis et calme.

## Operating Context

Issues et pull requests GitHub, labels `factory:*` comme machine à états, routines Claude Code dans le cloud, GitHub Actions pour les étapes déterministes (contrôles, fusion, file d'attente de 2 tâches en parallèle), sur le serveur de dev pour les projets privés avec les machines GitHub en secours, skills figés avec une mise à jour proposée chaque mois, branche `stable` promue depuis le panneau, deux outils Mac pour créer ou adopter un projet.

## Capabilities and Constraints

- Panneau web statique sur GitHub Pages : règles de chaque projet et suivi des tâches, thème clair/sombre automatique.
- Mise en production « sur accord » : tout est fusionné dans `main`. Le bouton « Mise en production » demande un numéro de version, vérifie que la suite complète est verte sur cette version exacte (la lance sinon), range le journal des changements, pose l'étiquette `vX.Y.Z` et publie les notes ; il avance la branche `production` (que l'hébergeur publie) ou lance la commande « Déployer » du projet avec ce numéro. Une version préparée mais jamais mise en ligne repart avec son numéro tant que le projet n'a pas changé ; sinon le numéro suivant la reprend.
- Deux modes de mise en production par projet : automatique (chaque fusion part en ligne) ou sur accord. Tant qu'aucun mode n'est choisi, la fiche stack technique (`STACK.md`, partie « Mise en production ») décide : « Manuelle » vaut sur accord. Un **projet sensible** (argent, commandes, données personnelles, secrets) est toujours sur accord.
- Chaque projet déclare au besoin trois commandes : « Contrôles rapides » (à chaque modification), « Suite complète » (avant une mise en production, ou au bouton du panneau ; rouge, une demande urgente s'ouvre) et « Déployer » (reçoit le numéro de version). Sans elles, les scripts npm habituels. Les contrôles ne passent qu'une fois par modification et par version du code.
- Les projets appartiennent au compte personnel (pas à une organisation).
- Pas de compte multiple, pas de service payant, pas d'hébergement hors solutions gratuites.
- Le jeton GitHub du panneau reste dans le navigateur. Le lien du téléphone n'emporte aucun jeton : le téléphone a son propre jeton, valable 90 jours. Le serveur de discussion ne reçoit qu'un jeton de lecture seule, créé une fois sur chaque appareil depuis l'onglet « Agent » : il ne peut rien modifier, et la discussion refuse tout jeton qui peut écrire, lancer des tâches automatiques, changer les réglages, les secrets, les variables, les webhooks, les déploiements ou le site publié (Pages), poser une fausse coche verte sur une modification, ou ajouter une clé SSH au compte, ainsi que tout jeton qui n'est pas du nouveau type (« fine-grained »), sans jamais se rabattre sur le jeton complet. C'est le panneau qui enregistre les conversations et crée les demandes proposées par l'agent, seulement quand le propriétaire clique « Créer cette demande » sur la carte de la proposition. Avec le serveur de discussion, l'agent ne peut rien créer (jeton de lecture) ; par le chemin lent, il a la consigne de seulement proposer. Le serveur garde seulement son propre jeton Claude dans les secrets de Modal. Aucune donnée d'autres personnes.
- L'onglet « Agent » répond par la discussion en direct, en quelques secondes, avec une ligne qui dit chaque étape. Quand elle ne répond pas, le message repart tout seul par le chemin lent (environ 1 à 2 min) et l'écran le dit, dans le projet où il a été écrit même si un autre projet est ouvert entre-temps (si ce chemin échoue aussi, un petit message nomme le projet) ; au message suivant, le direct est réessayé. Les conversations des deux chemins sont listées ensemble par date ; une conversation passée par le chemin lent se continue au même endroit, par ce chemin ; « Nouvelle conversation » repart en direct. Aucun service permanent : le serveur de discussion s'endort après 10 minutes sans message.

## Brand Commitments

Nom « factory » conservé, rien d'autre à garder du look actuel. Ton discret et sérieux, textes courts, en français, **vouvoiement** (le panneau actuel tutoie : à corriger lors du nouveau design).

## Première version

Déjà en place (voir ci-dessus). Prochaines features : à définir au fil de l'eau, une issue à la fois. Première décidée : **refaire le design du panneau** selon `DESIGN.md`.

## Hors sujet

- Les services payants.
- L'hébergement ailleurs que sur les solutions gratuites prévues.
- L'ouverture à d'autres personnes (amis, équipe, public).
- Les applications natives mobile, Mac et PC : pas tout de suite, mais dans le périmètre à terme.

## Accessibilité

Pas de besoin particulier ; bon contraste (AA), gros boutons au pouce (44 px minimum), thème clair/sombre automatique.
