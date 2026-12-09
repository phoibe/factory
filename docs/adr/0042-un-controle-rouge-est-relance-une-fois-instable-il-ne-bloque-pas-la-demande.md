# Un contrôle rouge est relancé une fois ; instable, il ne bloque pas la demande

Jusqu'ici un contrôle rouge partait tout de suite en correction : un test qui échoue une fois sur dix envoyait l'agent « corriger » un code juste et lui coûtait une tentative (incident Pulsar Wheel, v0.21.0). Décidé avec le propriétaire (#706) : un contrôle rouge est relancé une seule fois avant tout envoi de l'agent ; s'il passe, il est déclaré instable, la demande continue sans tentative comptée, un message le dit et une demande de correction s'ouvre toute seule pour le rendre fiable. Contrepartie acceptée : un vrai échec est constaté quelques minutes plus tard.

Choix faits en connaissance de cause :

- Laisser passer un contrôle instable plutôt que bloquer la demande : le défaut est dans le test, pas dans la modification, et il est suivi par sa propre demande.
- Une seule demande de correction ouverte par contrôle instable et par projet ; les fois suivantes s'ajoutent à cette demande au lieu d'en ouvrir d'autres.
- Pas d'écran d'historique des tests rouges pour l'instant : la trace, ce sont les messages « instable » et la demande de correction.
- La relance ne s'applique ni aux pannes passagères (déjà réessayées à part), ni à un contrôle arrêté par la durée maximale.
- La factory ne surveille pas les tests qu'un projet en mise en ligne externe rejoue lui-même après l'intégration : ce serait une autre demande.
