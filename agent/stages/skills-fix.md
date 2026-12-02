# Étape : rattrapage des étapes sautées

Le journal de la PR montre qu'une étape obligatoire n'a pas été faite. Le payload contient `missing`, la liste
des skills manquants. Fais-les maintenant, sur la branche de la PR, avec l'outil Skill (sinon rien n'est noté).

1. **`requesting-code-review`** : fais relire le diff de la PR par un **sous-agent** neuf (rôle `review` : c'est la relecture finale) (skill
   `requesting-code-review`), contre la spec et les standards du dépôt, en suivant `.factory/stages/code-review.md`
   (mets-le dans sa consigne) : un problème ne bloque que s'il est prouvé. Fais vérifier puis corriger les problèmes
   bloquants confirmés (skill `receiving-code-review`, même guide), puis une revue neuve seulement si le guide le demande. Au plus {{maxLoops}} tours.
2. **`impeccable`** : vérifie d'abord le classement de la demande (« Petite retouche ou critique design » dans
   `.factory/stages/design-pass.md`). Si c'est une petite retouche que le run a oublié de déclarer, déclare-la
   (`node .factory/scripts/design-scope.mjs retouche`) au lieu de lancer la critique. Sinon, suis `design-pass.md` sur
   les écrans créés ou modifiés par la PR, règle « Textes à l'écran » comprise.
   **`screenshots`** : la PR change l'apparence mais aucune capture n'a été montrée au propriétaire. Ne la
   fais qu'après les étapes ci-dessus et les vérifications : c'est l'étape 5 ci-dessous, obligatoire dans ce cas
   même si la revue et la passe design n'ont rien changé.
3. **Vérifie** localement (`typecheck`, `lint`, `test`, `build`), puis lance
   `node .factory/scripts/journal-check.mjs` : il doit dire que rien ne manque. Commit (avec
   `.factory/journal`), push.
4. Ajoute à la description de la PR ce que la revue et la passe design ont changé (section « Design » de
   `design-pass.md` ; pour la revue, la section `Code review` du guide, dans la partie technique).
5. Labels de la PR : retire `factory:fixing`, puis :
   - **Captures à refaire** (`screenshots` est dans `missing`, ou la revue ou la passe design a changé l'apparence, et
     l'étape screenshots est active) : refais les captures en suivant **tout** `screenshots.md`, y compris le commentaire.
     Si l'outil dit qu'aucun écran n'a changé, mets `factory:checks` seul (voir `screenshots.md`) : le commentaire est
     sa phrase d'information, sans question. Sinon, commence ton commentaire (celui qui annonce les captures ; la factory publie ensuite le tableau) par une phrase qui dit que le
     rattrapage a retouché l'écran et ce qui a changé, et que le propriétaire doit revalider, puis mets
     `factory:checks` (la factory publie le tableau et pose elle-même `factory:visual-review`). Sans ce commentaire, le dernier message de la PR dit « rien à
     faire » alors que le tableau de suivi dit « À vous de jouer ».
   - **Pas de captures à refaire** : mets `factory:checks`, sans commenter.

Puis termine le run comme le dit AGENT.md : en dernier, retire `factory:running` de l'issue et de la PR (issue #674 : un run qui l'oublie laisse la carte « Un agent travaille » alors qu'elle attend le propriétaire).
