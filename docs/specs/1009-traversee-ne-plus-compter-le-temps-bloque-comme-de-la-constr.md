# 1009 · Traversée : ne plus compter le temps « Bloqué » comme de la construction

> Demande [#1009](https://github.com/phoibe/factory/issues/1009) · 2026-12-29

**En une phrase** : la durée « Traversée » du tableau de bord ne compte plus le temps où une carte est « Bloqué », comme elle ne compte déjà plus les captures à valider ni la recette.

### Ce que j'ai décidé pour vous
- Tout le temps passé en « Bloqué » est retiré, quelle qu'en soit la raison. Cela comprend une carte qui attend la fusion d'une autre demande : elle porte la même étiquette, et personne n'y travaille pendant ce temps.
- Dès que l'agent repart, le temps compte de nouveau : la factory retire « Bloqué » au moment de la reprise. Si la carte attend alors une place, ce temps va dans « File d'attente », comme aujourd'hui.
- Les demandes déjà enregistrées gardent leur durée. Seule exception : celles enregistrées avant le « Détail » par étape (demande n° 903), que la factory relit déjà dans leur historique pour les découper ; leur durée est alors recalculée avec la nouvelle règle. La moyenne affichée se corrigera donc peu à peu, au fil des 20 prochaines livraisons de chaque projet.

### Ce qui change
- Pour chaque nouvelle demande livrée, le temps « Bloqué » n'est compté ni dans la traversée, ni dans aucune des quatre étapes du « Détail » (File d'attente, Construction, Contrôles, Fusion).
- Si deux attentes se chevauchent (par exemple « Bloqué » et captures à valider), le temps n'est retiré qu'une fois.
- Rien ne bouge à l'écran, à part les durées elles-mêmes.

### Comment vérifier
- Un test automatique rejoue une demande restée bloquée toute une nuit : seules les minutes de travail et d'attente de la machine sont comptées, et la somme des quatre étapes donne toujours la traversée.
- Sur le tableau de bord, la prochaine demande livrée après un blocage ne fait plus grimper la moyenne.

Ajoute : rien (aucun réglage, aucun mécanisme) · Retire : une attente comptée à tort comme de la construction · Durée d'une traversée : inchangée, seule la mesure devient juste.
