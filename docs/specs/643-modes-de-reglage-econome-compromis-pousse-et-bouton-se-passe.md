# 643 · Modes de réglage Économe / Compromis / Poussé et bouton « Se passer de Fable »

> Demande [#643](https://github.com/phoibe/factory/issues/643) · 2026-11-28

**En une phrase** : dans les Réglages généraux, une liste « Mode » (Économe, Compromis, Poussé) règle d'un coup le moteur et l'effort des cinq rôles, un bouton « Se passer de Fable » remplace Fable par Opus un cran d'effort plus haut, le niveau d'effort « Très élevé » s'ajoute, et la case « Mode économe » devient « Revues allégées ».

### Ce que j'ai décidé pour vous
- La liste « Mode » est en haut du bloc « Modèles », avec Économe, Compromis et Poussé, selon la grille de votre demande.
- Elle affiche « Personnalisé » quand vos réglages ne correspondent à aucun des trois modes, ce qui est le cas aujourd'hui (votre Revue est sur Opus élevé, qui n'est dans aucun mode).
- Le mode n'est pas retenu à part : retoucher un rôle fait passer la liste sur « Personnalisé », et retrouver exactement la grille d'un mode le fait réapparaître.
- Choisir un mode ou cliquer sur « Se passer de Fable » remplit les listes de la page ; rien ne change pour la factory avant « Enregistrer », comme aujourd'hui.
- « Se passer de Fable » est un bouton discret juste sous la liste « Mode », avec sa petite phrase grise « Remplace Fable par Opus, un cran d'effort plus haut ». Il est grisé quand aucun rôle n'est sur Fable.
- Fable faible devient Opus moyen, Fable moyen devient Opus élevé, Fable élevé devient Opus très élevé, et Fable très élevé devient Opus très élevé (on ne monte jamais au maximum).
- Sur la page « Consommation », la liste de filtre s'appelle « Revues allégées » (Tous, Allumé, Éteint), et le niveau « très élevé » s'affiche comme les autres dans la colonne « Moteur · effort ».
- Les réglages de départ d'une nouvelle installation ne changent pas.
- Les règles d'apparence de la page Réglages généraux sont mises à jour pour ces ajouts (elles disent aujourd'hui qu'aucune phrase ne suit la case à cocher).

### Les trois modes

| Rôle | Économe | Compromis | Poussé |
| --- | --- | --- | --- |
| Plans et organisation | Opus · Élevé | Fable · Moyen | Fable · Élevé |
| Écriture du code | Sonnet · Élevé | Opus · Moyen | Opus · Élevé |
| Revue | Opus · Moyen | Fable · Moyen | Fable · Élevé |
| Relectures d'une review générale | Sonnet · Élevé | Opus · Moyen | Opus · Élevé |
| Tâches simples | Haiku · Faible | Sonnet · Faible | Sonnet · Faible |

### Parcours

**1. Choisir un mode.** Dans les Réglages généraux, le bloc « Modèles » commence par une liste « Mode ». Vous choisissez Économe, Compromis ou Poussé : les dix listes des cinq rôles (moteur et effort) prennent aussitôt les valeurs de la grille ci-dessus, et la barre du bas dit « Modifications non enregistrées ». Vous cliquez sur « Enregistrer » : la factory s'en sert dès le lancement suivant. En rouvrant la page, la liste « Mode » affiche le mode choisi.

**2. Retoucher un rôle.** Après un mode, vous pouvez toujours changer le moteur ou l'effort d'un rôle à la main. La liste « Mode » passe alors sur « Personnalisé ». Si vous remettez ce rôle comme dans la grille, le nom du mode réapparaît.

**3. Se passer de Fable.** Juste sous la liste « Mode », le bouton « Se passer de Fable », avec sa petite phrase grise « Remplace Fable par Opus, un cran d'effort plus haut ». Un clic fait passer chaque rôle réglé sur Fable sur Opus, un niveau d'effort au-dessus ; les rôles qui ne sont pas sur Fable ne bougent pas. Vous voyez le résultat tout de suite dans les listes, et la liste « Mode » affiche le mode qui correspond (en général « Personnalisé »). Comme pour un mode, il faut encore « Enregistrer ». Pour revenir à Fable plus tard (par exemple quand votre limite Fable de la semaine repart), vous choisissez à nouveau Compromis ou Poussé, ou vous retouchez un rôle à la main.

**4. Le niveau « Très élevé ».** La liste « Effort » de chacun des cinq rôles propose maintenant Faible, Moyen, Élevé et Très élevé, quel que soit le moteur choisi. Aucun mode ne s'en sert : on n'y arrive que par « Se passer de Fable » ou par votre choix à la main.

**5. La case « Revues allégées ».** La case à cocher qui s'appelait « Mode économe » s'appelle « Revues allégées », avec dessous la petite phrase grise « Petites demandes : relecture finale en effort moyen au plus. 2ᵉ et 3ᵉ relectures limitées aux corrections. ». Elle fait exactement la même chose qu'avant, et reste cochée ou décochée comme vous l'avez laissée.

**6. La page « Consommation ».** La liste de filtre « Mode économe » s'appelle « Revues allégées » (Tous, Allumé, Éteint) et filtre comme avant. Une tâche faite à l'effort très élevé a sa propre ligne, par exemple « Opus · très élevé ».

### Règles et cas limites
- Choisir un mode ne touche jamais à la case « Revues allégées » ni à la machine des tâches : seulement au moteur et à l'effort des cinq rôles.
- « Personnalisé » n'est pas un choix : il s'affiche seulement quand vos réglages ne correspondent à aucun mode. Choisir un mode quand la liste affiche « Personnalisé » remplace les cinq rôles par la grille du mode.
- La liste « Mode » regarde toujours les listes telles qu'elles sont sur la page, enregistrées ou non.
- Avec le mode Économe (aucun rôle sur Fable), le bouton « Se passer de Fable » est grisé. Il l'est aussi quand les réglages n'ont pas pu être lus, comme les autres listes de la page.
- Avec le mode Poussé, « Se passer de Fable » donne : Plans et organisation et Revue sur Opus très élevé, le reste inchangé. Avec Compromis : Plans et organisation et Revue sur Opus élevé, le reste inchangé.
- Cliquer une deuxième fois sur « Se passer de Fable » ne fait rien de plus : plus aucun rôle n'est sur Fable, le bouton est grisé.
- Le maximum d'effort reste écarté : il n'apparaît dans aucune liste et le bouton n'y mène jamais.
- Les consignes de la factory interdisaient jusqu'ici aux agents les deux niveaux au-dessus d'« Élevé ». Cette règle évolue : « Très élevé » est permis quand vous l'avez choisi pour un rôle, le maximum reste interdit.
- La case « Revues allégées » garde son plafond : sur une petite demande, la relecture finale passe en effort moyen au plus, même si la Revue est réglée sur « Très élevé ».
- Les réglages déjà enregistrés sont gardés tels quels à la livraison ; rien ne bascule tout seul sur un mode.
- Sur téléphone, la liste « Mode » prend toute la largeur comme les autres listes, avec le bouton et sa phrase grise juste dessous.

### Hors périmètre
- Un interrupteur qui ferait tourner Opus à la place de Fable sans changer les réglages affichés (décidé : un bouton qui change les réglages une fois).
- Le niveau d'effort maximum.
- Des modes réglés projet par projet, ou des modes que vous créeriez vous-même.
- Faire allumer ou éteindre la case « Revues allégées » par un mode.
- Changer ce que fait la case « Revues allégées » : seul son nom change, et la petite phrase s'ajoute.
- Le moteur de l'agent qui pilote, qui se règle toujours dans la routine sur claude.ai.
- Le message qui vous prévient quand la limite du forfait est atteinte : il reste tel quel.

### Comment vérifier (sur la preview)
1. Ouvrez les Réglages généraux : le bloc « Modèles » commence par la liste « Mode » ; avec vos réglages actuels, elle affiche « Personnalisé ».
2. Choisissez « Économe » : les cinq rôles prennent les valeurs de la colonne Économe du tableau ci-dessus, la barre du bas dit « Modifications non enregistrées ». Enregistrez, rechargez la page : les réglages sont conservés et la liste affiche « Économe ».
3. Changez l'effort d'un rôle : la liste passe sur « Personnalisé ». Remettez-le comme avant : « Économe » réapparaît.
4. Toujours sur Économe, le bouton « Se passer de Fable » est grisé.
5. Choisissez « Poussé », puis cliquez sur « Se passer de Fable » : Plans et organisation et Revue passent sur Opus · Très élevé, les trois autres rôles ne bougent pas, la liste affiche « Personnalisé » et le bouton devient grisé.
6. Choisissez « Compromis », puis cliquez sur « Se passer de Fable » : Plans et organisation et Revue passent sur Opus · Élevé.
7. Ouvrez la liste « Effort » de n'importe quel rôle : elle propose Faible, Moyen, Élevé et Très élevé, et rien au-delà.
8. La case s'appelle « Revues allégées », avec sa petite phrase grise dessous ; cochez-la ou décochez-la, puis choisissez un mode : la case ne bouge pas.
9. Sur la page « Consommation », la troisième liste s'appelle « Revues allégées » (Tous, Allumé, Éteint) et filtre les lignes comme avant.
10. Après la livraison, réglez un rôle sur « Très élevé », enregistrez et laissez passer un lancement qui l'utilise : sur la page « Consommation », une ligne « · très élevé » apparaît pour ce rôle.
11. Sur téléphone, la page tient sur une colonne, la liste « Mode » est pleine largeur, avec le bouton et sa phrase juste dessous.
