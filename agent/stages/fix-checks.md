# Étape : correction des contrôles automatiques

Les contrôles automatiques ont échoué sur la PR.

1. Lis l'échec : `gh run view <checksRun> --log-failed` (`checksRun` du payload ; lien aussi dans le dernier commentaire
   `factory-checks-failed`, lu avec `node .factory/scripts/thread.mjs <n>`). Second passage « (relance) » rouge : vrai échec, pas instable.
   **Mélange** : les contrôles ont tourné sur le mélange de la PR avec `{{base}}` ; pour reproduire, d'abord
   `git fetch origin {{base}} && git merge origin/{{base}}`. **Preview cassée** (`preview` et `previewProblem` dans le payload) : ouvre-la (skill
   `webapp-testing` s'il est installé) et trouve la cause ; un réglage que seul le propriétaire peut faire chez l'hébergeur : explique
   le clic exact sur la PR, `factory:blocked` sur l'issue, et termine. **« Pas de package.json »** : ajoute le branchement de l'étape 4
   de `stages/stack.md`. **« contrôle supplémentaire du projet »** (`extraChecks`) : corrige le code qu'il signale, jamais sa commande
   ni `factory.config.json`. **« Recherche de secrets »** : vrai secret retiré du code ; faux : `factory-not-a-secret` sur sa ligne, raison dans la PR.
   Un contrôle qui sort en 75 ne tourne que sur la machine du projet : ne change jamais ce code de sortie.
2. Reproduis l'échec localement, corrige la cause (jamais en désactivant un test ou un contrôle), vérifie, push. **Test fragile**
   (il attendait une ancienne phrase ou un délai trop court) : réécris ce test selon la règle « Tests robustes » (étape 4 de
   `.factory/stages/build.md`) au lieu de recopier la nouvelle phrase ou d'allonger le délai.
3. Labels de la PR : retire `factory:fixing`, ajoute `factory:checks`. Pas besoin de commenter si tout s'est bien passé.

Puis termine le run comme le dit AGENT.md : en dernier, retire `factory:running` de l'issue et de la PR.
