# Une modification verte est intégrée sans nouveaux contrôles si la cible n'a bougé que dans des fichiers sans effet sur les contrôles

> **Remplacée par 0063** (#790) : les contrôles ne repassent plus quand la branche cible bouge, l'exception n'a donc plus d'objet.

La décision 0043 relançait les contrôles d'une modification verte dès que sa branche cible avait bougé, quoi qu'il ait changé : chaque mise à jour de la factory et chaque petite mise à jour des documents du projet relançait tous les passages de contrôles en attente d'intégration, et faisait perdre des heures aux projets qui ne passent qu'une suite à la fois sur le serveur de dev. Décidé avec le propriétaire (#779) : avant de relancer, la factory regarde ce qui a changé sur la cible depuis le mélange contrôlé ; si seuls des fichiers sans effet sur les contrôles ont changé et que le nouveau mélange se fait sans conflit, la modification est intégrée sur ses contrôles verts. C'est une exception étroite à « rien n'est intégré sans avoir été vérifié dans son mélange exact », valable pour tous les projets et pour la factory elle-même.

Choix faits en connaissance de cause :

- Par défaut, seuls les fichiers que la factory installe elle-même, le glossaire et le registre des décisions sont sans effet ; le reste du dossier des documents, le fichier de consignes du projet et les réglages de la factory du projet relancent toujours, car des tests de projets les lisent. Chaque projet peut élargir la liste, ou en retirer le glossaire et les décisions, dans ses Règles.
- Dans le doute, on contrôle : si la factory ne peut pas lire en entier ce qui a changé, elle relance comme avant.
- Les mises à jour de la factory et des documents ne sont pas retenues pendant des contrôles : les faire attendre une fenêtre calme a été écarté, car sur un projet chargé cette fenêtre peut ne venir qu'au bout de plusieurs heures, et la règle ci-dessus rend l'attente inutile.
- L'ordre d'attente de la machine ne change pas : la première modification arrivée reste la première servie.
