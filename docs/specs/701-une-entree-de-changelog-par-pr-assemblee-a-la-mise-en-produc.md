# 701 · Une entrée de CHANGELOG par PR, assemblée à la mise en production

> Demande [#701](https://github.com/phoibe/factory/issues/701) · 2026-12-08

**En une phrase** : dans un projet au CHANGELOG versionné, chaque demande écrit son entrée dans un petit fichier à elle au lieu de toucher au CHANGELOG, et la factory rassemble ces fichiers dans la section de la version à la « Mise en production », pour que les modifications ne se mettent plus en conflit les unes les autres.

### Ce que j'ai décidé pour vous

Vos trois réponses :
- **Automatique** : tout projet qui a un CHANGELOG avec une section « Non publié » passe au nouveau fonctionnement dès la mise à jour de la factory, sans rien activer projet par projet.
- **Pulsar Wheel et Novae** : une fois cette feature livrée, j'ouvre une demande de suivi sur chacun des deux projets pour aligner leurs règles (et leurs contrôles éventuels sur le CHANGELOG). D'ici là, ils continuent comme aujourd'hui.
- **Regroupement** : les entrées qui portent le même sous-titre (« Ajouté », « Modifié », « Corrigé »…) sont réunies sous ce sous-titre, écrit une seule fois, dans l'ordre des numéros de demande. Le texte d'une entrée n'est jamais modifié.

Et ce que j'avais annoncé :
- le fichier porte le numéro de la demande (`changelog.d/701.md`, dans un dossier `changelog.d` à côté du CHANGELOG) ; si une demande donne lieu à plusieurs modifications, elles complètent le même fichier ;
- ce qui est déjà écrit dans « Non publié » est gardé tel quel et sort dans la même version, avant les entrées venues des petits fichiers ;
- une modification déjà ouverte, ou un agent qui écrit encore directement dans le CHANGELOG, n'est pas bloqué : son entrée sort normalement ;
- une mise en production avec numéro de version est acceptée dès qu'il y a au moins une entrée, dans « Non publié » ou dans un petit fichier ; s'il n'y a rien nulle part, elle est refusée comme aujourd'hui ;
- une mise en production sans numéro de version ne touche à rien : les petits fichiers attendent la prochaine version ;
- si la mise en production est refusée (mauvais numéro, par exemple), aucun fichier n'est retiré ;
- entre deux versions, les nouveautés à venir se lisent dans le dossier `changelog.d` et non plus dans le CHANGELOG ; une fois la version sortie, tout est dans le CHANGELOG et dans les notes de la release, comme aujourd'hui ;
- la règle du projet qui dit quand une entrée est nécessaire ne change pas : seul l'endroit où on l'écrit change.

Un point que j'ai précisé en écrivant la spec :
- la consigne ne s'applique qu'aux projets où c'est la factory qui sort les versions, c'est-à-dire ceux réglés sur « Mise en production sur accord » (c'est là que la fenêtre demande un numéro de version). Dans un projet au CHANGELOG versionné mais réglé autrement, personne ne rassemblerait les petits fichiers : les agents y écrivent donc comme aujourd'hui.

### Parcours

**1. Pendant la construction d'une demande.** Dans un projet concerné, quand une modification mérite une entrée de CHANGELOG, l'agent ne touche plus au CHANGELOG : il écrit l'entrée dans le fichier de la demande, avec le même sous-titre et le même texte qu'il aurait mis dans « Non publié ». Deux demandes n'écrivent donc jamais dans le même fichier : fusionner l'une ne met plus l'autre en conflit, et elle n'a plus à être mise à jour ni à rejouer sa suite de tests pour cette seule raison.

**2. La fenêtre « Mise en production ».** Rien ne change à l'écran : la liste des modifications, le champ « Numéro de version », le rappel « Dernière version : … ». Seule la vérification change : le numéro est accepté dès qu'il y a quelque chose à publier, dans « Non publié » ou dans un petit fichier. S'il n'y a rien nulle part, le message d'erreur le dit (« rien à publier »), comme aujourd'hui.

**3. La mise en production elle-même.** Au moment où la factory transforme « Non publié » en section de la version (« [1.4.0] - date »), elle y range, en une seule fois :
- d'abord ce qui était déjà écrit dans « Non publié », sans y toucher ;
- puis les entrées des petits fichiers, regroupées par sous-titre et rangées par numéro de demande. Si un sous-titre existe déjà dans ce qui venait de « Non publié », les entrées des fichiers se placent à sa suite, sous ce même sous-titre.

Dans la même opération, les petits fichiers rassemblés sont retirés, et « Non publié » redevient vide. Les notes de la release GitHub reprennent la section complète de la version, comme aujourd'hui : elles contiennent donc aussi les entrées venues des fichiers. Le message de fin de mise en production ne change pas.

**4. Après la livraison de cette feature.** J'ouvre une demande sur Pulsar Wheel et une sur Novae : « Écrire les entrées du CHANGELOG dans un fichier par demande ». Chacune aligne les règles du projet, et ses contrôles s'il en a qui vérifient que le CHANGELOG a été modifié. Elles suivent le parcours habituel.

### Règles et cas limites

- **Rien n'est perdu.** Chaque ligne écrite dans un petit fichier se retrouve dans la section de la version. Une entrée écrite sans sous-titre est gardée telle quelle, placée avant les sous-titres. Un fichier n'est retiré que si son contenu a été rangé dans le CHANGELOG, dans la même opération.
- **Ordre des sous-titres** : ceux déjà présents dans « Non publié » gardent leur ordre ; les nouveaux viennent ensuite, dans l'ordre où ils apparaissent en parcourant les demandes par numéro.
- **Fichier qui ne porte pas un numéro** (un nom libre) : il est rassemblé aussi, après les fichiers numérotés, par ordre alphabétique. Ce qui n'est pas une entrée dans le dossier (un fichier d'explication, par exemple) n'est ni rassemblé ni retiré.
- **Projet sans aucun petit fichier** : exactement le comportement d'aujourd'hui.
- **Mise en production refusée** (numéro invalide, pas supérieur à la dernière version, version déjà sortie, rien à publier) : ni le CHANGELOG ni les petits fichiers ne sont touchés.
- **Mise en production relancée après un premier essai interrompu** : la version n'est pas découpée une seconde fois, et aucune entrée n'apparaît en double.
- **Seules comptent les modifications qui partent** : les petits fichiers pris en compte sont ceux des modifications en attente au moment de la mise en production. Une modification fusionnée juste après garde son fichier pour la version suivante.
- **Une demande livrée en plusieurs fois, sur deux versions** : son fichier est rassemblé et retiré à la première ; la suite recrée le fichier, qui sortira dans la version suivante.
- **Règles du projet** : elles passent toujours avant les consignes de la factory. Tant qu'un projet demande d'écrire dans le CHANGELOG, ses agents le font, et tout sort normalement.
- **La factory elle-même** n'a pas de CHANGELOG versionné : rien ne change pour elle.

### Hors périmètre

- Modifier les règles ou les contrôles de Pulsar Wheel et de Novae : ce sont les deux demandes de suivi.
- Déplacer dans des petits fichiers ce qui est déjà écrit dans « Non publié ».
- Un écran pour lire les nouveautés à venir, ou un changement d'apparence de la fenêtre « Mise en production ».
- Deviner le numéro de version : il reste toujours donné par vous.
- Rassembler les petits fichiers dans un projet qui n'est pas réglé sur « Mise en production sur accord ».

### Critères d'acceptation

La factory n'a pas de CHANGELOG versionné : ces points sont prouvés par les essais automatiques de la factory, puis se vérifient en vrai sur Pulsar Wheel une fois sa demande de suivi livrée.

1. Dans un projet avec trois petits fichiers (demandes 12 et 20 sous « Ajouté », demande 15 sous « Corrigé ») et une ligne déjà dans « Non publié », la mise en production en version 1.4.0 donne une section « [1.4.0] » avec la ligne de « Non publié » d'abord, puis un seul « Ajouté » (l'entrée de la 12, puis celle de la 20) et un seul « Corrigé » (celle de la 15) ; le dossier `changelog.d` ne contient plus ces trois fichiers ; « Non publié » est vide.
2. Les notes de la release GitHub de cette version contiennent les mêmes entrées.
3. Avec « Non publié » vide et un seul petit fichier, la fenêtre accepte le numéro de version et la mise en production se fait.
4. Avec « Non publié » vide et aucun petit fichier, la fenêtre refuse le numéro (« rien à publier »).
5. Avec un numéro refusé (par exemple inférieur à la dernière version), les petits fichiers sont toujours là.
6. Une mise en production sans numéro de version laisse le CHANGELOG et les petits fichiers intacts.
7. Un projet sans aucun petit fichier se comporte exactement comme avant.
8. Les consignes données aux agents disent, pour un projet concerné, d'écrire l'entrée dans le fichier de la demande et de ne pas toucher au CHANGELOG ; elles rappellent que les règles du projet passent avant.
9. Après la livraison, une demande de suivi existe sur Pulsar Wheel et une sur Novae.
