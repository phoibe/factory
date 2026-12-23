# Contrôles allégés pour une modification texte seulement, sur les projets « sur accord » seulement

Décidé avec le propriétaire (#907) pour accélérer la factory sans baisser la fiabilité : une modification qui ne change que des documents rédigés et leurs images ne passe sur sa carte que les tests, sans types, construction, accessibilité ni parcours ; tout le reste garde les contrôles d'aujourd'hui, et la suite complète reste obligatoire avant chaque mise en production.

Choix faits en connaissance de cause :

- Deux catégories seulement, « texte seulement » et « tout le reste » : les mots affichés à l'écran restent du code, car un mot plus long peut casser l'écran d'un téléphone.
- L'allègement ne vaut que pour les projets en mise en production « sur accord », où la suite complète tourne avant la mise en ligne. Sur un projet automatique, la fusion est la mise en production : alléger la carte y aurait retiré le garde-fou, et faire tourner la suite complète après la fusion aurait annulé le gain. La factory elle-même, automatique, n'en profite donc pas tant qu'elle n'est pas passée « sur accord » (une autre décision).
- Mécanisme retiré en échange : les documents du projet (glossaire et décisions) perdent leur chemin à part, fusionné sans aucun contrôle, et suivent la règle « texte seulement ».
- Aucun réglage n'est ajouté au panneau.
