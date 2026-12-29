# 993 · Téléphone : plusieurs avertissements ne cachent plus « À vous de jouer »

> Demande [#993](https://github.com/phoibe/factory/issues/993) · 2026-12-29

**En une phrase** : sur téléphone, un seul avertissement orange reste affiché au-dessus du projet, et les autres se replient derrière une ligne « 2 autres avertissements ».

### Ce que j'ai décidé pour vous
- L'ordre actuel ne change pas : projet non vu par le serveur de dev, place libre du serveur, réveil arrêté, mise en ligne pas prête. Le premier présent reste affiché en entier, avec son bouton.
- La ligne est repliée à chaque ouverture du tableau de bord ; un appui montre les autres avertissements, un second les replie.
- Une fois dépliée, elle le reste tant que vous êtes sur la page, même si un avertissement arrive ou disparaît.
- C'est une petite retouche : pas de maquette ni de critique design.

### Ce qui change
- **Un seul avertissement** : rien ne change, aucune ligne en plus.
- **Deux ou plus, sur téléphone** : le premier, puis la ligne « 1 autre avertissement » ou « 2 autres avertissements », avec une petite flèche qui montre qu'elle s'ouvre.
- **Un avertissement disparaît** : le nombre se met à jour. Si c'est le premier, le suivant prend sa place.
- **Sur ordinateur** : rien ne change, tous les avertissements restent affichés.

### Comment vérifier
1. Sur téléphone, avec trois avertissements à la fois : un seul est affiché, suivi de « 2 autres avertissements », et le début de « À vous de jouer » est visible sans faire défiler.
2. Un appui sur la ligne montre les deux autres, et leurs boutons fonctionnent. Un nouvel appui les replie.
3. Avec un seul avertissement, la ligne n'apparaît pas.
4. De 320 à 390 px de large, rien n'est coupé et rien ne défile de côté.
5. Sur ordinateur, les trois avertissements sont affichés comme avant.
