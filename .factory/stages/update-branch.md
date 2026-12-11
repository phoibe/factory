# Étape : mise à jour de la branche (la factory n'a pas pu fusionner la PR)

1. La branche est en retard ou en conflit avec `main` : `git fetch origin main && git merge origin/main` (pas de rebase).
   Résous les conflits en gardant les deux comportements ; un doute fonctionnel : une phrase simple, `factory:blocked` sur l'issue,
   termine. Un conflit dans `docs/specs/README.md` : garde une version puis `node .factory/scripts/specs.mjs index`.
2. Relis le résultat : `git log -1 --format=%P` montre deux parents, `git diff origin/main...HEAD --stat` ne montre que des fichiers
   de la demande, sans ligne de `main` disparue (sinon le verrou refuse le push). Vérifications locales, push.
3. Labels de la PR : retire `factory:fixing`, ajoute `factory:checks`.
Puis termine le run comme le dit AGENT.md : en dernier, retire `factory:running` de l'issue et de la PR.
