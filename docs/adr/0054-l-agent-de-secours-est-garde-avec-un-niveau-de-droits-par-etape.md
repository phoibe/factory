# L'agent de secours est gardé, avec un niveau de droits par étape

L'agent de secours (un projet réglé pour faire travailler l'agent sur « GitHub Actions » plutôt que sur le Cloud Claude) recevait les mêmes droits larges à toutes les étapes, plus un droit de prouver son identité auprès de services extérieurs : une simple réponse dans l'onglet « Agent » avait autant de pouvoir qu'une construction (trouvaille de la passe de sécurité #732, demande #735). Décidé avec le propriétaire : l'agent de secours est gardé, et chaque étape y reçoit un seul des trois niveaux de droits, Répondre, Préparer ou Construire, choisi par la factory d'après l'étape. Le droit de prouver son identité est retiré ; les messages de l'agent de secours sont donc signés par le robot de la factory plutôt que par Claude.

## Options écartées

- Retirer le choix « GitHub Actions » des réglages : c'était le plus sûr (plus rien à protéger), mais le propriétaire perdait sa solution de secours quand le Cloud Claude est indisponible.
- Laisser l'agent obtenir un droit de plus quand une étape bute sur une limite : un refus visible vaut mieux qu'un contournement.

## Conséquences

- Une étape qui bute sur une limite s'arrête et le dit sur la carte ; un droit de plus pour une étape passe par une nouvelle demande.
- Une étape que la factory ne sait pas classer reçoit le niveau le plus bas, Répondre.
- Au niveau Répondre, l'agent n'a aucun droit d'écrire sur GitHub, pas même une étiquette (une seule suffirait à lancer une construction) : il écrit sa réponse dans un fichier, que la factory poste elle-même sur la carte.
- Rien ne change pour le Cloud Claude, dont les droits ne se règlent pas au même endroit.
