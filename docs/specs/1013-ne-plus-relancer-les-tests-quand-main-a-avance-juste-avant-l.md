# 1013 · Ne plus relancer les tests quand main a avancé juste avant la PR

> Demande [#1013](https://github.com/phoibe/factory/issues/1013) · 2026-12-30

Je pense que c'est une petite demande : entre 12 et 20 min.

**En une phrase** : quand le projet a avancé juste avant l'ouverture d'une PR, l'agent se met toujours à jour, mais ne relance plus les tests lui-même, car les contrôles de la PR les rejouent sur le mélange.

### Ce que j'ai décidé pour vous
- Aucune question : la demande dit déjà quoi faire, et rien ne change à l'écran.
- Si un projet a désactivé ses contrôles automatiques, l'agent y relance toujours les tests après la mise à jour : sinon, plus rien ne vérifierait le mélange.
- La règle propre à la factory, dans ses « Pièges connus » (tout tester sur la version finale avant de pousser une grosse demande), n'est pas modifiée. Le gain vaut donc surtout pour les projets suivis ; pour les grosses demandes de la factory elle-même, il peut être nul.

### Ce qui change
- **Mise à jour sans conflit** : l'agent ne relance plus les tests. Sa consigne le dit : « les contrôles de la PR rejouent tout sur le mélange ».
- **Mise à jour avec un conflit résolu** : il lance seulement les tests des fichiers touchés par la résolution.
- La même règle vaut quand la factory renvoie l'agent mettre à jour une PR qu'elle n'a pas pu fusionner.
- **Ce qui reste** : la mise à jour avant la PR, la relecture de la fusion, le verrou qui refuse une fusion abîmée, les vérifications de fin de construction et tous les contrôles de la PR.

Contrepartie : si le mélange casse un test, on l'apprend dans les contrôles de la PR, et non plus juste avant de l'ouvrir. L'agent est alors renvoyé corriger, comme aujourd'hui pour tout contrôle rouge.

### Comment vérifier
- Un test automatique vérifie que les deux consignes (la règle générale et l'étape de mise à jour) ne demandent plus de relancer les tests sans conflit, et les limitent aux fichiers touchés après un conflit.
- Les tests existants sur la mise à jour et sur le verrou restent verts.

Ajoute : rien · Retire : la relance des tests après la mise à jour · Durée d'une traversée : 2 à 10 min de moins dans environ une demande sur deux, d'après les mesures de la demande.
