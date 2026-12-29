# 801 · Simplification 5/5 : les garde-fous de la simplicité

> Demande [#801](https://github.com/phoibe/factory/issues/801) · 2026-12-11
>
> Modifiée par la demande n° [#1009](https://github.com/phoibe/factory/issues/1009)

**En une phrase** : la factory ne peut plus grossir sans votre « ok » — sa taille a un plafond surveillé par un test, chaque modification dit ce qu'elle ajoute et retire, rien de ce qu'elle imagine seule ne démarre sans « Garder », et le tableau affiche le temps moyen d'une traversée.

### Décisions

- **Suites de branche (point 5)** : l'avertissement, le bouton « Demander la correction », la demande d'alignement et leur détection ont déjà été retirés par l'étape 4 (#794), et ce que la carte « contrat » réutilise y a déjà été déplacé. Le passage des suites par la file de la machine reste : il protège le serveur de dev et un piège connu en dépend.
- **Chasse aux erreurs** : elle est proposée dans « Idées à trier » au même rythme qu'avant (toutes les 50 livraisons), au lieu de démarrer seule. La review générale, que vous lancez vous-même, la garde.
- **Plafond** : fixé à la taille de la factory au moment de la fusion de cette demande, ce qu'elle retire étant déduit. Relever le plafond, ajouter un réglage ou un mécanisme : la modification attend votre « ok » au lieu de se fusionner seule.
- **Chrono** : une ligne discrète par projet sur le tableau, du genre « Traversée moyenne : 42 min · objectif < 30 min », calculée sur les 20 dernières demandes livrées ; sans demande livrée, rien n'est affiché.
- **Noms de projets** : le test compare chaque fichier de la factory à des empreintes cachées des noms des projets suivis ; aucun nom n'est écrit en clair.

### Ce qui change

1. Un test compte la taille du moteur (lignes de code, étiquettes, réglages, étapes de l'agent, réparations automatiques) et rougit au-dessus du plafond.
2. Un test vérifie qu'aucun fichier de la factory ne cite un projet suivi.
3. Chaque modification de la factory a une courte section « Ajouts / retraits / effet sur la durée » ; celle qui dépasse le plafond ou ajoute un réglage ou un mécanisme attend votre « ok ».
4. Les idées de l'agent, les failles d'une passe de sécurité et la chasse aux erreurs arrivent dans « Idées à trier » et ne démarrent qu'avec « Garder ». Chaque idée dit en une ligne ce qu'elle ajoute, retire et change à la durée ; une idée qui ajoute un mécanisme sans en retirer un, ou qui vise un projet en particulier, n'est pas proposée. « Se conformer au contrat » et « Réparer la suite complète » restent automatiques.
5. Le tableau affiche, par projet, la durée moyenne d'une traversée (de « prête à construire » à la fusion, sans le temps où la carte vous attendait ; l'attente de la machine compte), avec l'objectif de moins de 30 minutes.

### Comment vérifier

- Sur le tableau, chaque projet qui a livré des demandes affiche sa traversée moyenne et l'objectif.
- La modification de cette demande montre elle-même la section « Ajouts / retraits / effet sur la durée ».
- Une chasse aux erreurs apparaît dans « Idées à trier » au lieu de démarrer seule.
