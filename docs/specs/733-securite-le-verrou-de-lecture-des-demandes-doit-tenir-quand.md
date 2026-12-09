# 733 · Sécurité : le verrou de lecture des demandes doit tenir quand une routine sert plusieurs projets

> Demande [#733](https://github.com/phoibe/factory/issues/733) · 2026-12-09

**En une phrase** : la protection qui empêche l'agent de lire les messages des inconnus dans une demande doit s'appliquer aussi quand une seule routine sert plusieurs projets, et plus seulement quand chaque projet a sa propre routine.

### Ce qui se passe aujourd'hui

- Sur un projet public, n'importe qui peut écrire un message dans une de vos demandes et y cacher une consigne pour tromper l'agent. Depuis la demande #565, l'agent ne lit donc les messages que par un seul chemin, qui laisse de côté ceux des inconnus. Une protection automatique lui refuse tout autre chemin.
- Cette protection automatique est rangée dans le dossier de chaque projet. Quand chaque projet a sa propre routine (ce que l'installation met en place aujourd'hui), l'agent démarre dans le dossier du projet et la protection s'applique.
- Quand une même routine sert plusieurs projets, l'agent démarre dans un dossier au-dessus des projets : la protection n'est pas chargée du tout. Il ne reste que la consigne écrite, qui dit à l'agent de passer par le bon chemin. Rien ne l'arrête s'il passe à côté, par erreur ou parce qu'un texte l'y pousse.

### Ce qui change

- La protection s'applique dans tous les modes de lancement : une routine par projet, ou une routine pour plusieurs projets.
- Dans les deux cas, le refus est le même qu'aujourd'hui : l'agent ne peut lire les messages d'une demande ou d'une modification que par le chemin qui écarte les inconnus, sans limite et sans exception.
- Rien ne change à l'écran, ni dans votre façon de travailler avec la factory.

### Règles

- La protection ne dépend plus du dossier dans lequel l'agent démarre.
- Si, dans un mode de lancement, la protection ne peut pas être mise en place, l'agent s'arrête et vous le dit sur la demande, au lieu de travailler sans elle.
- Les projets déjà installés reçoivent la correction à leur prochaine mise à jour par la factory, sans rien avoir à refaire de votre côté.
- Aucun contrôle ni test existant n'est retiré ou affaibli.

### Hors périmètre

- Les autres protections de l'agent (par exemple celle qui refuse d'ouvrir une modification tant qu'une étape manque) : si la même correction les fait aussi s'appliquer quand une routine sert plusieurs projets, tant mieux, mais ce n'est pas demandé ici.
- La règle elle-même (quels messages sont laissés de côté) ne change pas.
- La façon de créer les routines ne change pas : une routine par projet reste la voie normale.

### Critères d'acceptation

- Un test rejoue le cas d'une routine qui sert plusieurs projets : l'agent tente de lire les messages d'une demande par un autre chemin, et la lecture est refusée.
- Ce test échoue sur le code d'avant la correction et réussit sur le code corrigé ; le résumé de la modification le montre.
- Avec une routine par projet, le refus fonctionne comme avant (les tests existants restent verts).
- La règle est ajoutée à la liste « Pièges connus », à la fin du fichier de consignes du projet, avec sa protection prouvée : ce test, qui refuse le code d'avant la correction et accepte le code corrigé, et la demande #733 comme cas.
- Le résumé de la modification dit ce qui a été essayé en conditions réelles.
