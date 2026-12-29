# 790 · Simplification 2/5 : les contrôles et la mise en production

> Demande [#790](https://github.com/phoibe/factory/issues/790) · 2026-12-11
>
> Modifiée par la demande n° [#904](https://github.com/phoibe/factory/issues/904)
>
> Modifiée par la demande n° [#968](https://github.com/phoibe/factory/issues/968)
>
> Modifiée par la demande n° [#991](https://github.com/phoibe/factory/issues/991)

**En une phrase** : chaque projet déclare ses « contrôles rapides », sa « suite complète » et, s'il le veut, sa commande « déployer », les contrôles ne passent plus qu'une fois par PR, la mise en production n'a plus qu'une branche (main) et deux modes, et un interrupteur « Projet sensible » remplace tout ce qui parlait d'un projet ou d'ordres de bourse en particulier.

### Décisions
- Un projet qui n'a rien déclaré continue exactement comme aujourd'hui (typecheck, lint, test, build par ses scripts npm).
- Les réglages qu'un projet a déjà choisis lui-même ne bougent pas ; seuls les projets qui n'ont rien changé prennent les nouveaux réglages par défaut.
- Le nouveau contrôle « CLAUDE.md de 300 lignes au plus » est allumé par défaut, comme types, style, tests, build et failles connues des dépendances.
- La migration des projets en « Externe » ou avec une preprod se fait une seule fois, automatiquement, au prochain passage de la factory.
- Le signal qu'utilisent aujourd'hui les scripts de déploiement des projets (demande « mise en production » fermée + tag) est gardé jusqu'à l'étape 4.

### Ce qui change
1. **Trois commandes par projet**, réglables dans le panneau : « Contrôles rapides » (chaque PR), « Suite complète » (avant une mise en production ou à la demande), « Déployer la version X » (facultative).
2. **Contrôles par défaut** : allumés — types, style, tests, build, failles connues, CLAUDE.md de 300 lignes au plus ; éteints mais activables — accessibilité, parcours de bout en bout, vérification de l'aperçu, vérification du site après mise en production avec retour arrière, contrôles « en plus ».
3. **Un seul passage de contrôles par PR et par version du code** : plus de second passage sur main après une fusion, plus de passage quand seule une mise à jour des fichiers de la factory arrive sur une PR déjà verte.
4. **Bouton « Suite complète »** sur chaque projet du panneau : il la lance sur la version actuelle de main et affiche vert/rouge, la version et l'heure. Rouge : une demande urgente « Réparer la suite complète » se crée seule, traitée comme un bug.
5. **Mise en production** : une seule branche, main.
   - « Automatique » : chaque fusion part en production, comme aujourd'hui.
   - « Sur mon accord » : le clic « Mise en production » demande un numéro de version, vérifie que la suite complète est verte sur cette version exacte (la relance seulement si besoin), assemble le journal des changements, pose le tag, publie les notes de version, avance la branche `production` si l'hébergeur en déploie une, et lance la commande « Déployer » du projet s'il en a une.
   - La preprod et le mode « Externe » disparaissent : un projet « Externe » passe en « Sur mon accord », une preprod existante est fusionnée une fois dans main puis supprimée.
6. **Interrupteur « Projet sensible »** (argent, ordres, données personnelles, secrets) : il impose « Sur mon accord », exige la suite complète verte avant tout déploiement, applique la passe sécurité de la relecture finale quand le changement touche à l'argent, aux ordres ou aux secrets, met la recherche de secrets et de failles d'images dans la suite complète, et passe le déploiement par la commande du projet (son arrêt d'urgence reste dans le projet). Les consignes communes de l'agent ne nomment plus aucun projet ni les « ordres de bourse ».

**Hors périmètre** (étapes 3 à 5) : réveils, chien de garde, file des machines et ses horaires, runners, nettoyage du code propre aux projets, plafond de taille.

### Comment vérifier
- Tous les tests de la factory sont verts ; ceux des mécanismes retirés partent avec eux.
- La PR donne les lignes ajoutées et retirées, les réglages et étiquettes ajoutés et retirés, et l'effet attendu sur la durée.
- Sur un projet aux suites lourdes, une PR ne joue plus que ses contrôles rapides, et main ne rejoue plus rien après une fusion.
