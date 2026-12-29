# 1003 · Bandeau de place du serveur de dev : ne pas rester des heures sur une mesure périmée

> Demande [#1003](https://github.com/phoibe/factory/issues/1003) · 2026-12-29

**En une phrase** : quand la place du serveur de dev change nettement, le serveur fait lui-même mettre à jour le bandeau, qui dit désormais à quelle heure la place a été mesurée.

### Ce que j'ai décidé pour vous

- L'heure affichée est celle de la mesure faite par le serveur, pas celle du contrôle.
- Un changement net qui arrive moins d'un quart d'heure après le dernier lancement n'est pas perdu : le contrôle part dès que le quart d'heure est passé, si l'écart est toujours là.
- Un lancement refusé ou raté n'empêche jamais l'envoi de la place libre ; il est retenté aux relevés suivants, au plus une fois par quart d'heure.
- Les mêmes règles valent quand c'est `/tmp` qui est le plus plein.
- L'heure n'apparaît que dans le bandeau : la ligne « Serveur de dev : en ligne… » des paramètres et les cartes ne changent pas.
- C'est une petite retouche à l'écran : pas de maquette.

### Ce qui change

1. **Le serveur lance le contrôle.** À chaque relevé (toutes les 5 minutes), il compare la place libre à celle du dernier lancement. Il lance le contrôle si l'une de ces conditions est vraie :
   - la place est passée sous 15 % ou sous 5 %, ou remontée à 15 % ou plus ;
   - le serveur était « presque plein » et la place est repassée au-dessus de 10 % ;
   - la place a bougé d'au moins 5 points, dans un sens ou dans l'autre.

   Un seul lancement par quart d'heure au plus. Le bandeau, la carte d'alerte et le passage sur les machines GitHub suivent alors ce contrôle.
2. **Le bandeau donne l'heure**, à l'heure de Paris :
   - « Serveur de dev : 8 % de place libre à 12 h 32. »
   - « Serveur de dev presque plein : 3 % de place libre à 12 h 32. Les tâches passent sur les machines GitHub. »
   - Si l'heure de la mesure n'est pas connue, le bandeau garde sa phrase actuelle, sans heure.
3. **Si le serveur n'a pas le droit de lancer le contrôle**, la commande d'installation le dit, avec ce qu'il faut faire. La documentation du serveur de dev l'explique aussi. La connexion GitHub proposée par la commande d'installation donne normalement ce droit : aucune nouvelle clé à créer.

Ne change pas : le contrôle programmé tous les quarts d'heure reste en filet de sécurité, les seuils sont les mêmes, et il n'y a aucun nouveau réglage. Le bandeau disparaît toujours quand le dernier contrôle a plus de 2 heures : si la place reste basse sans bouger, il peut donc s'effacer, mais la carte d'alerte reste ouverte.

### À faire de votre côté, une fois livré

Relancez une fois la commande d'installation sur le serveur de dev : sans cela, il garde l'ancien relevé et ne lancera pas le contrôle. L'heure dans le bandeau, elle, arrive sans rien faire.

### Comment vérifier

- Quand le bandeau s'affiche, il indique l'heure de la mesure.
- Après un ménage qui fait remonter la place d'au moins 5 points, le bandeau se met à jour ou disparaît en moins d'une demi-heure, au lieu de plusieurs heures.
- Des tests automatiques vérifient chaque seuil, l'écart de 5 points, la limite d'un lancement par quart d'heure et le cas où le lancement est refusé.
