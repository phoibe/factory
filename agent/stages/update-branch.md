# Étape : mise à jour de la branche

La factory n'a pas pu fusionner la PR : la branche est en retard ou en conflit avec `{{base}}`.

1. Récupère la branche de la PR, puis `git fetch origin {{base}} && git merge origin/{{base}}` (pas de rebase).
2. Résous les conflits en gardant le comportement des deux côtés ; en cas de doute fonctionnel, explique
   le choix au propriétaire en une phrase simple, mets `factory:blocked` sur l'issue et termine.
   Un conflit dans `docs/specs/README.md` (le sommaire des specs) ne se résout pas à la main : garde l'une ou l'autre
   version, puis lance `node .factory/scripts/specs.mjs index`, qui le reconstruit à partir des specs des deux côtés.
3. Relis le résultat avant de pousser : `git log -1 --format=%P` montre deux parents (une vraie fusion, pas une copie
   à la main), et `git diff origin/{{base}}...HEAD --stat` ne montre que des fichiers de la demande, sans ligne de
   `{{base}}` disparue (règle « Toujours à jour avec `{{base}}` » d'AGENT.md). Sinon le verrou refuse le push.
4. Vérifications locales (`typecheck`, `lint`, `test`, `build`), push.
5. Labels de la PR : retire `factory:fixing`, ajoute `factory:checks`.
6. Puis termine le run comme le dit AGENT.md : en dernier, retire `factory:running` de l'issue et de la PR (issue #674 : un run qui l'oublie laisse la carte « Un agent travaille » alors qu'elle attend le propriétaire).
