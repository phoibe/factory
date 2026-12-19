# 870 · Sécurité : sur un projet public, les discussions et les captures de l'onglet Agent sont publiques

> Demande [#870](https://github.com/phoibe/factory/issues/870) · 2026-12-19

**En une phrase** : sur un projet public, l'onglet « Agent » affiche une ligne qui prévient que les conversations et les images envoyées sont visibles par tout le monde.

### Ce que j'ai décidé pour vous

- On avertit seulement : les conversations restent rangées dans le projet, sans dépôt privé à part.
- La règle entre dans les « Pièges connus », tenue par un test qui échoue avant la correction et passe après.

### Ce qui change

- Sur un **projet public**, une ligne discrète, toujours visible au-dessus de la zone où l'on écrit dans l'onglet « Agent » : « Projet public : ces conversations et les images envoyées sont visibles par tout le monde. »
- Sur un **projet privé**, rien ne change : la ligne n'apparaît pas.
- La ligne tient sur un téléphone (de 320 à 390 px de large), sans défilement de côté.

### Comment vérifier

1. Ouvrez l'onglet « Agent » d'un projet public : la ligne est au-dessus de la zone où l'on écrit.
2. Ouvrez l'onglet « Agent » d'un projet privé : aucune ligne.
3. Sur téléphone, la ligne reste lisible et entière.
