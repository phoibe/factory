# Les contrôles portent sur le mélange, et repartent si la version a bougé avant l'intégration

> **Remplacée en partie par 0063** (#790) : les contrôles ne repartent plus quand la version a bougé ; ils passent une fois par modification et par version du code.

Les contrôles automatiques étaient lancés sur la modification telle qu'elle avait été écrite : deux demandes menées en même temps pouvaient être vertes chacune de son côté et casser le projet une fois réunies, sans que rien ne le voie avant l'intégration. Décidé avec le propriétaire (#706) : les contrôles vérifient le mélange (la modification réunie avec la version du moment), et si une autre modification a été intégrée entre des contrôles verts et le moment d'intégrer, ils repartent sur le nouveau mélange d'abord. Rien n'est intégré sans avoir été vérifié dans son mélange exact.

Choix faits en connaissance de cause :

- Contrepartie acceptée : quand plusieurs demandes arrivent en même temps, certaines attendent un tour de contrôles de plus. C'est l'inverse de l'économie cherchée par la décision 0041 ; la sûreté passe avant ici.
- Les contrôles ne repartent qu'au moment d'intégrer, pas à chaque fois que la version bouge : une demande qui attend la recette du propriétaire ne consomme rien.
- L'accord déjà donné par le propriétaire reste valable après ce tour de plus : il n'est pas redemandé.
- Rien n'est rejoué au clic sur « Mise en production » d'un projet sur accord : chaque modification en attente a déjà été vérifiée dans son mélange en y entrant.
