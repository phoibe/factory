# 1005 · Serveur de dev : un runner qui ne passe pas au logiciel partagé bloque la mise en ligne

> Demande [#1005](https://github.com/phoibe/factory/issues/1005) · 2026-12-29

**En une phrase** : un runner qui n'arrive pas à passer au logiciel partagé garde son propre logiciel et n'empêche plus la commande d'aller jusqu'au bout, mise en ligne comprise.

### Ce que j'ai décidé pour vous

- **Un runner qui a échoué n'est retenté que lorsqu'une nouvelle version du logiciel des runners sort.** D'ici là, chaque lancement rappelle en une ligne qu'il garde son propre logiciel, sans l'arrêter ni attendre.
- **Le runner remis comme avant mais toujours hors ligne** n'arrête pas non plus la commande : elle continue et le signale clairement à la fin, avec le lien vers les réglages du projet.
- **Un échec n'arrête pas les autres passages** : les runners suivants sont quand même traités.
- **Les arrêts de sécurité restent** : une erreur inattendue pendant le déplacement des fichiers d'un runner, ou une copie partagée qu'une tâche pourrait modifier, arrête toujours la commande.
- Pas de nouvelle option à taper : la commande reste la même.

### Ce qui change

1. **Le refus de GitHub.** Je cherche pourquoi un runner déjà enregistré est refusé après son passage. Première piste, pas encore prouvée : le runner lit ses réglages migrés, un second fichier que la commande ne prend pas en compte aujourd'hui. Si la cause est trouvée, je la corrige.
2. **Si la cause ne peut pas être prouvée d'ici** (je n'ai pas accès à votre serveur), je le dirai dans la PR, et le point 3 s'applique.
3. **Un runner qui ne revient pas en ligne** est remis comme avant, noté, et laissé sur son propre logiciel.
4. **La suite continue** : vérifications, préparation de la mise en ligne (clés, accès à la production), puis essai à blanc.
5. L'aide du serveur de dev explique ce nouveau comportement.

### Comment vérifier

- Relancez `factory.sh mise-en-ligne <projet>` sur le serveur : la commande va jusqu'à l'essai à blanc, même si un runner ne passe pas au logiciel partagé.
- Si un runner n'a pas pu passer, il est de nouveau en ligne avec son propre logiciel et la commande le nomme.
- Relancez-la une seconde fois : ce runner n'est ni arrêté ni retenté.

Les tests automatiques rejoueront ces cas sur un faux serveur ; seul un vrai lancement chez vous confirmera que GitHub accepte le runner.

Ajoute : une note par runner qui n'a pas pu passer · Retire : l'arrêt de la commande sur ce rangement facultatif · Durée d'une traversée : inchangée.
