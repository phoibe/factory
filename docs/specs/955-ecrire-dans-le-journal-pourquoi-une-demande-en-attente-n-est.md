# 955 · Écrire dans le journal pourquoi une demande en attente n'est pas prise

> Demande [#955](https://github.com/phoibe/factory/issues/955) · 2026-12-27

**En une phrase** : à chaque lecture de la file, le journal de la factory dit en une ligne courte pourquoi une demande en attente n'est pas prise.

### Ce que j'ai décidé pour vous
- Rien ne change à l'écran ni dans le choix des demandes : la factory prend les mêmes, dans le même ordre. Elle explique seulement ce qu'elle ne prend pas.
- « Le journal » est celui des exécutions de la factory dans GitHub Actions, celui que vous avez lu pour la demande n° 954. Aucun message n'est ajouté sur les cartes.
- Quand toutes les places sont occupées, la ligne donne les numéros des cartes qui les occupent, sans lister toutes les demandes qui attendent : cela évite des lectures GitHub en plus.
- Les cartes déjà en cours (questions, spec, construction) ne sont pas des demandes en attente : elles n'apparaissent que si elles occupent une place.
- Une demande écartée pour plusieurs raisons n'en affiche qu'une, la première rencontrée.
- Rien à ajouter au glossaire ni aux décisions.

### Ce qui change
1. **Places toutes occupées** : une ligne donne les numéros des cartes qui les occupent, en distinguant celles en construction et celles qui attendent votre réponse (questions ou spec).
2. **Place libre, mais demande écartée** : une ligne donne son numéro et la raison, parmi une liste fixe : idée à trier, « Garder » posé par quelqu'un qui n'en a pas le droit, auteur extérieur, étiquette qui l'exclut (nommée), modification déjà ouverte, limite des questions en attente, plus de place après les demandes prises avant elle.
3. **Prise automatique éteinte** : une ligne le dit aussi, au lieu d'un arrêt silencieux.
4. Ces lignes ne contiennent que des numéros et des raisons fixes : jamais un titre, un nom de personne ou un nom de projet.

### Comment vérifier
- Un test : une demande proposée par l'agent, puis gardée par vous, avec une place libre, est lancée au réveil suivant.
- Un test : la même demande, toutes les places occupées, n'est pas lancée, et le journal donne les numéros des cartes qui les occupent.
- Un test : chaque raison d'écarter une demande est écrite avec son numéro, et aucun titre n'apparaît dans le journal.

### Hors de cette demande
L'arrêt du réveil régulier, l'autre défaut vu dans la n° 954, n'est pas traité ici.

Ajoute : des lignes de journal et leurs tests · Retire : les arrêts silencieux de la prise automatique · Durée d'une traversée : inchangée.
