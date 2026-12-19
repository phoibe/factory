# 877 · Consommation : un mois de plus de 1 Mo compte pour zéro

> Demande [#877](https://github.com/phoibe/factory/issues/877) · 2026-12-19

**En une phrase** : sur la page « Consommation », un mois dont le fichier dépasse 1 Mo est lu en entier par l'autre chemin de GitHub, au lieu de compter pour zéro sans rien dire.

### Ce que j'ai décidé pour vous
- Je lis d'abord le fichier comme aujourd'hui ; seulement s'il est trop gros, je le relis par l'autre chemin de GitHub (celui qui sert déjà aux conversations), qui accepte des fichiers bien plus gros.
- Si même cette seconde lecture échoue, le mois ne compte plus pour zéro en silence : la page affiche le message qui existe déjà, « Les chiffres de … n'ont pas pu être lus. », pour le projet concerné.
- Rien d'autre ne change à l'écran : pas de nouveau texte, pas de nouvelle mise en page.

### Ce qui change
- Les chiffres d'un mois très chargé (beaucoup de lancements) comptent enfin dans les totaux et les jauges.
- Un mois illisible est signalé au lieu d'être pris pour un mois vide.

### Comment vérifier
- Les tests simulent un mois de plus de 1 Mo : ses lancements apparaissent dans les chiffres de la page.
- Les tests simulent une seconde lecture qui échoue : le projet est signalé « n'ont pas pu être lus », et ses mois ne comptent pas pour zéro.
