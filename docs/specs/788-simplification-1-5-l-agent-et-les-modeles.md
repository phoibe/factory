# 788 · Simplification 1/5 : l'agent et les modèles

> Demande [#788](https://github.com/phoibe/factory/issues/788) · 2026-12-10

**En une phrase** : la factory ne connaît plus que deux tailles de demande, construit avec un parcours court et une seule relecture finale, se règle avec deux modèles (« Réfléchir » et « Exécuter ») et pose ses questions de deux façons (« Préciser » par défaut, « Explorer » à votre demande), avec des consignes de l'agent ramenées sous 1 000 lignes.

### Ce que j'ai décidé pour vous

- **Qui écrit le code** : comme vous l'avez écrit, l'agent principal code lui-même, sans sous-agent, pour une petite comme pour une grosse demande. Aujourd'hui la factory ne peut pas choisir le modèle de cet agent principal (c'est celui de la routine) : le réglage « Exécuter » s'applique donc d'abord aux aides qui restent (captures, recherches, corrections du design), et il prendra le code dès que le moteur (étape 4) laissera choisir ce modèle.
- **Ce que fait « Réfléchir »** : le plan écrit d'une grosse demande, la relecture finale, la revue de sécurité, et les relectures d'une review générale et de la chasse aux erreurs répétées (ce sont des relectures).
- **Questions et spec** : l'agent les écrit lui-même ; plus de sous-agent de réflexion ni de ligne de preuve cachée à la fin des messages.
- **Reprise de vos réglages** : « Réfléchir » reprend votre choix de « Plans et organisation » (à défaut celui de « Revue ») ; « Exécuter » reprend celui de « Écriture du code » (à défaut celui de « Tâches simples »). Votre réglage de « Relectures d'une review générale » est oublié. Sans réglage : Réfléchir = Fable, effort élevé ; Exécuter = Opus, effort moyen.
- **Après la relecture finale** : l'agent corrige ce qu'elle a trouvé, sans nouvelle relecture. Seule exception, gardée jusqu'à l'étape 2 : un changement qui touche aux ordres de bourse ou à un sujet sensible garde ses tours de relecture actuels, sa vérification de portée et sa revue de sécurité.
- **« Revues allégées »** disparaît : avec une seule relecture, elle n'a plus d'objet.
- **Le verrou** (le seul garde-fou) refuse d'ouvrir la PR tant que manque : la preuve TDD, la relecture finale, le plan d'une grosse demande, la passe design quand l'écran change, et l'entrée du journal des changements. Il refuse aussi de passer la PR aux contrôles quand l'écran change et que les captures n'ont pas été publiées. L'agent ne lance plus de contrôle séparé de son journal : le verrou fait ce travail lui-même. S'il finit par laisser passer (après 3 refus, comme aujourd'hui), le message « Fabrication » de la PR dit toujours ce qui manque, sans étiquette ni rattrapage.
- **Journal des changements** : chaque demande y ajoute son entrée quand le projet en tient un (dans son fichier d'entrée si les entrées sont rassemblées à la mise en production, sinon dans le journal lui-même). Un projet qui n'en a pas n'en reçoit pas : en créer un relève de la mise en production (étape 3).
- **Taille** : petite = une retouche précise, 3 fichiers de code au plus (même seuil qu'aujourd'hui) ; tout le reste est grosse. Une petite qui grossit en route devient grosse : plan écrit, nouvelle estimation. Les anciennes cartes « moyennes » s'affichent comme grosses. Repères de durée de l'estimation : petite environ 20 min, grosse environ 45 min.
- **Mode Préciser** : une seule série de 3 questions au plus, avec ma recommandation, seulement si la demande est ambiguë ; puis une spec courte et la construction démarre seule. Même une demande sensible part sans validation dans ce mode : ses questions portent alors sur ce qui la rend sensible, et l'agent propose d'explorer en une ligne.
- **Un bug** ne pose jamais de question : l'agent corrige la lecture la plus probable et dit dans la PR ce qu'il a compris. Il ne vous écrit que s'il est vraiment bloqué (un accès ou une clé qui manque).
- **Mode Explorer** : séries de questions numérotées (8 au plus par série, comme aujourd'hui), autant de séries qu'il faut, puis un résumé à valider par « go ». La case « Je veux explorer » est dans le formulaire « Nouvelle feature » ; l'agent la relit à chaque passage, il n'y a pas d'étiquette en plus.
- **« explorons »** compte tant que la construction n'a pas commencé. Après, l'agent répond que la construction est en cours et vous propose de l'abandonner puis de recréer la demande avec la case cochée.
- **Le réglage « Valider chaque spec par « go » »** des Règles reste : allumé, il fait valider aussi la spec courte du mode Préciser.
- **Restent tels quels** : la spec rangée dans les documents du projet, l'exception « petite retouche » de la passe design, la mise à jour de la fiche stack (déjà exigée par les contrôles).
- **Notes de fin de demande** : plus aucune nouvelle note. Les notes déjà écrites restent ; la chasse aux erreurs répétées lit alors l'historique des modifications, comme elle le fait déjà pour celles qui n'ont pas de note.
- **L'étiquette d'alerte des étapes sautées** est retirée de vos projets à leur prochaine mise à jour, et le tableau ne l'affiche plus.

### Parcours

**Réglages généraux, partie « Modèles »**
- Deux lignes seulement : « Réfléchir » (plan et relecture) et « Exécuter » (code et petites tâches), chacune avec son modèle et son effort.
- Disparaissent : les cinq rôles, la liste « Économe / Compromis / Poussé », le bouton « Se passer de Fable » et la case « Revues allégées ».
- À l'ouverture, vos choix actuels sont déjà repris dans les deux lignes ; « Enregistrer » fonctionne comme aujourd'hui.

**Page Consommation**
- Les dépenses se rangent sous « Réfléchir » et « Exécuter » (les anciennes aussi) ; le filtre « Revues allégées » disparaît ; le filtre de taille propose « Petites » et « Grosses ».

**Tableau de bord**
- Plus d'alerte « étape sautée » sur les cartes ; plus de passage « Rattrapage des étapes ».
- La taille affichée sur une carte est « petite demande » ou « grosse demande ».

**Création d'une feature**
- Le formulaire « Nouvelle feature » a une case « Je veux explorer », décochée par défaut.
- Case décochée : mode Préciser (0 à 3 questions, puis la construction démarre seule).
- Case cochée : mode Explorer (séries de questions, puis un résumé à valider par « go »).
- À tout moment avant la construction, répondre « explorons » fait passer en mode Explorer. L'agent peut vous le proposer en une ligne, il ne bascule jamais seul.

**Construction**
- Petite demande ou bug : pas de plan écrit, l'agent écrit les tests puis le code, une seule relecture finale par un agent neuf, puis la PR.
- Grosse demande : un plan écrit, l'agent code d'après ce plan, une seule relecture finale par un agent neuf, puis la PR.
- Toujours : tests écrits d'abord, relecture finale, entrée du journal des changements. Seulement si l'écran change : passe design et captures avant/après. Seulement si une bibliothèque change : fiche stack.
- Retirés : les parcours d'acceptation rejoués écrits pour chaque demande, l'« essai en conditions réelles » (les lignes « Essayé en vrai » disparaissent des PR), la note de fin de demande, la mise à jour systématique de la présentation du projet, le contrôle de la phase des questions, la relecture après chaque tâche du plan, les copies de travail en parallèle, et l'étape de rattrapage des étapes sautées.

### Règles et cas limites

- Les règles « ordres de bourse » ne bougent pas dans cette étape (elles déménagent à l'étape 2).
- Les tests des mécanismes retirés sont supprimés avec eux, jamais désactivés ; tous les autres tests restent verts.
- Les consignes de l'agent (AGENT.md et les étapes) passent de 2 428 lignes aujourd'hui (387 + 2 041) à moins de 1 000, en retirant ce qui décrit des étapes supprimées et les répétitions.
- Les nouveaux écrans réglés restent lisibles sur téléphone de 320 à 390 px de large, sans défilement de côté.
- Un projet pas encore mis à jour continue de fonctionner jusqu'à sa prochaine mise à jour.

### Hors périmètre

- Tout ce qui relève des étapes 2 à 5 : contrôles automatiques, mise en production, moteur, cadrage et fondations des projets, plafond de taille.
- Les règles « ordres de bourse ».
- La liste des skills installés dans les projets.
- La création d'un journal des changements dans les projets qui n'en ont pas.

### Critères d'acceptation

1. Dans « Réglages généraux », la partie « Modèles » montre seulement « Réfléchir » et « Exécuter », chacun avec modèle et effort, déjà remplis avec vos choix actuels ; plus de liste de préréglages, de bouton « Se passer de Fable » ni de case « Revues allégées ». C'est vrai aussi sur téléphone.
2. La page Consommation n'a plus de filtre « Revues allégées » et range les dépenses sous « Réfléchir » et « Exécuter ».
3. Le formulaire « Nouvelle feature » a la case « Je veux explorer ».
4. Le tableau n'affiche plus d'alerte « étape sautée », et l'étiquette correspondante n'existe plus dans vos projets après leur mise à jour.
5. Votre prochaine petite feature : au plus 3 questions (aucune si elle est claire), puis elle démarre seule ; sa PR montre une seule relecture finale, sans ligne « Essayé en vrai » ni note de fin de demande.
6. Votre prochain bug : aucune question.
7. Une feature créée avec « Je veux explorer » coché : des séries de questions numérotées avec une recommandation, puis un résumé qui attend votre « go ».
8. La PR de cette demande indique : les lignes ajoutées et retirées, les étiquettes et réglages retirés, et le nombre de lignes des consignes de l'agent avant (2 428) et après (moins de 1 000).
9. Effet attendu, à regarder sur les demandes suivantes : une petite demande se construit en 15 à 25 min environ (médiane de départ au 10/12 : 81 min).
