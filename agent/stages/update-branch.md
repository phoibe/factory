# Étape : mise à jour de la branche (la factory n'a pas pu fusionner la PR)

1. `git fetch origin {{base}} && git merge origin/{{base}}` (pas de rebase). Résous les conflits en gardant les deux comportements ; un doute
   fonctionnel : une phrase, `factory:blocked` sur l'issue, termine. Conflit dans `docs/specs/README.md` : garde une version puis
   `node .factory/scripts/specs.mjs index`. Relis (deux parents, `git diff origin/{{base}}...HEAD --stat`) comme le dit AGENT.md : verrou au push.
2. Sans conflit, ne relance aucun test : les contrôles de la PR rejouent tout sur le mélange. Conflit résolu, seulement les tests des fichiers touchés
   par la résolution. Projet marqué « contrôles automatiques ❌ » : relance les tests dans les deux cas. Push, puis sur la PR : retire
   `factory:fixing`, ajoute `factory:checks`. Puis termine le run comme le dit AGENT.md : en dernier, retire `factory:running` de l'issue et de la PR.
