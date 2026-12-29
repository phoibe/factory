# 994 · Tableau : lire moins souvent GitHub quand des modifications attendent la mise en production

> Demande [#994](https://github.com/phoibe/factory/issues/994) · 2026-12-29

**En une phrase** : sur un projet « sur mon accord », le tableau ne prépare plus l'aide de la fenêtre « Mise en production » à chaque mise à jour, mais seulement quand c'est utile.

### Ce que j'ai décidé pour vous
- Aucune question : l'écran garde la même apparence, et la demande dit déjà quoi faire.
- Le nombre affiché sur le bouton « Mise en production » continue de se mettre à jour au même rythme qu'aujourd'hui.
- La vérification faite quand vous cliquez sur « Confirmer » reste entière : le numéro de version est toujours contrôlé sur l'état du projet à cet instant.
- Une précision sur le gain : GitHub ne décompte pas une lecture dont la réponse n'a pas changé. Le gain sûr est donc un tableau qui se met à jour avec moins d'allers-retours ; l'économie sur la limite horaire est plus petite que ne le laissait penser la demande.

### Ce qui change
- Le journal des changements et les dernières mises en production ne sont relus que dans deux cas : la liste des modifications en attente a changé (ou vous venez d'ouvrir le projet), ou vous ouvrez la fenêtre « Mise en production ».
- La fenêtre s'ouvre tout de suite avec ce qui est déjà connu ; la dernière version et le numéro proposé se corrigent sur place si la lecture apporte du nouveau, sans toucher à ce que vous avez commencé à écrire.
- Si une lecture échoue, elle est retentée à la mise à jour suivante du tableau.
- Si vous changez de projet pendant une lecture, sa réponse n'apparaît jamais dans l'autre projet.

### Comment vérifier
- Tableau ouvert, modifications en attente inchangées : plusieurs mises à jour passent sans relire le journal des changements ni les mises en production.
- Une modification de plus en attente : une seule nouvelle lecture, et le bouton affiche le bon nombre.
- Journal des changements modifié entre-temps : à l'ouverture de la fenêtre, la dernière version affichée est la bonne.
- Une version préparée mais jamais mise en ligne est toujours proposée à la reprise.

Ajoute : rien · Retire : des lectures répétées · Durée d'une traversée : inchangée.
