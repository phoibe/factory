# 714 · Tableau : la carte d'une modification nomme aussi sa demande

> Demande [#714](https://github.com/phoibe/factory/issues/714) · 2026-12-09

Pas de questions : la demande était claire.

**En une phrase** : sur le tableau, la première ligne de la carte d'une modification donne aussi le numéro de la demande qu'elle livre, pour qu'on retrouve une demande par son numéro.

### Ce que j'ai décidé pour vous

- Le texte suit votre exemple, dans cet ordre : « Bug · modification #625 · demande #622 ».
- C'est vrai dans toutes les colonnes du tableau où la carte d'une modification apparaît (en cours, contrôles, à vous de jouer, en attente).
- Si une modification livre plusieurs demandes, la carte nomme la première, celle dont elle porte déjà le titre.
- Le reste de la carte ne bouge pas : même titre, même lien au clic, mêmes boutons.
- Sur un écran étroit, la ligne reste entière : elle passe à la ligne plutôt que d'être coupée.

### Ce qui change

- La carte d'une modification qui livre une demande affiche « <type> · modification #<numéro> · demande #<numéro de la demande> » au lieu de « <type> · modification #<numéro> ».
- La carte d'une modification qui ne livre aucune demande reste comme aujourd'hui : « <type> · modification #<numéro> ».
- La carte d'une demande (sans modification ouverte) reste comme aujourd'hui, avec sa taille : « Bug · petite demande #12 ».

### Comment vérifier

1. Ouvrez le tableau d'un projet où une demande a déjà sa modification ouverte : la première ligne de la carte montre les deux numéros, par exemple « Bug · modification #625 · demande #622 ».
2. Cherchez une demande par son numéro dans la page (recherche du navigateur sur « #622 ») : vous tombez sur sa carte.
3. Regardez la carte d'une demande qui n'a pas encore de modification : sa première ligne n'a pas changé.
4. Sur téléphone, la première ligne d'une carte de modification se lit en entier, sans texte coupé.
