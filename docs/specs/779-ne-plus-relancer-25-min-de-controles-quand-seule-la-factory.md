# 779 · Ne plus relancer 25 min de contrôles quand seule la factory a changé la branche cible

> Demande [#779](https://github.com/phoibe/factory/issues/779) · 2026-12-10
>
> Modifiée par la demande n° [#790](https://github.com/phoibe/factory/issues/790)

**En une phrase** : une modification aux contrôles verts est intégrée sans relancer ses contrôles quand sa branche cible n'a bougé que dans des fichiers sans effet sur les contrôles (mise à jour de la factory, glossaire et décisions, et ce que le projet ajoute dans ses Règles), et quand les contrôles repartent quand même, la demande dit pourquoi.

### Ce que j'ai décidé pour vous

- Si un seul fichier hors de la liste a changé, les contrôles repartent comme aujourd'hui ; si le nouveau mélange n'est pas possible sans conflit, rien ne change non plus (l'agent met la branche à jour, puis les contrôles repartent).
- Les réglages de la factory du projet (ceux qui choisissent quels contrôles tournent) ne sont jamais dans la liste : les changer relance les contrôles.
- Dans le doute, on contrôle : si la factory ne peut pas lire en entier ce qui a changé (panne de GitHub, changement énorme), elle relance comme aujourd'hui.
- Une intégration directe ne fait pas de message en plus : seulement le « C'est fusionné ✅ » habituel.
- L'ordre d'attente de la machine ne change pas (première arrivée, première servie) : une modification sera simplement bien plus rarement renvoyée à la fin.
- Les tests de votre point 5, plus trois : mise à jour de la factory et code dans le même intervalle → relance ; liste illisible → relance ; dossier ajouté par le réglage du projet → intégration directe.
- La même règle vaut pour la factory elle-même.

### Ce qui se passe

**1. Une mise à jour de la factory arrive pendant que des modifications attendent.**
La mise à jour de la factory (consignes de l'agent, skills, réglages de l'agent) arrive tout de suite, comme aujourd'hui, sans attendre que la machine soit libre. Les passages de contrôles en cours continuent. Quand l'un d'eux finit vert, la factory regarde ce qui a changé sur la branche cible depuis le mélange contrôlé : seulement des fichiers de la factory, donc la modification est intégrée sur ce résultat vert. Vous voyez seulement « C'est fusionné ✅ » (ou, sur un projet « sur mon accord », le message habituel qui dit qu'elle attend « Mise en production »). Sur un projet « sur mon accord », la mise à jour qui arrive deux fois (sur la version principale, puis ramenée dans la préproduction) ne relance rien non plus.

**2. Une petite mise à jour de documents (« Glossaire et décisions ») est intégrée pendant des contrôles.**
Même chose : le glossaire et le registre des décisions sont dans la liste par défaut, la modification verte est intégrée sans nouveau passage.

**3. Une autre demande a été intégrée entre-temps.**
Rien ne change sur le fond : les contrôles repartent sur le nouveau mélange. Le message sur la demande nomme la raison, par exemple : « La n° 12 a été intégrée depuis les derniers contrôles : je les relance sur le nouveau mélange avant d'intégrer celle-ci. Rien à faire de votre côté. » Sur la carte du tableau, une ligne courte « Contrôles relancés : la n° 12 est passée » reste affichée jusqu'à la fin de ce passage de contrôles, puis disparaît.

**4. Le réglage du projet, au tableau de bord.**
Dans les « Règles » du projet, une nouvelle case « Fichiers sans effet sur les contrôles » : un dossier ou un fichier par ligne (par exemple `docs/`), vide au départ, qui s'ajoute à la liste de la factory. Juste à côté, une case à cocher « Mes tests lisent le glossaire et les décisions », décochée au départ : cochée, elle retire le glossaire et le registre des décisions de la liste, et leurs changements relancent alors les contrôles. Le réglage s'enregistre comme les autres Règles.

### Règles et cas limites

- **Liste par défaut** (tous les projets) : tout ce que la mise à jour de la factory installe dans un projet (consignes de l'agent, skills, réglages de l'agent), plus le glossaire et le registre des décisions, même rangés dans `docs/`. Le reste de `docs/`, le fichier de consignes du projet (`CLAUDE.md`) et le code n'y sont pas.
- **Intégration directe** seulement si les trois conditions sont réunies : les contrôles de la modification sont verts sur son dernier état ; chaque fichier changé sur la branche cible depuis le mélange contrôlé est dans la liste ; le nouveau mélange se fait sans conflit.
- **Un seul fichier hors liste** dans l'intervalle (même au milieu de fichiers de la factory) : relance, comme aujourd'hui.
- **Les réglages de la factory du projet** ne sont jamais dans la liste, même si une ligne du réglage les vise : une mise à jour de la factory qui change aussi ces réglages relance les contrôles (cas rare), avec la raison « les réglages du projet ont changé ».
- **Une ligne du réglage qui couvrirait tout le projet** (par exemple `/`, `.` ou `*`) n'est pas acceptée : la case le dit, et rien n'est enregistré tant qu'elle reste.
- **Dans le doute, on contrôle** : si la liste des fichiers changés ne peut pas être lue en entier (panne de GitHub, changement trop gros, historique de la branche cible réécrit), les contrôles repartent comme aujourd'hui, avec la raison « je n'ai pas pu lire en entier ce qui a changé ».
- **Raisons dites dans le message**, une ou plusieurs : une autre demande intégrée (« La n° 12 a été intégrée… », ou « Les n° 12 et 15 ont été intégrées… ») ; les réglages du projet ont changé ; une modification faite en dehors de la factory est arrivée ; ce qui a changé n'a pas pu être lu en entier. La ligne de la carte reprend la première raison, en quelques mots (« la n° 12 est passée », « réglages du projet changés », « modification hors factory », « changements illisibles »).
- **Conflit** : comme aujourd'hui, l'agent met la branche à jour, puis les contrôles repartent.
- **L'accord déjà donné** par vous reste valable après une relance, comme aujourd'hui ; une intégration directe ne vous redemande rien non plus.
- **Ordre d'attente** de la machine inchangé : première arrivée, première servie.
- **La factory elle-même** suit la même règle.

### Hors périmètre

- Retenir les mises à jour de la factory ou les documents jusqu'à une fenêtre calme : ce n'est plus utile, ils arrivent tout de suite.
- Exempter `docs/` ou `CLAUDE.md` par défaut : seul le réglage d'un projet peut ajouter `docs/`.
- Changer l'ordre d'attente de la machine ou donner une priorité à une modification relancée.
- Un historique des relances : la trace, ce sont les messages sur les demandes.

### Comment vérifier

1. Sur un projet où une modification est aux contrôles, laissez arriver une mise à jour de la factory : quand les contrôles finissent verts, la modification est intégrée sans nouveau passage, avec seulement le message « C'est fusionné ✅ » habituel.
2. Même chose avec une petite mise à jour « Glossaire et décisions » intégrée pendant les contrôles : intégration directe.
3. Deux demandes aux contrôles en même temps : la seconde affiche « La n° … a été intégrée depuis les derniers contrôles : je les relance… », et sa carte montre « Contrôles relancés : la n° … est passée » jusqu'à la fin de ce passage.
4. Dans les Règles d'un projet, la case « Fichiers sans effet sur les contrôles » et la case à cocher « Mes tests lisent le glossaire et les décisions » apparaissent, vides et décochée au départ ; une ligne `/` est refusée avec un message.
5. Sur téléphone (de 320 à 390 px de large), la nouvelle case des Règles et la ligne « Contrôles relancés : … » de la carte tiennent sans défilement de côté ni texte coupé.
6. Les tests automatiques prouvent : branche cible changée seulement dans les fichiers de la factory → intégration directe ; un seul fichier de code changé → relance comme aujourd'hui ; mise à jour de la factory et code dans le même intervalle → relance ; liste des changements illisible → relance ; dossier ajouté par le réglage du projet → intégration directe ; réglages de la factory du projet changés → relance ; glossaire changé sur un projet qui a coché « Mes tests lisent le glossaire et les décisions » → relance.
