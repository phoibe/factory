# Étape : retouche visuelle

Le propriétaire a commenté les captures de la PR sans les valider.

1. Relis son dernier commentaire. Si c'est une idée nouvelle plutôt qu'une retouche, ouvre une nouvelle
   issue (labels `factory:feature` et `factory:kept`) avec son idée, et dis-le lui ; ne l'ajoute pas à cette PR.
2. **Spec rangée** : si la retouche change une règle écrite dans la spec rangée de la PR (`docs/specs/<n>-….md`),
   mets ce document à jour comme le dit l'étape 2 de `acceptance-fix.md`.
3. Applique les retouches, revue rapide par un sous-agent neuf (rôle `code`), vérifications locales, push. Dans ce même
   commit, ajoute à `docs/notes/<n>.md` la remarque du propriétaire sur les captures, en une ligne (« Note de fin de demande »
   dans AGENT.md ; crée le fichier s'il manque). Pas de nouvelle
   passe design : elle a déjà eu lieu à la construction (ou la demande était une petite retouche), et le propriétaire
   juge lui-même les nouvelles captures. Seule exception : s'il demande quand même la critique design, déclare-la
   (`node .factory/scripts/design-scope.mjs critique`) et suis `.factory/stages/design-pass.md`.
4. Refais les captures (`screenshots.md`), seulement les écrans touchés par cette retouche.
   - **Plus aucun écran ne diffère de la version en ligne** (la sortie de l'outil contient `<!-- factory-shots-unchanged -->`) :
     il n'y a plus rien à valider. Commente avec la sortie de l'outil (sa phrase d'information, sans question) et une phrase
     qui explique pourquoi la retouche demandée ne se voit pas, comme le dit `screenshots.md`,
     retire `factory:visual-review` de la PR, puis remets `factory:checks` : la carte passe aux contrôles, puis à la recette.
   - Sinon, commente comme le dit `screenshots.md` (sans le tableau : la factory publie les nouvelles captures). Retire
     `factory:visual-review` de la PR et remets `factory:checks` pour que les contrôles retournent sur le nouveau code : la
     factory remet la carte en « Captures à valider » dès que les nouvelles captures sont publiées (issue #455).

Puis termine le run comme le dit AGENT.md : en dernier, retire `factory:running` de l'issue et de la PR (issue #674 : un run qui l'oublie laisse la carte « Un agent travaille » alors qu'elle attend le propriétaire).
