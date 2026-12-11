# 770 · Estimations de temps recalculées en continu, sans fourchette fantaisiste ni « nouvelle estimation en cours » qui n'arrive jamais

> Demande [#770](https://github.com/phoibe/factory/issues/770) · 2026-12-10

**En une phrase** : le tableau tient lui-même à jour le temps restant de chaque carte où un agent ou une machine travaille, avec une fourchette plus serrée qui se resserre vers la fin, un vrai chiffre après un dépassement, la phase où en est l'agent pendant la construction, et des valeurs de départ qui collent aux durées réellement mesurées.

### Ce que j'ai décidé pour vous

- Les valeurs de départ deviennent les durées mesurées, arrondies : construction environ 25 min pour une demande moyenne (environ 12 min pour une petite, 45 min pour une grande), round de questions 2 min, spec 1 min, captures 9 min, contrôles automatiques 5 min. Elles ne servent que tant qu'un projet n'a pas assez d'historique à lui.
- Le tableau garde en mémoire les 50 dernières demandes terminées de chaque projet, quel que soit leur âge, au lieu des deux ou trois derniers jours.
- Une review générale, une chasse aux erreurs répétées, une amélioration UI ou une fiche stack n'est comparée qu'aux travaux du même genre, jamais aux fonctionnalités.
- L'agent annonce toujours la taille et une première fourchette au début. Il n'en republie une que si la taille change (par exemple une petite demande qui s'avère plus grosse). La consigne de republier une estimation en cours de route est retirée.
- La ligne « Ensuite ~X de travail des agents » des cartes qui vous attendent utilise ces mêmes durées mesurées.
- Après un dépassement, s'il n'y a pas assez de demandes passées aussi longues pour comparer, le chiffre vaut le quart du temps déjà passé, jamais moins de 5 min.
- Une phase signalée par quelqu'un d'autre que l'agent de la factory (un inconnu sur un projet public) est ignorée, comme toutes les notes de la factory.
- Cela vaut pour tous les projets, la factory comprise.

### Ce que vous voyez sur le tableau

**1. Une carte où un agent ou une machine travaille.** Sous le titre, la ligne de temps dit combien il reste avant l'étape suivante, par exemple « Entre 15 et 25 min avant la suite ». Ce chiffre est recalculé à chaque rafraîchissement du tableau, à partir du temps déjà passé à l'étape et de la durée réelle des demandes comparables (même taille, même étape). Il baisse normalement au fil du travail, mais il peut aussi remonter si le travail traîne. Cela vaut pour les questions, la spec, la construction, les captures et les contrôles automatiques.

**2. La fourchette se resserre.** Le haut de la fourchette ne dépasse jamais le double du bas. Sa largeur suit les écarts réellement observés sur les demandes passées, et elle rétrécit à mesure que le travail avance. Sous 10 min restantes, la carte n'affiche plus qu'un seul chiffre : « Environ 5 min avant la suite ».

**3. Pendant la construction, la phase de l'agent.** L'agent signale au tableau où il en est : plan, écriture, relecture ou captures. La ligne d'étape l'affiche : « Étape 3/6 · Construction · relecture ». Le tableau s'en sert aussi pour l'estimation : une construction déjà en relecture est presque finie, le chiffre baisse en conséquence. Une petite demande, qui n'a pas de plan, commence directement à « écriture ».

**4. Le travail dépasse la fourchette.** La carte affiche « Plus long que prévu · encore environ 15 min ». Ce chiffre vient des demandes passées qui avaient déjà duré aussi longtemps : le temps qu'il leur a encore fallu pour finir. Il ne descend jamais sous 5 min et il est recalculé comme les autres, donc il bouge si le retard continue. Le message « nouvelle estimation en cours » disparaît pour de bon.

**5. Une carte qui vous attend.** La ligne « Ensuite ~X de travail des agents » additionne les durées mesurées des étapes qui restent après votre réponse. Votre propre temps de réponse n'est jamais deviné.

### Règles et cas limites

- **Projet neuf ou presque** : tant qu'il n'y a pas au moins deux demandes terminées comparables, le tableau part des valeurs de départ ci-dessus, avec la même règle du haut au plus double du bas.
- **La fourchette de l'agent** : elle sert de point de départ au début de la construction, rabotée par l'historique quand celui-ci est plus court, comme aujourd'hui. Ensuite, c'est le tableau seul qui tient le chiffre.
- **Agent qui ne signale aucune phase** (ancienne version d'un projet pas encore mise à jour, agent de secours) : la ligne d'étape reste « Étape 3/6 · Construction » et l'estimation se fait sur le temps déjà passé seulement.
- **La phase ne s'affiche que pendant que l'agent travaille** sur la construction. Une carte qui attend une réponse, ou qui est dans une autre étape, n'en montre pas.
- **Relance automatique** : une carte relancée d'elle-même garde sa ligne « Relancée automatiquement à … (essai 2 sur 3) », jamais « Plus long que prévu ».
- **Contrôles qui attendent le serveur de dev** : la ligne d'attente actuelle ne change pas ; ce temps d'attente ne compte pas comme du travail.
- **Genres de travail** : fonctionnalités et bugs sont comparés par taille et par étape ; une review générale, une chasse aux erreurs répétées, une amélioration UI ou une fiche stack ne sont comparées qu'à leur propre genre.
- **Sur téléphone** (de 320 à 390 px de large) : « Plus long que prévu · encore environ 1 h 10 » et « Étape 3/6 · Construction · relecture » tiennent sans défilement de côté ; s'ils sont trop longs, ils passent à la ligne au lieu d'être coupés.

### Hors périmètre

- Estimer votre temps de réponse, ou le temps passé en file d'attente avant qu'une place se libère.
- Le temps affiché sur une carte « Mise en production ».
- Le « depuis … » en haut des cartes, qui ne change pas.
- Une estimation de la durée totale d'une demande, de la première question à la mise en ligne.
- Des alertes sur le téléphone en cas de retard.

### Critères d'acceptation

1. Sur une carte en construction, la ligne de temps baisse au fil des minutes sans que l'agent publie de nouveau message.
2. Une construction qui dure plus longtemps que le haut de sa fourchette affiche « Plus long que prévu · encore environ … min », avec un chiffre d'au moins 5 min, et plus jamais « nouvelle estimation en cours ».
3. Aucune fourchette affichée n'a un haut plus du double de son bas (par exemple « entre 20 et 40 min », jamais « entre 20 et 50 min »).
4. Quand il reste moins de 10 min, la carte dit « Environ … min avant la suite », avec un seul chiffre.
5. Pendant une construction, la ligne d'étape montre la phase (« Construction · plan », puis « · écriture », « · relecture », « · captures »), et l'estimation baisse nettement quand la phase passe à « relecture ».
6. Sur un projet sans historique, une demande moyenne en construction annonce une durée autour de 25 min, un round de questions autour de 2 min, des contrôles autour de 5 min.
7. Sur une carte qui vous attend, « Ensuite ~X de travail des agents » donne un total cohérent avec ces durées (par exemple, sur un projet sans historique, une spec à valider d'une demande moyenne : environ 40 min, captures et contrôles compris).
8. Une review générale en cours n'affiche pas les durées des fonctionnalités : son estimation ne vient que des reviews passées (ou de sa propre fourchette).
9. Sur téléphone, de 320 à 390 px de large, la ligne de temps et la ligne d'étape s'affichent en entier, sans défilement de côté.
