# Software factory

La factory fabrique et suit les projets du propriétaire, de la demande jusqu'à la mise en ligne.

## Machines des tâches automatiques

**Serveur de dev** :
La machine que possède le propriétaire, derrière Tailscale, sur laquelle tournent les tâches automatiques de ses projets privés.
_À éviter_ : serveur perso, runner local

**Machines GitHub** :
Les machines prêtées par GitHub pour les tâches automatiques ; gratuites pour les projets publics, comptées dans le quota pour les projets privés.
_À éviter_ : cloud, runners hébergés

**Secours GitHub** :
L'état d'un projet privé dont les tâches passent sur les machines GitHub parce que le serveur de dev est éteint, déconnecté ou presque plein.
_À éviter_ : fallback, repli

**Clé d'abonnement Claude** :
La clé du compte Claude du propriétaire, gardée dans les secrets de la factory, qui fait travailler Claude en dehors des routines : la discussion en direct de l'onglet « Agent » et les relevés automatiques. Elle ne quitte jamais l'endroit protégé où elle est rangée.
_À éviter_ : jeton Claude (un jeton, ici, est toujours GitHub), clé API, token

**Clé d'accès des runners** :
La clé personnelle, limitée aux projets du propriétaire, qui permet à la factory de voir si le serveur de dev est connecté et de basculer les projets.
_À éviter_ : token, jeton

**Tâche à clés** :
Une tâche automatique de la factory qui porte une de ses clés (celle qui lance les agents, la clé Claude) ou le droit de modifier le projet. Elle ne fait jamais tourner le code d'un projet.
_À éviter_ : petite étape, tâche légère, tâche sensible

**Tâche de code** :
Une tâche automatique qui fait tourner le code d'un projet : les contrôles, la vérification de l'aperçu et celle de la mise en ligne. Elle ne porte aucune clé de la factory et ne peut que lire le projet. La commande « Déployer » d'un projet privé n'en est pas une : elle tourne sous son compte de mise en ligne.
_À éviter_ : tâche lourde, suite de tests (une tâche de code n'en est pas toujours une)

**Compte du code** :
Le compte du serveur de dev sous lequel tournent les tâches de code des projets privés. Il n'a accès ni à la connexion GitHub du propriétaire, ni à l'administrateur, ni à Docker, ni à rien de ce qui appartient au compte des clés.
_À éviter_ : compte des runners, compte à part (il y en a deux)

**Compte des clés** :
Le second compte du serveur de dev, fermé au compte du code, sous lequel tournent les tâches à clés des projets privés.
_À éviter_ : compte léger, compte de la factory

**Runner des clés** :
L'un des deux runners qu'un projet privé a sur le serveur de dev, sous le compte des clés, pour ses tâches à clés. Il ne prend jamais une tâche de code. Il remplace l'ancien « runner léger », qui était une option et tournait sous le compte du code.
_À éviter_ : runner léger

**Compte de mise en ligne** :
Le compte du serveur de dev réservé à la commande « Déployer » d'un seul projet privé, où sont rangées les clés de mise en ligne de ce projet. Ni le compte du code, ni le compte des clés, ni le compte de mise en ligne d'un autre projet ne peuvent y entrer.
_À éviter_ : compte de déploiement, troisième compte (il y en a un par projet)

**Runner de mise en ligne** :
Le runner d'un projet privé qui a une commande « Déployer », sous son compte de mise en ligne ; il ne prend que cette commande. Éteint ou pas encore installé, la mise en ligne l'attend, jamais ailleurs.
_À éviter_ : runner de déploiement

**Préparation de la mise en ligne** :
Ce qui rend un projet privé capable de se mettre en ligne : son runner de mise en ligne, ses clés et son serveur de production. Elle se fait à l'ajout du projet, ou plus tard s'il reçoit sa commande « Déployer » après coup, et reprend à ce qui manque. Le projet n'est dit « prêt » qu'une fois l'essai du déploiement réussi ; pas encore prêt, le propriétaire est prévenu mais jamais bloqué.
_À éviter_ : provisioning, configuration du serveur

**Garde-fou de mise en ligne** :
Ce qui, sur le serveur de production, limite la clé de mise en ligne d'un projet : envoyer et lire le code de ce projet, lire la version en service, et rien d'autre. Un compte de production qui a accès à Docker n'est accepté que derrière lui.
_À éviter_ : protection (elle empêche une famille d'erreurs de revenir), accès limité

**Projet à sécuriser** :
Un projet privé installé sur le serveur de dev qui n'a pas encore ses runners des clés. Ses tâches à clés tournent sur les machines GitHub jusqu'à ce que le propriétaire relance la commande d'installation sur le serveur.
_À éviter_ : projet non migré, projet à risque

**Place libre du serveur de dev** :
La part encore vide du disque où sont installés les runners, ou de `/tmp` quand il est à part (gardé en mémoire vive) : le relevé fait par le serveur de dev lui-même donne la plus basse des deux et dit laquelle (« disque » ou « /tmp »). Sans relevé récent, elle est « inconnue ».
_À éviter_ : espace disque, stockage restant

**Alerte de place** :
L'état du serveur de dev dont la place libre est passée sous 15 % : le propriétaire en est averti, et les tâches continuent d'y tourner.
_À éviter_ : alerte disque, disque saturé

**Serveur de dev presque plein** :
L'état du serveur de dev dont la place libre est passée sous 5 %, et qui dure jusqu'à ce qu'elle repasse au-dessus de 10 % : ses projets sont en secours GitHub.
_À éviter_ : disque plein (il ne l'est pas encore), serveur saturé

**Copie partagée du logiciel des runners** :
L'unique installation du logiciel des runners d'un serveur de dev, dont tous ses runners se servent au lieu d'en avoir chacun une. Elle appartient à l'administrateur du serveur : les tâches des projets la lisent sans pouvoir la modifier.
_À éviter_ : installation commune, lien, copie légère

**Ménage du serveur de dev** :
Le retrait automatique, dans le compte du code et le compte des clés seulement, de ce qui ne sert plus parmi une courte liste d'endroits connus, dont les restes de tests de ces comptes dans `/tmp` vieux de plus de 24 h ; rien d'autre n'est touché sur le serveur.
_À éviter_ : nettoyage, purge, grand nettoyage

**Passage à blanc** :
Le premier ménage d'un serveur de dev, qui montre ce qu'il retirerait et la place gagnée sans rien effacer ; le ménage ne devient automatique qu'après l'accord du propriétaire.
_À éviter_ : simulation, dry run, essai

**Agent de secours** :
L'agent d'un projet dont le réglage « Moteur des agents » est sur « GitHub Actions (vos minutes GitHub) » : il travaille sur les machines GitHub au lieu du Cloud Claude, pour les jours où celui-ci est indisponible. Ses messages sont signés par le robot de la factory.
_À éviter_ : moteur GitHub Actions (un moteur, dans ce glossaire, est une lignée de modèles), runner de secours, secours GitHub (qui concerne le serveur de dev)

**Niveau de droits** :
Ce que l'agent de secours a le droit de faire pendant une étape, choisi par la factory d'après l'étape et jamais par l'agent. Il y en a trois : **Répondre** (lire le projet et écrire sa réponse), **Préparer** (écrire sur les demandes et enregistrer les documents du projet, jamais le code) et **Construire** (modifier le code sur une branche de travail, dans une proposition de modification). Une étape qui bute sur son niveau s'arrête et le dit sur la carte.
_À éviter_ : permissions, rôle (un rôle choisit un modèle), mode

## Mise en production

**Mise en production automatique** :
Le réglage par défaut d'un projet : une modification validée part en ligne dès que la factory l'intègre.
_À éviter_ : déploiement continu, auto-deploy

**Mise en production sur accord** :
Le réglage d'un projet dont le site en ligne ne change que lorsque le propriétaire clique sur « Mise en production » dans le tableau de bord ; toutes les modifications en attente partent alors ensemble.
_À éviter_ : release manuelle, déploiement manuel

**Modifications en attente** :
Les modifications validées et intégrées d'un projet « sur accord » qui ne sont pas encore en ligne ; leur nombre s'affiche sur le bouton « Mise en production ».
_À éviter_ : backlog, file de déploiement

**Écart de production** :
Les modifications validées d'un projet qui ne sont pas encore sur son site en ligne, quel que soit le mode de mise en production ; les modifications en attente d'un projet « sur accord » en sont un cas particulier.
_À éviter_ : retard de déploiement, diff de prod

**Essai du déploiement** :
La commande facultative « Tester le déploiement » d'un projet qui se déploie lui-même : elle prépare la version et vérifie les clés sans rien mettre en ligne. Elle tourne avant chaque mise en production ; si elle échoue, rien n'est publié, les modifications restent en attente et une demande urgente de réparation s'ouvre. Le retour arrière automatique reste le filet de sécurité.
_À éviter_ : dry-run, déploiement à blanc, préproduction

**Étiquette de version** :
La petite indication, invisible pour les visiteurs, qu'un site publie avec lui-même pour dire quelle modification il contient ; le tableau de bord la lit quand l'hébergeur ne prévient pas de la fin de ses publications.
_À éviter_ : version endpoint, fichier de version

**CHANGELOG versionné** :
Le journal des nouveautés d'un projet, rangé par numéro de version, avec en tête une section « Non publié » ; c'est sa présence qui fait demander un numéro de version à la mise en production.
_À éviter_ : historique, release notes, journal des versions

**Non publié** :
La section en tête d'un CHANGELOG versionné, qui reçoit les nouveautés pas encore sorties dans une version ; à la mise en production avec numéro de version, son contenu devient la section de cette version.
_À éviter_ : Unreleased, à paraître, en cours

**Fichier d'entrée du CHANGELOG** :
Le petit fichier, un par demande et à son numéro, où une modification écrit ce qu'elle apporte au lieu de toucher au CHANGELOG ; à la mise en production avec numéro de version, la factory rassemble ces fichiers dans la section de la version puis les retire.
_À éviter_ : fragment, changelog.d (le nom du dossier, pas de la chose), note de version

## Demandes

**Taille d'une demande** :
Le classement d'une demande en petite ou grosse, fait par l'agent dès sa première lecture et affiché sur sa carte (« petite demande #12 ») ; le propriétaire peut le corriger en l'écrivant dans la demande. Une grosse demande a un plan écrit avant le code, une petite n'en a pas ; la relecture finale, les tests, les contrôles et les captures restent les mêmes. Une demande classée « moyenne » avant ce changement compte comme grosse. Une petite demande est une retouche précise, 3 fichiers de code au plus, bug compris ; si elle grossit en route, elle devient grosse. Les tâches du plan d'une grosse demande se construisent l'une après l'autre, jamais en parallèle.
_À éviter_ : complexité, story points, bug simple, tâche parallélisable

**Idées à trier** :
Ce que la factory imagine seule (idées de l'agent, failles trouvées par une passe de sécurité, chasse aux erreurs répétées) : rien n'y démarre sans le bouton « Garder » du propriétaire. Chaque idée dit en une ligne ce qu'elle ajoute et retire au moteur et son effet attendu sur la durée d'une traversée ; une idée qui ajoute un mécanisme sans en retirer un, ou qui vise un projet en particulier, n'est pas proposée. Les demandes décidées par le propriétaire (« Se conformer au contrat », « Réparer la suite complète ») n'y passent pas.
_À éviter_ : suggestions, backlog, propositions automatiques

**Plafond du moteur** :
La taille maximale de la factory elle-même, enregistrée dans le dépôt : lignes de code du moteur, nombre d'étiquettes, de réglages, d'étapes de l'agent et de réparations automatiques. Le dépasser, ou ajouter un réglage ou un mécanisme, demande l'« ok » du propriétaire.
_À éviter_ : budget de code, limite de taille, quota

**Review générale** :
La remise à niveau de toute l'appli d'un projet, que le propriétaire lance à la main depuis le tableau de bord : une passe design sur tous les écrans, puis une relecture de tout le code, chacune suivie de ses corrections, puis la chasse aux erreurs répétées avec sa passe de sécurité, comme pour une chasse lancée seule.
_À éviter_ : audit, revue complète

**Note de pertinence** :
La note de 1 à 25 qu'une review générale donne à chaque suggestion avant qu'elle ne devienne une idée à trier : probabilité × gravité pour un risque, fréquence × effet pour l'utilisateur pour un bug, fréquence de la gêne × temps perdu pour la maintenance, chacun de 1 à 5. Elle va avec un coût de 1 à 5 (de quelques lignes à un gros chantier) et un apport écrit, chiffré quand c'est possible. Une suggestion est gardée si sa note vaut au moins 6 et au moins 3 fois son coût ; sinon, ou sans apport défini, elle est écartée. Une faille qui touche à l'argent, aux secrets ou aux données d'une autre personne n'est jamais écartée ainsi.
_À éviter_ : score, priorité, criticité

**Suggestion écartée** :
Une suggestion d'une review générale qui n'atteint pas le seuil de sa note de pertinence : elle ne devient pas une demande, et reste listée avec sa note et sa raison dans le résumé de la review pour que le propriétaire contrôle ce qui a été jeté.
_À éviter_ : rejet, idée supprimée

**Relecture partie par partie** :
Pendant une review générale, la relecture de tout le code d'une grande partie de l'appli ; il y en a une par grande partie, faites en même temps, avant la synthèse qui réunit leurs constats.
_À éviter_ : sous-revue, relecture finale (celle d'avant chaque PR)

**Mise à jour de la factory** :
L'arrivée dans un projet de la nouvelle version de ce que la factory y installe elle-même : les consignes de l'agent, les skills et les réglages de l'agent. Sur un projet « sur accord », elle arrive sur la version principale puis est ramenée dans la préproduction.
_À éviter_ : synchro, synchronisation, nouvelle version (qui désigne aussi celle du tableau de bord)

**Copie des réglages** :
La copie, faite chaque semaine, de ce qui fait marcher la factory sur un projet sans être dans son code : étiquettes, variables, règles de publication du tableau de bord et réglages généraux. Les secrets n'y figurent que par leur nom et l'endroit où les recréer, jamais par leur valeur ; les routines Claude, par la façon de les recréer à la main. Chaque projet garde la sienne chez lui, à part de son code.
_À éviter_ : sauvegarde, backup, export

**Vérification de reconstruction** :
Le contrôle du début de chaque mois qui s'assure que chaque copie des réglages est récente, complète et suffit pour tout reconstruire. Il n'écrit rien dans les projets et ne prévient le propriétaire que s'il manque quelque chose.
_À éviter_ : test de restauration, audit des sauvegardes

**Reconstruction** :
Le geste, lancé à la main, qui recrée d'après la copie des réglages ce qui a disparu d'un projet. Il ajoute seulement ce qui manque, ne remplace jamais une valeur existante et ne touche jamais aux secrets.
_À éviter_ : restauration, restore

**Documents du projet** :
Le glossaire et le registre des décisions d'un projet. L'agent les tient à jour pendant les questions ; un projet qui n'en a pas encore les reçoit une fois, reconstitués à partir de sa fiche produit, de son design, de ses features livrées et des échanges passés, au prochain passage de l'agent. Ils arrivent toujours dans une petite mise à jour de documents que la factory valide seule, après les contrôles allégés d'une modification texte seulement.
_À éviter_ : documentation, docs

**Refus noté** :
Une idée ou un choix que le propriétaire a clairement refusé (il a dit non, ou a abandonné l'idée en disant pourquoi), écrit en une phrase dans le registre des décisions pour ne plus le lui reproposer. Une demande abandonnée sans explication n'en est pas un.
_À éviter_ : idée rejetée, abandon

**Sujet sensible** :
L'un des sujets pour lesquels une demande reçoit une revue de sécurité et une vérification de portée : la connexion, les codes, les comptes, les données personnelles, l'argent, le partage et la suppression de données. Un changement du design ou de la vision du produit n'en est pas un, même s'il fait valider la fiche par le propriétaire.
_À éviter_ : sujet à risque, sujet critique

## Relecture du code

**Problème bloquant** :
Un défaut signalé par le relecteur du code qui doit être corrigé avant que la modification soit proposée au propriétaire : soit il est démontré par une preuve, soit c'est l'un des trois cas qui se constatent à la lecture (un risque de sécurité ou de perte de données dont le scénario est expliqué précisément, un écart avec la spec, une règle écrite du projet ou de la factory qui n'est pas respectée).
_À éviter_ : bug bloquant, point critique, constat

**Preuve d'un problème** :
La commande que le relecteur a lancée et qui fait voir le défaut : un test qui échoue, un petit script qui le reproduit, ou une commande qui affiche le mauvais comportement, donnée avec ce qu'elle a affiché et ce qu'elle aurait dû afficher. Montrer un morceau de code n'en est pas une.
_À éviter_ : démonstration, reproduction, justification

**Simple remarque** :
Ce que le relecteur signale sans preuve, hors des trois cas qui se constatent à la lecture. Elle ne bloque pas, ne compte pas dans les tours de relecture et n'est jamais remontée au propriétaire.
_À éviter_ : suggestion, avertissement, problème mineur

**Tour de relecture** :
Une relecture du code qui a trouvé au moins un problème bloquant, confirmé puis corrigé, après quoi un relecteur neuf repart. Il y en a 3 au plus ; s'il reste alors un problème bloquant, la demande est remontée au propriétaire.
_À éviter_ : aller-retour, itération, boucle

## Contrôles automatiques

**Contrôle instable** :
Un contrôle automatique qui échoue puis passe à la relance alors que rien n'a changé dans la modification : son résultat dépend du moment, pas du code. Il ne bloque pas la demande et ne compte pas comme une tentative de correction.
_À éviter_ : test flaky, test capricieux, faux rouge, échec aléatoire

**Relance d'un contrôle** :
Le second passage, unique, d'un contrôle automatique qui vient d'échouer, sur la même modification et avant tout envoi de l'agent ; c'est elle qui sépare un contrôle instable d'un vrai échec.
_À éviter_ : retry, nouvel essai, tentative (qui désigne une correction par l'agent)

**Panne passagère** :
Un échec des contrôles automatiques qui vient de GitHub, du réseau ou d'une machine absente, et non du code ; la factory réessaie plus tard d'elle-même, sans envoyer l'agent.
_À éviter_ : contrôle instable (qui vient d'un test du projet), erreur réseau, incident

**Mélange** :
La modification d'une demande réunie avec la version du moment du projet, c'est-à-dire avec tout ce qui a été intégré depuis qu'elle a été écrite ; c'est lui que les contrôles automatiques vérifient et qui est intégré.
_À éviter_ : résultat de la fusion, merge, branche à jour

**Passage de contrôles** :
L'ensemble des contrôles automatiques d'une modification menés d'une traite, de la première étape jusqu'à la relance des rouges comprise.
_À éviter_ : run, job, tour de contrôles

**Contrôles rapides** :
La commande d'un projet qui vérifie chaque modification, à la place des types, du style, des tests et de la construction ; sans elle, les scripts npm habituels. Ils ne passent qu'une fois par modification et par version du code : ni après la fusion, ni quand seule une mise à jour de la factory arrive sur une modification déjà verte.
_À éviter_ : CI, pipeline, smoke tests

**Modification texte seulement** :
Une modification qui ne change que des documents rédigés (consignes, fiches, specs, décisions, journal des changements) et leurs images. Sur un projet « sur accord », sa carte ne passe que les tests, avec la ligne « Contrôles allégés : seulement du texte a changé » ; la suite complète reste obligatoire avant la mise en production. Les mots affichés à l'écran et le réglage de la factory du projet n'en font jamais partie, et dans le doute tous les contrôles tournent.
_À éviter_ : modif de doc, changement cosmétique, contrôles partiels

**Suite complète** :
La commande d'un projet qui vérifie tout, sur la version exacte de `main` : avant une mise en production sur accord, ou au bouton « Lancer » du panneau. Rouge, elle ouvre seule une demande urgente « Réparer la suite complète », traitée comme un bug. Sans commande, ce sont tous les contrôles, accessibilité et parcours compris.
_À éviter_ : suite de non-régression, full CI, suite de main

**Contrat de la factory** :
Ce que chaque projet suivi laisse à la factory : il déclare ses commandes (contrôles rapides, suite complète, et « Déployer la version X » s'il se déploie lui-même), ne garde aucun mécanisme à lui qui refait les contrôles, la fusion ou le déploiement, décrit son serveur de production s'il en a un, et tient un CLAUDE.md de 300 lignes au plus. La demande « Se conformer au contrat de la factory », ouverte une seule fois par projet, y ramène un projet existant.
_À éviter_ : mise aux normes, migration, alignement

**Projet sensible** :
Le réglage d'un projet qui touche à l'argent, aux commandes, à des données personnelles ou à des secrets. Il impose la mise en production sur accord, la suite complète verte sur la version exacte avant toute mise en ligne, et la vérification de portée, la revue de sécurité et les tours de relecture pour chaque changement qui touche à l'argent, aux ordres ou aux secrets.
_À éviter_ : projet critique, projet de bourse, mode sécurisé

**Recherche de secrets** :
Le contrôle de la factory qui regarde, dans les lignes qu'une modification ajoute, si une clé, un mot de passe ou un jeton y a été laissé, sur tous les projets. Un secret trouvé bloque la modification : le message donne le fichier et la ligne, jamais le secret lui-même. Une fausse alerte (un faux secret d'exemple) peut être marquée « pas un secret » par l'agent, avec sa raison dans le résumé. L'analyse complète des projets sensibles reste en plus.
_À éviter_ : scan, détection de fuites, gitleaks

**Réservation de la machine** :
Le fait, pour un passage de contrôles qui tourne sur le serveur de dev, de garder ce serveur pour lui seul du début à la fin ; un seul passage la tient à la fois, tous projets confondus. Sur les machines GitHub, rien n'est réservé.
_À éviter_ : verrou, lock, sémaphore

**Attente de la machine** :
L'état d'une modification dont le passage de contrôles n'a pas encore commencé parce qu'un autre tient le serveur de dev. Ce n'est ni un contrôle rouge ni une panne passagère, et ce temps ne compte pas dans la durée maximale des contrôles.
_À éviter_ : file d'attente (qui désigne les demandes en attente d'une place), attente dépassée, timeout

**Pile des contrôles** :
La vue commune à tous les projets, ouverte depuis le menu général et non depuis un projet, qui montre le passage de contrôles qui tient le serveur de dev puis, dans leur ordre de passage, les modifications et suites de branche en attente de la machine. Le propriétaire y change cet ordre ; un déplacement ne vaut que pour le passage qui attend, ne coupe jamais celui en cours, et tout nouveau venu se range à la fin.
_À éviter_ : file d'attente (qui désigne les demandes en attente d'une place), onglet Contrôles, priorité permanente

**Suite de branche** :
Les tests qu'un projet lance lui-même sur une de ses branches (`main`) ou à heure fixe, en dehors de toute modification en cours. Sur le serveur de dev, elle attend son tour : le jour après les modifications qui attendent la machine, la nuit dans l'ordre d'arrivée. Une mise en ligne, un aperçu ou la remise à jour d'un environnement de dev n'en sont pas : ils ne testent rien et n'attendent pas.
_À éviter_ : suite de main, contrôles de branche

**Suite avant mise en ligne** :
La suite de branche dont une mise en ligne attend le résultat vert ; le jour, elle prend son tour au même rang qu'une modification, dans l'ordre d'arrivée, pour que la mise en ligne ne soit pas repoussée à la nuit.
_À éviter_ : suite de déploiement, suite prioritaire

**Nuit** :
La plage horaire, de 22 h à 7 h heure de Paris sauf réglage contraire, pendant laquelle une suite de branche prend la machine à son tour, dans l'ordre d'arrivée, sans laisser passer les modifications.
_À éviter_ : heures creuses

## Vérification de portée

**Vérification de portée** :
La recherche, avant la relecture finale, de ce qu'un changement peut casser en dehors de ce qu'il modifie : les autres endroits qui se servent du code touché, les fichiers et données partagés, les écrans qui affichent la même information, les tâches planifiées qui lisent ce qui a changé. Elle est faite par un agent neuf, qui n'a pas écrit le code, et seulement sur un projet sensible, quand le changement touche à l'argent, aux ordres ou aux secrets.
_À éviter_ : blast radius, analyse d'impact, revue de sécurité (qui cherche les failles, pas les casses)

**Toucher aux ordres** :
Modifier ce qui envoie, modifie ou annule un ordre ou une commande, ou ce qui décide de ce qui est envoyé : les quantités, les prix, le moment, les positions, et les données que ces calculs lisent. Cela se juge sur ce que le changement modifie réellement, pas sur le titre de la demande ; une retouche d'affichage ou de texte n'y touche pas.
_À éviter_ : trading, exécution, passage d'ordres

**Portée vérifiée** :
La ligne du résumé d'une modification qui dit, en français simple, ce qui a été vérifié autour du changement : le fait précis qui le rend sûr, prouvé en faisant tourner le vrai code ou un test, et les autres endroits regardés. Si une casse a été trouvée et corrigée, elle le dit.
_À éviter_ : impact vérifié, périmètre vérifié

**Portée non prouvée** :
La ligne qui remplace « Portée vérifiée » quand le fait qui rend le changement sûr ne peut pas être prouvé sans toucher à du réel (il faudrait, par exemple, envoyer un vrai ordre) : elle dit ce qui reste à regarder, et la modification attend alors l'accord du propriétaire avant de partir vers les contrôles.
_À éviter_ : portée partielle, pas vérifié en vrai (la ligne de l'essai en conditions réelles)

## Erreurs répétées

**Chasse aux erreurs répétées** :
La recherche, dans l'historique récent d'un projet, des erreurs que les agents refont, avec pour chacune une protection au lieu d'une simple note ; elle entretient aussi les Pièges connus. Toutes les 50 demandes livrées, elle est proposée dans les idées à trier et ne démarre qu'au bouton « Garder » du propriétaire ; elle fait aussi partie de chaque review générale.
_À éviter_ : rétrospective, post-mortem, bilan, retro

**Passe de sécurité** :
La relecture de tout un projet sous le seul angle de la sécurité, qui accompagne chaque chasse aux erreurs répétées, review générale comprise. Elle rattrape ce qui a pu passer par une demande jugée non sensible ; ce n'est pas la revue de sécurité, faite sur la seule modification d'une demande sensible.
_À éviter_ : chasse de sécurité, audit de sécurité, contrôle de sécurité

**Trouvaille de sécurité** :
Une faille trouvée par une revue de sécurité ou par une passe de sécurité. Elle entre dans les Pièges connus dès le premier cas, sans attendre de revenir une deuxième fois, avec une protection prouvée sur ce cas.
_À éviter_ : alerte, vulnérabilité, faille connue

**Veille de nuit des failles** :
La vérification, une fois par nuit et pour chaque projet suivi, des bibliothèques réellement livrées dans l'appli qui ont une faille connue élevée ou critique. Elle ne bloque aucune carte ; pour un projet touché, elle ouvre une seule demande « Sécurité : … » qui regroupe ses failles et attend dans les idées à trier, sans être rouverte pour une faille déjà jetée par le propriétaire.
_À éviter_ : audit des dépendances, contrôle des failles, scan de sécurité

**Erreur venue de la factory** :
Une famille d'erreurs trouvée sur un projet mais dont la cause est dans les consignes ou les outils de la factory. Elle ne se corrige pas dans le projet : elle devient une idée à trier dans la factory, avec ses cas passés.
_À éviter_ : leçon pour la factory, bug de la factory

**Famille d'erreurs** :
Une même erreur des agents revenue au moins deux fois dans l'historique récent d'un projet : une correction demandée par la relecture, une remarque du propriétaire sur les captures ou en recette, un bug ouvert après une livraison ou un retour en arrière. Un changement d'avis du propriétaire n'en fait pas partie. Seule exception aux deux fois : une trouvaille de sécurité compte dès la première.
_À éviter_ : catégorie, récidive, pattern

**Cas passé** :
Une modification réelle du projet dans laquelle une erreur d'une famille est apparue ; c'est sur lui qu'une protection est rejouée pour être prouvée.
_À éviter_ : exemple, incident

**Protection** :
Ce qui empêche une famille d'erreurs de revenir, de la plus solide à la moins solide : une structure du code où l'erreur ne peut plus s'écrire, un contrôle automatique dont le message dit quoi faire à la place, un test, et en dernier recours une consigne écrite. Elle n'est livrée que si elle aurait refusé au moins un cas passé.
_À éviter_ : garde-fou, règle (la règle dit ce qu'il faut respecter, la protection la fait respecter)

**Consigne seulement** :
La mention d'une règle des Pièges connus qui n'est tenue que par une consigne écrite, parce qu'elle relève du jugement ; sa preuve est la liste des cas passés qu'elle vise, et chaque chasse aux erreurs répétées regarde si elle peut devenir un contrôle ou un test.
_À éviter_ : règle molle, simple rappel

**Pièges connus** :
La liste courte qu'un projet tient avec les consignes lues par tous les agents : une ligne par règle, avec ce qui la fait respecter et les cas passés qui l'ont fait naître. Une règle en sort quand son erreur ne peut plus arriver, et deux règles qui se contredisent ou font doublon sont réunies. C'est le seul carnet des erreurs d'un projet : il n'y a pas de deuxième liste à côté.
_À éviter_ : carnet de leçons, leçons apprises, liste des règles, bonnes pratiques

## Captures avant/après

**Image avant/après** :
L'image que la factory publie dans une modification pour chaque écran qui a changé, à chaque taille et dans chaque thème : la capture d'avant à gauche, celle d'après à droite. C'est elle que le propriétaire regarde pour valider les captures ; les deux captures dont elle est faite restent telles quelles.
_À éviter_ : comparatif, montage, côte à côte

**Cadre rouge** :
Le contour rouge posé sur une image avant/après autour d'un endroit qui a changé : côté « après » autour de ce qui est apparu ou a été modifié, côté « avant » autour de ce qui a disparu ou a été modifié. Il dit où regarder sans rien masquer.
_À éviter_ : surlignage, encadré, zone de différence

**Contenu décalé** :
Ce qui a seulement changé de place sur un écran, poussé vers le bas ou remonté par un changement situé plus haut, sans avoir changé lui-même. Il ne reçoit pas de cadre rouge.
_À éviter_ : contenu déplacé, glissement

**Écran touché** :
Un écran que la demande modifie ou crée. Un élément commun à plusieurs écrans (l'en-tête, le menu, un bouton présent partout) touche tous les écrans où il apparaît. Seuls les écrans touchés sont capturés avant et après ; un écran qui change sans que la demande le vise n'en fait pas partie.
_À éviter_ : écran concerné, écran impacté, écran modifié

**Petite retouche** :
Un bug d'affichage, ou un changement limité sur un écran existant : un texte, une couleur, un espacement, un élément déplacé, agrandi ou retiré. Elle suit le design validé sans critique design. Un nouvel écran, une refonte ou un nouveau bloc important sur un écran existant (une fenêtre, un panneau, un formulaire) n'en est pas une et garde la critique design. C'est l'agent qui classe la demande à sa première lecture ; le propriétaire peut le corriger en l'écrivant dans la demande.
_À éviter_ : petite demande (qui parle de la taille, pas de l'apparence), correction mineure, ajustement

## Projets publics

**Inconnu** :
Sur un projet public comme sur un projet privé, toute personne qui n'est ni le propriétaire, ni quelqu'un à qui il a donné le droit d'écrire dans le projet, ni un robot de la factory, ni un robot branché. Il peut ouvrir une demande, proposer une modification ou écrire un message, mais rien de ce qu'il écrit ne dirige la factory. Un membre de l'organisation à qui appartient le projet, ou une personne invitée sur le projet, qui n'a que le droit de lire en est un aussi, comme chaque personne de l'entreprise qui peut voir un projet « interne ».
_À éviter_ : tiers, contributeur extérieur, étranger

**Message laissé de côté** :
Le message qu'un inconnu a écrit dans une demande, une modification ou une conversation du propriétaire : son texte n'est jamais remis à l'agent, qui sait seulement qu'un message se trouvait là. Il reste affiché tel quel pour les personnes.
_À éviter_ : message filtré, message masqué, message ignoré

**Robot branché** :
Un robot que le propriétaire a installé sur un projet et qui y écrit des messages, comme son hébergeur qui donne le lien de l'aperçu. Ce n'est ni un inconnu ni un robot de la factory : l'agent lit ses messages comme une information, jamais comme une consigne.
_À éviter_ : bot, intégration, application

**Note de la factory** :
Une indication invisible à l'écran que la factory laisse dans une demande, une modification ou un message pour se souvenir d'où elle en est (une étape passée, une relance prévue, une estimation). Elle ne compte que dans un texte écrit par le propriétaire, par quelqu'un à qui il a donné le droit d'écrire dans le projet, ou par la factory ; celle d'un inconnu est ignorée.
_À éviter_ : marqueur, balise, note technique

**Copie d'une demande** :
La demande que la factory ouvre pour le propriétaire à partir de celle d'un inconnu qu'il veut reprendre : le texte de l'inconnu tel qu'il était à ce moment-là, le message du propriétaire et un lien vers l'originale, qui est alors fermée. C'est dans la copie que la factory travaille, jamais dans l'originale.
_À éviter_ : duplicata, clone, demande recréée

## Surveillance des étapes

**Gardien** :
La ronde de la factory qui repasse sur les cartes d'un projet à chaque réveil régulier : elle rejoue ce qu'un appel GitHub raté a interrompu, relâche les verrous périmés et repère les cartes coincées.
_À éviter_ : surveillant, watchdog, réparateur

**Étape de machines** :
Une étape d'une demande faite par une tâche automatique et non par un agent : les contrôles automatiques, le rapport des contrôles, la vérification de l'aperçu, la vérification du site en ligne, et le lancement d'un agent (pas son travail). Elle ne consomme pas le forfait.
_À éviter_ : étape automatique (tout l'est dans la factory), étape technique

**Carte coincée** :
Une carte qui n'attend pas le propriétaire et qui n'a pas bougé depuis une heure (ni étiquette, ni message de la factory ou du propriétaire, ni signe de vie de l'agent, ni nouvelle version du code). Une carte qui attend le propriétaire n'est jamais coincée, et une tâche qui attend son tour sur le serveur de dev non plus, même des heures. La factory lui fait une réparation automatique ; si rien ne bouge 15 minutes après, la carte passe en rouge sur le panneau avec « Bloquée depuis … » et la raison, et le propriétaire reçoit une seule notification.
_À éviter_ : étape figée, carte gelée, carte perdue

**Notification** :
Le message par lequel le robot de la factory mentionne le propriétaire sur GitHub, qui le prévient alors par e-mail ou sur son téléphone selon ses réglages. Il est écrit sur la carte qui attend sa réponse ou qui est coincée, une seule fois par attente ; pour ce qui ne concerne pas une carte, la factory ouvre une carte.
_À éviter_ : alerte ntfy, alerte téléphone, rappel

**Réparation automatique** :
L'une des trois choses que la factory fait d'elle-même pour une carte coincée : relancer l'agent arrêté là où il en était, refaire la fusion (ou la réponse au dernier message du propriétaire) qui n'a pas abouti, relâcher le verrou périmé d'un agent parti. Une seule par carte et par étape. Le rejeu d'une étape qu'un appel GitHub raté a interrompue n'en est pas une.
_À éviter_ : relance automatique, nouvel essai, guérison

**Réveil régulier** :
Le signal que la factory se donne à elle-même toutes les 5 minutes pour faire passer le gardien sur tous les projets : leur seul réveil en dehors de leurs événements GitHub. Chaque réveil prépare le suivant ; il ne dépend plus du serveur de discussion ni d'une clé à part.
_À éviter_ : cron, battement, ping

**Réveil arrêté** :
L'état du réveil régulier quand il n'a pas tourné depuis plus de 30 minutes. Le tableau de bord le dit dès l'accueil, et la factory prévient le propriétaire une seule fois par arrêt.
_À éviter_ : réveil absent, panne du gardien, clé de réveil expirée

## Tableau de bord

**Liste des projets** :
La colonne toujours ouverte à droite du tableau de bord (en plein écran au toucher du nom du projet sur téléphone) qui range tous les projets par ordre alphabétique et permet d'en ouvrir un.
_À éviter_ : menu déroulant, sélecteur

**Point d'état** :
Le seul point de couleur affiché à côté d'un projet : rouge si une demande est bloquée et attend la réponse du propriétaire, sinon bleu si une carte attend dans « À vous de jouer », sinon gris si une demande est en cours ou en file d'attente ; aucun point sinon.
_À éviter_ : badge, pastille, notification

**Attente d'une autre demande** :
L'état d'une demande qui ne peut avancer qu'une fois une autre demande du même projet intégrée : sa carte reste dans « En file d'attente », affiche « En attente de la n° … » avec un lien vers cette demande, et repart toute seule dès l'intégration, sans rien demander au propriétaire.
_À éviter_ : demande bloquée (bloquée veut dire qu'elle attend le propriétaire), dépendance

**Reprise** :
Le moment où un agent se remet au travail sur une demande après une attente, quelle qu'elle soit : attente d'une autre demande, réponse du propriétaire, file d'attente, pause pour limite du forfait, lancement retenté.
_À éviter_ : relance (une relance est un lancement retenté), redémarrage

**Temps de la carte** :
Le « depuis … » affiché en haut d'une carte du tableau : le temps écoulé depuis que la carte est dans sa situation actuelle. Sur une carte où un agent travaille, il compte depuis la dernière reprise ; sur une carte qui attend, depuis le début de cette attente. Il ne mélange jamais attente et travail.
_À éviter_ : temps passé à l'étape, durée totale, chrono

**Estimation du temps restant** :
La ligne d'une carte où un agent ou une machine travaille qui dit combien de temps il faut encore avant l'étape suivante (« entre 10 et 20 min avant la suite », « environ 5 min avant la suite », « Plus long que prévu · encore environ 15 min »). Le tableau la recalcule lui-même d'après le temps déjà passé et la durée réelle des demandes comparables ; elle ne compte jamais le temps de réponse du propriétaire.
_À éviter_ : ETA, délai, prévision de l'agent, nouvelle estimation en cours

**Valeurs de départ** :
Les durées habituelles de chaque étape, mesurées sur la factory, qu'utilise l'estimation du temps restant tant qu'un projet n'a pas assez de demandes terminées à lui.
_À éviter_ : valeurs par défaut, durées théoriques

**Phase de la construction** :
L'endroit où en est l'agent à l'intérieur de l'étape Construction : plan, écriture, relecture ou captures. Elle s'affiche après le nom de l'étape (« Étape 3/6 · Construction · relecture ») tant que l'agent travaille.
_À éviter_ : sous-étape, étape (une étape est une colonne du parcours), avancement

**Nombre de nouvelles réponses** :
Le petit nombre sombre qui dit combien de réponses de l'agent le propriétaire n'a pas encore eues sous les yeux, sur cet appareil, dans les conversations encore ouvertes d'un projet : affiché sur l'onglet « Agent » du projet ouvert et au bout de la ligne de chaque projet dans la liste des projets. Il ne remplace pas le point d'état, qui parle des demandes : les deux peuvent s'afficher ensemble.
_À éviter_ : compteur de non lus, notification, pastille de message

**Traversée** :
Le trajet d'une demande depuis le moment où elle est prête à être construite jusqu'à la fusion de sa modification, sans le temps où sa carte attendait le propriétaire (captures à valider, recette) ni celui où elle était bloquée (une réponse du propriétaire ou une autre demande attendue) ; l'attente de la machine compte. Le tableau de bord affiche, par projet, la durée moyenne des traversées des 20 dernières demandes livrées, avec l'objectif de moins de 30 minutes, et sous elle un « Détail » replié : la moyenne de chacune de ses quatre étapes (File d'attente, Construction avec la relecture, Contrôles avec l'attente de la machine, Fusion depuis « tout est vert »), la plus longue en premier.
_À éviter_ : chrono, délai de livraison, lead time, temps de cycle

**Bandeau de nouvelle version** :
La ligne discrète affichée sous la barre du haut quand une version plus récente du tableau de bord est en ligne, avec le bouton « Recharger » ; elle reste jusqu'à ce que le propriétaire recharge la page, qui ne se recharge jamais d'elle-même.
_À éviter_ : alerte de mise à jour, notification de version, message de mise à jour

## Réglages généraux

**Réglages généraux** :
La page à part du tableau de bord, ouverte par le bouton du même nom dans la barre du haut, qui regroupe les réglages valables pour tous les projets à la fois (les modèles par rôle, la machine des tâches par défaut). Elle s'oppose à l'onglet Paramètres, propre à chaque projet.
_À éviter_ : paramètres globaux, configuration générale

**Rôle de modèle** :
L'un des deux types de travail auxquels la factory attribue un moteur et un niveau d'effort : « Réfléchir » (le plan d'une grosse demande, la relecture finale, la revue de sécurité, les relectures d'une review générale et de la chasse) et « Exécuter » (le code et les petites tâches : aides au code, captures, recherches, corrections du design). Les cinq rôles d'avant sont repris : « Réfléchir » prend le réglage des plans, sinon celui de la revue ; « Exécuter » celui de l'écriture du code, sinon celui des tâches simples.
_À éviter_ : niveau, palier, léger / intermédiaire / puissant, mode, préréglage

**Famille de modèles** :
Le nom d'une lignée de modèles (Fable, Opus, Sonnet, Haiku) que le propriétaire choisit pour un rôle, et qu'il appelle aussi « moteur » ; c'est toujours sa version la plus récente qui sert.
_À éviter_ : version, modèle précis

## Consommation

**Consommation** :
Ce que les agents de la factory ont utilisé de Claude pour faire leur travail, mesuré à la fin de chaque lancement de l'agent, sur tous les projets. Elle ne compte ni la discussion de l'onglet « Agent » ni les autres usages que le propriétaire fait de Claude.
_À éviter_ : coût, dépense, facture

**Équivalent au tarif public** :
La consommation exprimée en dollars : ce que le même travail aurait coûté sans forfait, au tarif que Claude publie pour chaque moteur et chaque sorte de token. Ce n'est ni une facture ni la façon dont le forfait compte.
_À éviter_ : coût réel, prix, montant facturé

**Type de tâche** :
Sur la page « Consommation », ce à quoi une consommation est rattachée : l'un des deux rôles de modèle, « Réfléchir » ou « Exécuter » ; l'agent qui pilote compte dans « Exécuter », et les mesures d'avant les deux rôles y sont rangées d'après leur ancien rôle. C'est le mot du propriétaire pour les lignes du bloc « Modèles » des réglages généraux.
_À éviter_ : étape, catégorie, poste

**Tâche mesurée** :
Le travail d'un seul agent, du moment où il est lancé à celui où il rend son résultat ; un lancement de l'agent qui pilote en est une aussi. C'est ce que compte la colonne « Tâches » de la page « Consommation ».
_À éviter_ : tâche du plan, étape, passage

**Bloc « Qualité »** :
Sur la page « Consommation », les trois chiffres suivis par projet et par semaine qui disent si les agents font moins d'erreurs qu'avant : le nombre moyen d'allers-retours avec le relecteur par demande, le nombre de bugs ouverts après une livraison, et le nombre de règles des Pièges connus dont l'erreur est revenue.
_À éviter_ : mesures, indicateurs, statistiques, onglet Qualité

**Agent qui pilote** :
L'agent principal d'un lancement : il organise le travail et le confie aux autres agents. Son moteur est celui de la routine sur claude.ai, que la factory ne peut pas changer.
_À éviter_ : agent principal, orchestrateur, chef d'orchestre

**Niveau d'effort** :
Le réglage qui dit à un moteur jusqu'où pousser sa réflexion sur une tâche : faible, moyen, élevé ou très élevé. Plus il est haut, plus la tâche consomme ; le niveau encore au-dessus, le maximum, n'est pas proposé.
_À éviter_ : intensité, puissance, budget de réflexion, xhigh

**Jauge du forfait** :
L'un des deux pourcentages que Claude donne pour la semaine en cours du forfait du propriétaire : « Tous moteurs » et « Fable » (Fable seul). Elles comptent tout ce qu'il fait avec Claude, pas seulement la factory. Claude ne les ouvre à aucun programme officiellement : la factory les obtient par le relevé automatique.
_À éviter_ : quota, compteur, limite (le moment où une jauge est pleine est la limite du forfait atteinte)

**Jauges du haut** :
Les deux petites jauges du forfait, « Tous moteurs » et « Fable », toujours visibles dans la barre du haut du tableau de bord : chacune montre le pourcentage du dernier relevé automatique et la remise à zéro annoncée par Claude. Elles ne dépendent de rien de ce qui est saisi sur la page « Consommation ».
_À éviter_ : quota, compteur, indicateur, widget

**Remise à zéro** :
Le moment de la semaine où une jauge du forfait repart de 0 % ; chaque jauge a la sienne, et celle de Fable peut tomber à un autre moment. Les jauges du haut suivent celle que Claude annonce ; la page « Consommation » garde celle que le propriétaire y a saisie.
_À éviter_ : reset, renouvellement, début de semaine

**Relevé** :
Les pourcentages des deux jauges du forfait, que le propriétaire recopie lui-même sur la page « Consommation » à un moment donné ; c'est sur eux que se fait l'étalonnage.
_À éviter_ : mesure (ce que la factory compte elle-même), saisie, pointage

**Relevé automatique** :
Les pourcentages des deux jauges du forfait et leurs remises à zéro, que la factory demande elle-même à Claude, au plus une fois toutes les 10 minutes et seulement quand un tableau de bord est ouvert. Il alimente les jauges du haut et n'est pas un relevé de la page « Consommation » : il ne sert pas à l'étalonnage.
_À éviter_ : relevé en direct, synchronisation, lecture du quota

**Étalonnage** :
Le calcul de ce que vaut 1 % de chaque jauge du forfait, fait à partir de deux relevés recopiés par le propriétaire, entre lesquels seule la factory a utilisé Claude. Il sert à dire ce que pèse chaque type de tâche sur la semaine du forfait, et reste valable tant que Claude ne change pas les limites du forfait.
_À éviter_ : calibrage, conversion, réglage du forfait

**Usage hors factory** :
Tout ce que le propriétaire fait avec Claude en dehors des lancements de la factory : ses discussions sur claude.ai, ses propres sessions, ses tâches planifiées et, tant qu'elle n'est pas mesurée, la discussion de l'onglet « Agent ».
_À éviter_ : usage personnel, usage externe, autres usages

**Limite du forfait atteinte** :
Le refus de Claude de faire travailler un moteur, ou tous les moteurs, parce que le forfait du propriétaire est plein pour le moment ; Claude annonce en général l'heure où la limite se termine. Un service saturé ou une coupure n'en est pas une : ce sont des échecs passagers, réessayés seuls.
_À éviter_ : quota épuisé, quota dépassé, forfait épuisé

**Pause pour limite du forfait** :
Le temps, entre la limite du forfait atteinte et l'heure annoncée de sa fin (ou la réponse du propriétaire), pendant lequel la factory ne prend plus de nouvelle demande d'elle-même et ne relance aucune tâche, sur tous les projets à la fois.
_À éviter_ : gel, suspension, mise en veille

## Design

**Document de design** :
Le document qui décrit l'allure validée d'un projet : son thème et ses mises en page. Toute interface du projet le suit, et la relecture du design juge les écrans à partir de lui.
_À éviter_ : charte, guide de style, design system

**Thème** :
La partie du document de design qui fixe les couleurs, les polices, les formes, les espacements et les composants de base.
_À éviter_ : skin, habillage

**Mise en page** :
La façon de disposer un type d'écran (page de configuration, tableau de bord, liste, détail…) : disposition générale, sommaire ou navigation, largeur, place des libellés et des explications, volets repliables, et ce qui change sur téléphone. Chacune est décrite en mots dans le document de design, avec la liste des écrans réels qui la suivent.
_À éviter_ : layout, gabarit, template

**Design repris** :
Le document de design qu'un projet copie sur un autre projet du propriétaire, le projet de référence : thème et mises en page à l'identique, au cadrage ou sur sa demande. Le projet suit ensuite les mises en page de la référence sans jamais les modifier avec les siennes. La copie ne reste pas liée à l'original : elle n'est recopiée que sur sa demande.
_À éviter_ : design hérité, design partagé

**Maquette** :
Une image jetable de l'écran tel qu'il serait après une demande, montrée au propriétaire dans la demande avant toute construction, en thème clair et sombre, sur ordinateur et téléphone. Chaque nouvel écran, refonte ou nouveau bloc important a la sienne ; une petite retouche n'en a pas. Quand il y a un vrai choix de présentation, deux ou trois variantes sont proposées, avec celle que l'agent recommande. La réponse du propriétaire (« 1 », « ok ») vaut accord et lance la construction ; tant qu'il n'a pas répondu, rien n'est construit.
_À éviter_ : prototype, mockup, wireframe, aperçu

## Discussion avec l'agent

**Jeton de lecture** :
Le second jeton GitHub que le propriétaire crée depuis l'onglet « Agent » et confie à la discussion avec l'agent, à la place de son jeton complet. Il ne peut que lire les projets : s'il fuyait, il ne permettrait de rien changer, ni sur un projet (fichiers, demandes, tâches automatiques, réglages, secrets, mise en ligne) ni sur le compte.
_À éviter_ : clé lecture seule, clé de lecture, token de chat

**Jeton complet** :
Le jeton GitHub avec lequel le propriétaire se connecte au tableau de bord et qui permet de modifier ses projets ; il ne quitte jamais son navigateur. Chaque appareil a le sien.
_À éviter_ : jeton principal, token du panneau

**Jeton du téléphone** :
Le jeton complet que le propriétaire crée sur GitHub depuis son téléphone, pour ce téléphone seulement. Il a les mêmes droits que celui de l'ordinateur mais dure 90 jours au lieu d'un an, et se supprime sur GitHub sans toucher à l'ordinateur si le téléphone est perdu.
_À éviter_ : jeton mobile, jeton court

**Lien du téléphone** :
Le lien que donnent le code à scanner et le bouton « Copier le lien » de la fenêtre « Sur mon téléphone ». Il ouvre le tableau de bord sur le téléphone et ne contient rien de secret : ni jeton complet, ni jeton de lecture.
_À éviter_ : lien de connexion, lien magique

**Ancien lien** :
Un lien du téléphone copié ou photographié avant ce changement, qui contient encore un jeton. Le tableau de bord ne l'accepte plus : il ne connecte personne.
_À éviter_ : lien périmé, vieux QR code

**Jeton de l'ancien type** :
Un jeton GitHub de la génération précédente (« classic »), dont les droits sont trop larges et trop peu vérifiables pour servir de jeton de lecture ; la discussion n'en accepte aucun.
_À éviter_ : jeton classique, vieux jeton

**Message non envoyé** :
Un message du propriétaire qui n'est pas arrivé jusqu'à l'agent, ou auquel l'agent n'a pas pu répondre : il reste dans la conversation avec la raison de l'échec, et le propriétaire peut le renvoyer tel quel ou le reprendre pour le modifier. Une réponse arrivée mais qui n'a pas pu être enregistrée n'en est pas un : elle ne se renvoie pas, l'agent travaillerait deux fois. Un message que seule la discussion en direct n'a pas pris n'en est pas un non plus : il repart tout seul par le chemin lent, même si le propriétaire a ouvert un autre projet entre-temps.
_À éviter_ : message raté, message en erreur, envoi échoué

**Discussion en direct** :
La façon normale de discuter avec l'agent dans l'onglet « Agent » : la réponse s'écrit sous les yeux du propriétaire en quelques secondes, après un court réveil si le serveur de discussion dormait, avec une ligne qui dit l'étape en cours. Elle demande le jeton de lecture, une fois par appareil.
_À éviter_ : mode serveur, réponse instantanée, chat rapide

**Chemin lent** :
Le secours de la discussion quand la discussion en direct ne répond pas : chaque message lance un agent à neuf, qui répond en une à deux minutes environ. Une conversation passée par là se poursuit au même endroit, toujours par ce chemin ; une nouvelle conversation repart en direct.
_À éviter_ : mode de secours, réponse par l'agent, mode routine

**Conversation terminée** :
Une conversation avec l'agent rangée dans « Terminées », pour une seule de ces deux raisons : le propriétaire a cliqué « Terminer », ou il a créé une demande depuis l'une de ses cartes. Elle dit laquelle, et « Rouvrir » la ramène parmi les conversations ouvertes.
_À éviter_ : conversation fermée, conversation archivée

**Adresse secrète** :
L'adresse du serveur de discussion, dont une longue partie est tirée au hasard et que seuls les appareils du propriétaire connaissent : elle n'est écrite sur aucune page publique ni dans aucun journal public. Un appel à une autre adresse, même à l'ancienne, ne réveille pas le serveur.
_À éviter_ : URL privée, lien secret, code secret, adresse cachée

**Carte « Refaites votre jeton »** :
La carte de l'onglet « Agent » sur un appareil dont le jeton complet ne peut pas encore lire l'adresse secrète. Elle propose le bouton de création du nouveau jeton, déjà rempli ; en attendant, les messages partent par le chemin lent.
_À éviter_ : carte du jeton (qui est celle du jeton de lecture), alerte de jeton, jeton expiré

## Lancement de l'agent

**Relance automatique** :
Le nouvel essai que fait seule la factory quand le lancement de l'agent échoue pour une raison passagère (service de Claude saturé, réseau, limite quotidienne de lancements) : 2 min, puis 10 min, puis toutes les 30 min ; la carte est mise de côté au bout de 3 h sans succès.
_À éviter_ : retry, nouvelle tentative manuelle

**Échec de réglage** :
Un lancement qui échoue pour une raison qui ne passera pas seule (secrets de la routine absents, factory pas installée dans le projet) ; il n'y a pas de relance automatique, le propriétaire est prévenu tout de suite.
_À éviter_ : erreur de config

## Documents d'un projet

**Spec rangée** :
Le document, enregistré dans le projet, qui garde la spec validée d'une feature ou d'un bug telle qu'elle a été livrée ; c'est la trace de ce qui a été décidé à ce moment-là, qu'une demande plus récente ne réécrit pas mais signale par un renvoi.
_À éviter_ : cahier des charges, PRD

**Sommaire des specs** :
La liste, en tête du dossier des specs rangées, de toutes les specs d'un projet (numéro, titre, une phrase, date), tenue à jour à chaque nouvelle spec.
_À éviter_ : index, table des matières
