# 831 · Review générale : noter chaque suggestion, rejeter automatiquement celles qui n'en valent pas la peine, et retrier celles d'un projet suivi

> Demande [#831](https://github.com/phoibe/factory/issues/831) · 2026-12-15

**En une phrase** : la review générale note chaque suggestion (pertinence, coût, apport) et écarte d'elle-même celles qui n'en valent pas la peine, en les listant dans son résumé ; les suggestions déjà produites sont retriées de la même façon.

### Ce que j'ai décidé pour vous
- Chaque suggestion porte un apport écrit, chiffré quand c'est possible ; sans apport, elle est écartée d'office.
- Les suggestions écartées ne deviennent pas des demandes ; elles sont listées dans le résumé de la review avec leur note et leur raison.
- Celles qui restent vont dans « Idées à trier » comme aujourd'hui : rien ne démarre sans votre bouton « Garder ».

### Ce qui change
- **La note** : chaque suggestion qui deviendrait une demande reçoit une note de 1 à 25 (probabilité × gravité pour un risque, fréquence × effet pour un bug, fréquence de la gêne × temps perdu pour la maintenance, chacun de 1 à 5) et un coût de 1 à 5 (de « quelques lignes » à « gros chantier »).
- **Le seuil, fixe** (pas un réglage du panneau) : gardée seulement si la note vaut au moins 6 **et** au moins 3 fois le coût. Exception : une faille qui touche à l'argent, aux secrets ou aux données d'une autre personne n'est jamais écartée automatiquement.
- **Ce qui est trié** : seulement les suggestions qui deviendraient des demandes ; les petites corrections faites directement dans la modification restent faites.
- **Le résumé de la review** affiche deux listes : les suggestions gardées (note, coût, apport) et les écartées (note, raison).
- **Le retri des suggestions existantes** : pendant la construction, elles sont notées avec le même calcul ; le tableau complet est dans le résumé de la modification, sans nommer le projet.

### Comment vérifier
- Lancez une review générale sur un projet : son résumé montre les suggestions gardées et écartées, chacune avec sa note et sa raison, et seules les gardées apparaissent dans « Idées à trier ».

Effet sur la factory : une règle de plus dans les consignes de la review générale, sans réglage, étiquette ni mécanisme nouveau ; moins de demandes ouvertes par une review, donc moins à trier.
