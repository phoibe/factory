# Étape : correction des contrôles automatiques

Les contrôles automatiques ont échoué sur la PR.

1. Le payload contient `checksRun`, l'identifiant du run en échec : `gh run view <checksRun> --log-failed`.
   (Le dernier commentaire `factory-checks-failed` de la PR contient aussi le lien : `node .factory/scripts/thread.mjs <n>`.)
   **Relance** : si le journal montre deux passages (le second groupe titré « (relance) »), la factory a relancé une
   fois le contrôle rouge, sur le même commit, et il a échoué deux fois : traite-le comme un vrai échec, pas comme un
   contrôle instable. Sinon il n'a tourné qu'une fois (temps limite dépassé, panne, script absent, fiche de stack :
   jamais relancés) : lis l'échec tel quel.
   **Mélange** : les contrôles ont tourné sur le mélange de la PR avec `{{base}}`, pas sur la PR seule. Pour
   reproduire, lance d'abord `git fetch origin {{base}} && git merge origin/{{base}}`. Si l'échec n'apparaît que sur
   le mélange, corrige-le dans la PR après ce merge.
   **Preview cassée** : si le payload contient `preview` (son adresse) et `previewProblem`, les contrôles étaient verts
   mais la factory a ouvert la preview de la PR comme un visiteur et elle ne marche pas (page vide, erreur dans la
   page, serveur en erreur 500…). Ouvre-la toi-même (skill `webapp-testing` s'il est installé), trouve la cause : souvent
   une variable d'environnement absente chez l'hébergeur, une base pas branchée, une page qui plante sans données.
   Si la cause est un réglage que seul le propriétaire peut faire chez l'hébergeur, n'invente pas de contournement :
   explique-lui le clic exact sur la PR, mets `factory:blocked` sur l'issue et termine.
   **« Pas de package.json »** : le projet n'est pas en JavaScript et n'a pas encore le branchement qui lance ses
   propres outils sous les noms des contrôles. Ajoute-le comme le décrit l'étape 4 de `stages/stack.md` : ce n'est
   pas un contournement, c'est la façon prévue de contrôler un projet qui n'utilise pas npm.
   **« contrôle supplémentaire du projet »** : un contrôle propre à ce projet, que le propriétaire a déclaré dans le
   panneau (`extraChecks` de `factory.config.json`, commande lancée par bash à la racine du projet). Corrige le code
   qu'il signale ; ne retouche jamais sa commande ni `factory.config.json` (seul le propriétaire les règle).
   Un contrôle qui sort en 75 dit « je ne tourne que sur la machine du projet » : ne change jamais ce code de sortie.
2. Reproduis l'échec localement, corrige la cause (jamais en désactivant un test ou un contrôle), vérifie, push.
   Dans ce même commit, ajoute à `docs/notes/<n>.md` la ligne du contrôle resté rouge et sa cause (« Note de fin de demande » dans AGENT.md ; crée le fichier s'il manque).
   **Test fragile** : si le contrôle échoue seulement parce qu'un test attendait une ancienne phrase ou un délai trop
   court, réécris ce test selon la règle « Tests robustes » (étape 4 de `.factory/stages/build.md`) au lieu de recopier la nouvelle phrase ou d'allonger un peu le délai.
3. Labels de la PR : retire `factory:fixing`, ajoute `factory:checks`.
4. Pas besoin de commenter si tout s'est bien passé.
5. Puis termine le run comme le dit AGENT.md : en dernier, retire `factory:running` de l'issue et de la PR (issue #674 : un run qui l'oublie laisse la carte « Un agent travaille » alors qu'elle attend le propriétaire).
