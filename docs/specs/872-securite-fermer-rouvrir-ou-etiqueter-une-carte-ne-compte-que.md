# 872 · Sécurité : fermer, rouvrir ou étiqueter une carte ne compte que venant de quelqu'un qui peut écrire

> Demande [#872](https://github.com/phoibe/factory/issues/872) · 2026-12-19

**En une phrase** : sur un projet d'organisation, une personne qui ne peut que lire ou trier peut toujours fermer, rouvrir ou étiqueter une carte, mais la factory n'en tient plus compte, comme pour une personne extérieure au projet.

### Ce que j'ai décidé pour vous
- La règle est celle déjà en place pour les étiquettes qui débloquent une étape : ne comptent que vous, les robots de la factory et les personnes que GitHub autorise à écrire dans le projet.
- Une carte fermée ou rouverte par une telle personne ne fait rien bouger : pas de place libérée, pas de reprise, pas de nouveau lancement.
- Une étiquette d'étape (« en cours », « spec à valider »…) posée ou retirée par elle n'est pas prise pour une étape réelle de la carte.
- Si GitHub ne répond pas quand la factory vérifie les droits, personne n'est cru : l'étape est rejouée au passage suivant.
- La règle rejoint la liste des pièges connus, avec un test qui échoue avant la correction et passe après.

### Ce qui change
Rien pour vous à l'écran ni dans l'usage : vos gestes, ceux de la factory et ceux de votre équipe qui peut écrire comptent comme avant. Seuls ceux des personnes qui ne peuvent que lire ou trier sont ignorés.

### Comment vérifier
- Un test reproduit une carte fermée, rouverte, puis étiquetée « en cours » par une personne qui ne peut que trier : la factory ne bouge pas.
- Les mêmes gestes faits par vous ou par un membre qui peut écrire font avancer la carte comme aujourd'hui.
