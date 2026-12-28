# 905 · Sauvegarde et test de restauration de la factory

> Demande [#905](https://github.com/phoibe/factory/issues/905) · 2026-12-23
>
> Modifiée par la demande n° [#964](https://github.com/phoibe/factory/issues/964)

**En une phrase** : chaque semaine, chaque projet garde chez lui une copie de ses réglages (jamais les secrets) ; chaque mois, la factory vérifie que ces copies suffisent pour tout reconstruire, et un bouton dans GitHub recrée ce qui a disparu.

### Ce que j'ai décidé pour vous
- La copie se fait pendant le passage du lundi qui touche déjà chaque projet, et la vérification pendant la mise à jour du 1er du mois : aucun nouveau passage automatique.
- Une seule copie par projet, remplacée chaque semaine (l'historique de la branche garde les précédentes).
- Si la copie d'un projet échoue une semaine, la vérification du mois le signale ; rien ne bloque la synchro ni les livraisons.
- La demande attendra votre « ok » avant d'être fusionnée, car elle ajoute un mécanisme.

### Ce qui change
- **Copie du lundi** : chaque projet reçoit, sur une branche à part jamais fusionnée, une copie de ses étiquettes, de ses variables (avec leurs valeurs), des règles de l'environnement de publication du tableau de bord et de vos réglages généraux (modèles, mode économe). Les secrets n'y sont que par leur nom et l'endroit où les recréer ; les routines Claude, par la marche à suivre pour les recréer à la main. La copie de la factory elle-même reste dans la factory. La factory ne garde aucune liste des projets.
- **Vérification du 1er du mois** : la factory regarde, sans rien écrire, que chaque copie a moins de deux semaines, qu'elle est complète et qu'elle suffit pour tout reconstruire. Tout va bien : rien. Il manque quelque chose : une seule alerte sur votre téléphone, qui dit quel point manque (sans nommer le projet dans la factory publique).
- **Reconstruction** : un bouton « Run workflow » dans l'onglet Actions de GitHub recrée, d'après la copie, les étiquettes, variables et règles qui ont disparu. Il n'ajoute que ce qui manque, ne remplace jamais une valeur existante et ne touche jamais aux secrets ; à la fin, il liste ce qu'il a recréé et les secrets à remettre à la main. Pas de nouveau bouton dans le tableau de bord.

### Comment vérifier
1. Après le prochain lundi, la branche de copie existe dans un projet et contient ses étiquettes et variables, sans aucune valeur de secret.
2. Supprimez une étiquette de test dans un projet, lancez « Run workflow » : elle revient, et rien d'autre ne change.
3. Une copie trop vieille ou incomplète fait partir une alerte au 1er du mois ; des copies à jour n'en font partir aucune.
