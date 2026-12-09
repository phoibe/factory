# 711 · Mesures « Qualité » sur la page « Consommation »

> Demande [#711](https://github.com/phoibe/factory/issues/711) · 2026-12-09

Deuxième tranche de #708 : ces chiffres s'appuient sur les notes de fin de demande que #708 met en place.

**En une phrase** : la page « Consommation » reçoit un bloc « Qualité » qui montre, par projet et par semaine, si les agents font moins d'erreurs qu'avant.

### Ce qui a été décidé avec vous
- Un nouveau bloc « Qualité » sur la page « Consommation ». Pas de nouvel onglet.
- Trois chiffres, suivis dans le temps, par projet et par semaine :
  1. le nombre moyen d'allers-retours avec le relecteur par demande ;
  2. le nombre de bugs ouverts après une livraison ;
  3. le nombre de règles des « Pièges connus » dont l'erreur est revenue.
- La durée et le coût d'une demande ne sont pas répétés : ils sont déjà sur cette page.

### Parcours
1. **Page « Consommation »** : sous les blocs existants, un bloc « Qualité ».
2. Dans ce bloc, vous choisissez un projet (ou tous) ; chaque chiffre est montré semaine par semaine, pour voir s'il monte ou s'il baisse.

### Règles et cas limites
- Le choix du projet se fait dans le bloc « Qualité » et ne change que lui : le reste de la page continue de compter tous les projets, comme aujourd'hui.
- Les allers-retours avec le relecteur viennent des notes de fin de demande : les demandes livrées avant ces notes ne sont pas comptées, et le bloc le dit tant qu'il n'a pas assez de semaines à montrer.
- Une semaine sans demande livrée s'affiche vide, pas à zéro.
- Un bug ouvert par une personne extérieure au projet ne compte pas.
- Le bloc suit le design du tableau de bord et se lit aussi sur téléphone.

### Hors périmètre
- Un nouvel onglet, des alertes ou des objectifs chiffrés.
- Les chiffres de coût et de durée, déjà présents.

### Comment vérifier
- La page « Consommation » montre un bloc « Qualité » avec les trois chiffres, par semaine.
- Changer de projet change les chiffres du bloc, et le reste de la page ne bouge pas.
- Un projet sans demande livrée récente affiche un message clair au lieu d'un bloc vide.
- Aucun nouvel onglet n'est apparu.
