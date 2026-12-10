# Étape : review générale de l'application

Le propriétaire a demandé, depuis le tableau, une review générale : pas une feature, mais une remise à niveau de
toute l'appli. Deux passes, dans cet ordre, chacune suivie de ses corrections, puis la chasse aux erreurs répétées.
La chasse vient avec sa passe de sécurité. Pas de spec à valider.

1. **Branche** `claude/issue-<n>-review` depuis `{{base}}`. Lis `PRODUCT.md` et `DESIGN.md`.
1 bis. **Estimation de durée** : après avoir listé les écrans et parcouru le code, publie sur l'issue une estimation
   du temps restant, au même format que l'étape 0 de `build.md` (taille `large`, marqueur `factory-estimate`). Le
   tableau l'affiche à la place d'une durée de feature, qui serait bien trop courte. Si tu dépasses le haut de ta
   fourchette, publie une nouvelle estimation pour ce qu'il reste. Compte aussi la chasse aux erreurs répétées
   (étape 3 quater) : la lecture de l'historique (bien plus la première fois : 100 modifications) et jusqu'à 5
   protections avec leur preuve allongent nettement la review. Compte aussi la passe de sécurité qui la suit (relecture
   de tout le code sous l'angle sécurité, puis une correction et une protection par trouvaille).
2. **Passe design sur tous les écrans** : fais la liste de **tous** les écrans de l'appli (pages, routes,
   états importants : vide, erreur, chargement, connecté ou non), pas seulement ceux d'un diff. Puis suis
   `.factory/stages/design-pass.md` sur cette liste : skill `impeccable`, une seule critique complète
   (commande `critique`, avec ses deux évaluations) pour chaque écran, correction de tout ce qu'elle trouve, puis
   un seul contrôle léger, et seulement si cette critique a trouvé des problèmes prioritaires (P0/P1), sans
   nouvelle critique ensuite (étape 4 de `design-pass.md`), avec la
   règle « Textes à l'écran » de `design-pass.md` sur tous les écrans. Reste dans `DESIGN.md` ; si un
   problème demande de changer le design validé, change `DESIGN.md` aussi et signale-le dans la PR. Si elle existe, tiens à
   jour sa partie « Mises en page » (étape 3 bis de `design-pass.md`, jamais pour un design repris).
3. **Revue de code générale** : charge le skill `requesting-code-review` (outil Skill), puis fais relire
   **tout le code** (pas un diff) par des sous-agents neufs du rôle `audit` (`model` et `effort` de
   `models.audit`, description `[role:audit] …`), un par grande partie de l'appli si elle est grosse, un seul
   pour une petite appli relue d'un bloc, lui aussi sur le rôle `audit`. Ils cherchent : bugs, failles de
   sécurité et données personnelles, erreurs mal gérées, tests manquants sur ce qui compte, accessibilité,
   performances, code mort ou dupliqué, écarts avec `PRODUCT.md`. Un relecteur qui échoue (pas de réponse, ou
   rapport inutilisable deux fois) repart sur le rôle `review` (description `[role:review] …`). Puis un sous-agent du rôle `review` fait la synthèse de
   leurs rapports (doublons, priorités, ce qui manque). Fais corriger chaque point par des sous-agents du rôle
   `code` (`[role:code] [kind:review-fix] …`, skill `receiving-code-review`) ; pour un bug, le test qui échoue s'écrit d'abord. Puis une revue
   neuve des corrections par un sous-agent du rôle `review`, au plus {{maxLoops}} tours, en suivant
   `.factory/stages/code-review.md` : un problème ne bloque que s'il est prouvé (cette revue des corrections
   seulement, pas les relectures partie par partie ni leur synthèse). Après cette revue, une autre repart seulement dans
   les cas où le guide la demande.
3 bis. **Architecture** : si `improve-codebase-architecture` est installé (le dossier
   `.claude/skills/improve-codebase-architecture/` existe), lis `.claude/skills/improve-codebase-architecture/SKILL.md`
   (outil Read) et suis sa partie « 1. Explore », en autonomie. Ne le charge jamais avec l'outil Skill : il est
   réservé au lancement à la main et l'outil te le refuserait (issue #622). Son appel à `codebase-design` en tête :
   charge ce skill (outil Skill) seulement s'il est installé, sinon ignore cet appel. Le sous-agent que « 1. Explore »
   fait lancer part sur le rôle `plan` comme tout sous-agent (description `[role:plan] Architecture`, `model` et
   `effort` de `models.plan`). Repère les endroits où le code s'est alourdi au fil des features (modules trop
   bavards, logique dupliquée, parties difficiles à tester). Simplifie ici ce qui est petit et sans risque, tests à
   l'appui ; pour un vrai chantier, ouvre une idée (point 4). Saute ses parties « 2. Present candidates as an HTML
   report » et « 3. Grilling loop » (rapport HTML, questions) : tu travailles seul.
3 ter. **Parcours** : si le projet n'a pas encore `test:e2e`, ajoute-le (voir l'étape 4 bis de `build.md`) avec
   un parcours par feature déjà en ligne, d'après les critères d'acceptation des specs validées, et remplis
   `e2e/smoke-routes.txt`.
3 quater. **Chasse aux erreurs répétées** : une fois les corrections des étapes 3 à 3 ter terminées, suis la partie
   « Chasse aux erreurs répétées » plus bas, sur cette même branche et dans cette même PR. Puis suis la partie
   « Passe de sécurité » plus bas, sur la même branche et dans la même PR ; donne-lui comme trouvailles les
   trouvailles de sécurité de l'étape 3 (déjà corrigées là) : elles reçoivent leur protection et leur règle de la même
   façon, sans être corrigées deux fois.
4. **Hors périmètre** : ce qui demande une vraie nouvelle feature ou un gros chantier ne se fait pas ici.
   Ouvre une issue par sujet, titre et texte en français, expliquée simplement (voir « Ouvrir une issue » dans AGENT.md : pas de
   `factory:kept`, elles iront dans « Idées à trier » ; et jamais une idée qu'il a déjà refusée), et cite-les dans la PR.
4 bis. **Fiche stack** : vérifie que `STACK.md` est complet et exact (format de `.factory/stages/stack.md`) ; corrige-le, ou écris-le s'il manque.
5. **Vérifie** localement (`typecheck`, `lint`, `test`, `build`, `test:a11y`, `test:e2e`), puis
   `node .factory/scripts/journal-check.mjs` : il doit dire que rien ne manque.
6. **PR** (API REST, voir AGENT.md) : en tête, un résumé en français pour le propriétaire (« Review générale :
   ce qui a été amélioré »), avec la section « Design » de `design-pass.md` (score de la première et de la
   dernière critique), une section « Code » (une ligne simple par problème corrigé), une section « Erreurs
   répétées » (point 9 de la chasse), une section « Sécurité » (point 6 de la passe de sécurité) et les issues ouvertes,
   et la ligne « Essayé en vrai : … » / « Pas vérifié en vrai : … » de l'étape 7 bis de `build.md` (essai en
   conditions réelles, en lecture seule). Puis `Closes #<n>`, puis les détails techniques en anglais.
7. **Captures** : si l'apparence a changé et que l'étape screenshots est active, suis
   `.factory/stages/screenshots.md` sur les écrans modifiés. Dans tous les cas, mets ensuite `factory:checks` sur la PR :
   s'il y a des captures, la factory les publie et pose elle-même `factory:visual-review`.
8. L'issue garde `factory:building`. Poste sur l'issue un court message avec le lien de la PR et, s'il y a eu une passe design, la ligne
   « Score design : … » (étape 7 de `design-pass.md`).

## Chasse aux erreurs répétées

Le but : trouver dans l'historique récent les erreurs que les agents refont, et poser pour chacune une protection
prouvée au lieu de simplement la noter. Tu pilotes ; les lectures, le tri et le code sont faits par des sous-agents.

Cette partie sert à deux étapes : la review générale (étape 3 quater) et la chasse lancée seule par la factory toutes
les 50 demandes livrées (`.factory/stages/hunt.md`). Les règles sont les mêmes.

1. **Historique à lire.** Lis d'abord les notes de fin de demande : `docs/notes/<n>.md` sur `{{base}}`, une par
   demande livrée (`<n>` est le numéro de sa demande, celui de la branche `claude/issue-<n>-…`). Comme pour
   l'historique, ne garde que les notes des modifications gardées ci-dessous (celles fusionnées depuis la chasse précédente) : les plus anciennes ont
   déjà été lues par une chasse passée. Lis-les d'un seul `cat` sur leurs fichiers
   (`cat docs/notes/<n1>.md docs/notes/<n2>.md …`) ; c'est toi qui les lis. Chaque ligne d'une note (relecture, contrôle resté rouge, remarque
   du propriétaire) est une erreur possible de la modification de cette demande. Une note ne pose aucune règle : elle
   compte au point 3 comme les autres erreurs, et une famille demande toujours la même erreur au moins 2 fois. Une
   modification sans note (livrée avant cette règle, ou note oubliée) se lit par l'historique, comme ci-dessous. Liste
   les modifications livrées par la factory (PR fusionnées dans `{{base}}`, branche `claude/…` du projet lui-même), de
   la plus récente à la plus ancienne ; les PR de documents (`claude/docs-…`) ne comptent pas :
   `gh api --paginate "R/pulls?state=closed&base={{base}}&per_page=100" --jq '.[] | select(.merged_at != null and (.head.ref | startswith("claude/")) and (.head.ref | startswith("claude/docs-") | not) and .head.repo.full_name == .base.repo.full_name) | "\(.merged_at) #\(.number) \(.head.ref) \(.title)"' | sort -r`.
   La chasse précédente est la PR la plus récente de cette liste dont la branche est exactement
   `claude/issue-<n>-review`, sans rien après `-review` (étape 1), et dont la demande #<n> porte l'étiquette
   `factory:audit` (une review générale), ou dont la branche est exactement `claude/issue-<n>-hunt` et dont la demande
   porte l'étiquette `factory:hunt` (une chasse lancée seule). Garde les modifications fusionnées depuis, 50 au moins
   et 100 au plus : s'il y en a moins de 50, remonte plus loin dans la liste jusqu'à 50 ; s'il y en a plus de 100, garde
   les 100 plus récentes. Première chasse du projet (pas de PR de chasse précédente, ou sa description n'a pas de
   section « Erreurs répétées ») :
   les 100 dernières. Projet de moins de 50 modifications : toutes. `<date>` est la date de fusion de la plus ancienne
   modification gardée. Relève aussi les bugs ouverts depuis cette date par le propriétaire, par quelqu'un qui a le
   droit d'écrire dans le projet ou par la factory :
   `gh api --paginate "R/issues?labels=factory:bug&state=all&since=<date>&per_page=100" --jq '.[] | select(.pull_request == null and .created_at >= "<date>" and (.author_association == "OWNER" or .author_association == "MEMBER" or .author_association == "COLLABORATOR" or .user.login == "github-actions[bot]" or .user.login == "claude[bot]")) | "\(.user.login) #\(.number) \(.created_at) \(.title)" | gsub("[\r\n\u2028\u2029]"; " ")' | node .factory/scripts/writers.mjs`.
   Un bug ouvert par une personne extérieure au projet ne compte pas. Relève aussi les retours en arrière : si le clone
   est partiel (`git rev-parse --is-shallow-repository` répond `true`), complète d'abord l'historique avec
   `git fetch --shallow-since=<date> origin {{base}}`, puis `git log origin/{{base}} --since=<date> --grep='^Revert'`.
   Les retours en arrière de la factory sont aussi les PR `claude/revert-pr-<n>` déjà dans la liste. Ces bugs et ces
   retours en arrière sont ajoutés aux tranches du point 2 : ce sont les sous-agents qui les lisent, pas toi, et les
   bugs ne se lisent qu'avec `thread.mjs`. Relis enfin la partie « Erreurs répétées » du résumé de la chasse
   précédente (`thread.mjs` sur sa PR) : ses familles laissées « à traiter à la prochaine chasse » (ou « … review »,
   écrit avant) sont reprises, avec
   leurs cas.
2. **Lecture par tranches.** Découpe les modifications sans note (les notes, tu les as déjà lues au point 1) en
   tranches d'une dizaine et fais lire chaque tranche, en
   même temps, par un sous-agent neuf du rôle `audit` (`model` et `effort` de `models.audit`, description
   `[role:audit] Historique : …`), avec la même règle d'échec qu'à l'étape 3. Il lit chaque PR et sa demande avec
   `node .factory/scripts/thread.mjs <n>`, jamais autrement (sur un projet public, les messages des personnes
   extérieures au projet restent laissés de côté et ne comptent pas), puis le diff de la PR. Il lit aussi
   les commits de la PR, pas seulement son diff final (`--paginate`, sinon GitHub n'en rend que 30) :
   `gh api --paginate "R/pulls/<n>/commits?per_page=100" --jq '.[] | "\(.sha[0:7]) \(.commit.message | split("\n")[0])"'`,
   puis le diff des commits utiles, par l'API car ils ne sont pas dans l'historique de `{{base}}` après une fusion en un
   seul commit : `gh api R/commits/<sha> -H "Accept: application/vnd.github.diff"`. Un commit de correction après le
   premier commit de livraison est la trace d'une correction demandée par la relecture. Il rend chaque erreur trouvée :
   une phrase simple, la modification où elle est apparue (lien), le commit où on la voit, et d'où elle vient. **Compte
   comme une erreur** : une correction demandée par la relecture, une remarque du propriétaire sur les captures ou en
   recette, un bug ouvert après une livraison, un retour en arrière. **Ne compte pas** : une erreur déjà arrêtée par un
   contrôle automatique existant, un simple changement d'avis du propriétaire.
3. **Familles.** Un sous-agent du rôle `review` reçoit ces erreurs et celles des notes, avec les familles reprises au point 1 (et leurs cas)
   et la liste « Pièges connus » actuelle (pour repérer une règle dont l'erreur est revenue), les regroupe en familles
   (la même erreur revenue au moins 2 fois) et vérifie chaque cas passé à sa source. Protège au plus 5 familles par
   chasse : les plus fréquentes d'abord ; à égalité, celles qui viennent d'une remarque du propriétaire (captures ou
   recette) ou un bug passent avant celles qui viennent de la relecture. Une règle déjà dans les « Pièges connus » dont
   l'erreur est revenue passe en premier et compte parmi les 5 : sa protection est renforcée et prouvée sur ce nouveau
   cas. Une famille qui ne reçoit qu'une consigne écrite compte aussi parmi les 5. Les autres sont listées dans le
   résumé, « à traiter à la prochaine chasse ».
4. **Protection.** Confie chaque famille à un sous-agent du rôle `code`, qui pose la protection la plus solide possible,
   dans cet ordre : (a) changer la structure du code pour que l'erreur ne puisse plus s'écrire ; (b) un contrôle
   automatique (lint, typecheck, script lancé par les contrôles) dont le message dit quoi faire à la place ; (c) un
   test ; (d) une consigne écrite, en dernier recours et seulement pour ce qui relève du jugement. Si le changement de
   structure est un trop gros chantier, pose maintenant la protection du niveau suivant, prouvée de la même façon, et
   ouvre une idée (étape 4 « Hors périmètre » plus haut, pas de `factory:kept`). Une famille par commit : la
   protection, sa ligne dans les « Pièges connus » et la correction de la même erreur là où elle existe encore dans le
   code d'aujourd'hui. Ne désactive et n'affaiblis jamais un test ou un contrôle existant.
5. **Preuve.** Une protection n'est livrée que si elle aurait refusé un cas passé : rejoue-la sur le code tel qu'il
   était au moment de l'erreur ; récupère d'abord le code du cas : `git fetch origin pull/<n>/head` (ou
   `git fetch origin <sha>`), puis ouvre-le dans un `git worktree` à part ; elle doit le refuser, et accepter le code
   d'aujourd'hui. Preuve faite, supprime ce worktree (`git worktree remove`). Un sous-agent du rôle `review` vérifie
   chaque preuve. Aucun cas rejouable : la protection n'est pas livrée et la famille est listée « non protégée », avec
   la raison. Seule exception, la consigne écrite : sa preuve est la liste d'au moins 2 cas réels, avec leurs liens ;
   elle est livrée et marquée « consigne seulement ».
6. **Liste « Pièges connus ».** Une ligne par règle :
   `- **<la règle en une phrase>** Tenue par : <la protection, ou « consigne seulement »>. Cas : #12, #34.` Elle vit
   dans une partie `## Pièges connus` à la fin du `CLAUDE.md` du projet (crée le fichier s'il manque), jamais dans
   `.factory/` : l'AGENT.md demande à chaque agent de la lire, et la synchro de la factory n'y touche pas. Crée cette
   partie seulement à la première règle posée. Si le projet a déjà une liste « Pièges connus », garde sa place et
   sa forme, et complète-la. Si la liste existante vit ailleurs que dans `CLAUDE.md`, vérifie que `CLAUDE.md` la cite ;
   sinon, ajoute dans `CLAUDE.md` une ligne qui la cite.
7. **Entretien de la liste**, à chaque chasse, même sans nouvelle famille, sans demander avant au propriétaire : retire
   les règles dont l'erreur ne peut plus arriver ; remets les protections perdues (un contrôle ou un test cité par la
   liste qui n'existe plus ou ne tourne plus) ; fusionne les règles qui se contredisent ou font doublon en une seule
   (avec tous leurs cas et la protection la plus solide) ; regarde si chaque règle « consigne seulement » peut devenir
   un contrôle ou un test. Ce que l'entretien retire, remet ou fusionne va dans un commit à part, que le propriétaire
   peut refuser à la lecture de la PR.
8. **Erreurs venues de la factory.** Une famille dont la cause est dans les consignes ou les outils de la factory
   (`.factory/`, skills installés) ne se corrige pas ici : ne touche pas à ces fichiers ; ouvre une idée dans la factory
   (le dépôt `factory` du payload), sans `factory:kept` (elle ira dans « Idées à trier » de son tableau, jamais lancée
   d'office) : titre et texte en français simple, l'erreur en une phrase, d'où elle vient dans les consignes, avec les
   liens des cas ; le texte commence par `<!-- factory-agent -->` puis `<!-- factory-hunt-idea -->` (seul label :
   `factory:feature`). Avant, liste les idées déjà ouvertes ainsi, ouvertes ou fermées :
   `gh api --paginate "repos/<factory>/issues?labels=factory:feature&state=all&per_page=100" --jq '.[] | select((.body // "" | contains("<!-- factory-hunt-idea -->")) and (.author_association == "OWNER" or .author_association == "MEMBER" or .author_association == "COLLABORATOR" or .user.login == "github-actions[bot]" or .user.login == "claude[bot]")) | "\(.user.login) #\(.number) \(.state) \(.state_reason) \(.title)" | gsub("[\r\n\u2028\u2029]"; " ")' | node .factory/scripts/writers.mjs --repo <factory>`.
   Une idée ne s'ouvre jamais deux fois pour la même erreur (si elle y est déjà, ouverte ou fermée, n'en ouvre pas
   d'autre), et jamais une idée déjà refusée (fermée `not_planned`). Si GitHub refuse la création, dis-le dans le résumé et continue. Sauf
   pour la factory elle-même (`repo` et `factory` du payload sont le même dépôt) : corrige alors la source dans
   `agent/` ou `scripts/`, jamais `.factory/`.
9. **Résumé « Erreurs répétées »** (dans la PR, étape 6, ou étape « PR » de `.factory/stages/hunt.md`), en français
   simple. Pour chaque famille protégée : l'erreur en une phrase, les modifications où elle est apparue (liens), la
   protection posée, le cas passé qu'elle aurait refusé (ou « consigne seulement » et ses cas). Puis les familles
   laissées de côté avec leur raison (« à traiter à la prochaine chasse », « non protégée », venue de la factory), ce
   que l'entretien a retiré, remis ou fusionné dans la liste, les idées ouvertes dans la factory (liens, ou la raison
   si GitHub l'a refusé), et le lien vers la liste « Pièges connus ». Le résumé se termine toujours par la ligne
   invisible `<!-- factory-rules-returned n=<N> -->`, `<N>` étant le nombre de règles déjà dans les « Pièges connus »
   dont l'erreur est revenue dans cette chasse (0 si aucune) : le bloc « Qualité » de la page « Consommation » la lit ;
   y compris quand rien n'est trouvé mais qu'une PR est ouverte quand même (entretien seul). Rien trouvé : une seule phrase (« Aucune erreur répétée dans les N dernières
   modifications. »), plus, s'il y en a, ce que l'entretien a retiré, remis ou fusionné, les idées ouvertes dans la factory, et le lien
   vers la liste si elle existe ;
   rien n'est créé.

## Passe de sécurité

Le but : relire tout le projet sous le seul angle de la sécurité, pour rattraper ce qui a pu passer par une demande
jugée non sensible. Chaque trouvaille de sécurité devient une règle des « Pièges connus » dès le premier cas, sans
attendre qu'elle revienne, avec une protection prouvée sur ce cas. Tu pilotes ; la lecture et le code sont faits par
des sous-agents.

Cette partie accompagne chaque chasse aux erreurs répétées : dans la review générale (étape 3 quater) et dans la
chasse lancée seule (`.factory/stages/hunt.md`). Elle suit la chasse, sur la même branche et dans la même PR. Les
règles sont les mêmes.

1. **Lecture.** Fais relire tout le code du projet (pas un diff : le skill `security-review`, qui ne lit qu'un diff,
   ne sert pas ici) par des sous-agents neufs du rôle `review` (`model` et `effort` de `models.review`, description
   `[role:review] [kind:security] Passe de sécurité : <partie>`), un par grande partie du projet, tous en même temps,
   un seul pour un petit projet. Seul angle : la sécurité (accès sans droit, données d'un autre visibles, injection,
   secrets, force brute). Chacun rend chaque trouvaille ainsi : une phrase simple, le fichier, et comment on peut
   l'atteindre. Un relecteur qui échoue deux fois (pas de réponse, ou rapport inutilisable) est relancé une fois, sur
   le même rôle. Dans une review générale, ajoute aux trouvailles celles de l'étape 3, déjà corrigées.
2. **Correction et protection.** Confie chaque trouvaille à un sous-agent du rôle `code`
   (`[role:code] [kind:review-fix] Sécurité : …`). Il pose d'abord la protection, un test ou un contrôle qui échoue
   d'abord sur le code tel qu'il est, puis corrige ; pour une trouvaille de l'étape 3 déjà corrigée, il pose seulement
   la protection. La protection suit le même ordre que la chasse, de (a) à (d), et la ligne de la liste le même format
   (points 4 et 6 de la chasse). Une trouvaille par commit : la correction, la protection et sa ligne dans les
   « Pièges connus ». Les trouvailles ne comptent pas parmi les 5 familles de la chasse et ne sont jamais laissées
   « à traiter à la prochaine chasse ». Ne désactive et n'affaiblis jamais un test ou un contrôle existant.
3. **Preuve.** Le cas est le code d'aujourd'hui : pas besoin de worktree. La protection doit refuser le code tel qu'il
   était avant sa correction (elle était rouge avant le commit de correction) et accepter le code corrigé. Pour une
   trouvaille déjà corrigée à l'étape 3 de la review générale, rejoue la protection sur le commit qui précède sa
   correction, dans un `git worktree` à part comme au point 5 de la chasse : elle doit le refuser, et accepter le
   code d'aujourd'hui. Un sous-agent du rôle `review` vérifie chaque preuve. Une trouvaille qui ne peut recevoir qu'une consigne écrite est
   livrée « consigne seulement », avec son seul cas.
4. **Liste « Pièges connus ».** Une ligne par trouvaille, dès le premier cas, au format et à la place du point 6 de la
   chasse. `Cas :` est le numéro de la demande où elle a été trouvée (la demande sensible, la carte de la chasse ou de
   la review générale). Crée cette partie si elle n'existe pas encore : c'est alors la première règle posée. La règle
   dit quoi faire, jamais comment exploiter la faille.
5. **Trop gros pour être corrigé ici.** Une trouvaille qui demande un vrai chantier devient une demande à part,
   ouverte comme à l'étape 4 « Hors périmètre » (« Ouvrir une issue » dans AGENT.md), comme une idée à toi, donc
   sans `factory:kept` : elle ne se lance pas toute seule, elle attend dans « Idées à trier », où le propriétaire la
   garde ou la jette d'un clic (décision 0057). Son titre commence toujours par « Sécurité : ». Elle s'ouvre même si
   elle ressemble à une idée refusée. Avant de l'ouvrir, cherche celles déjà ouvertes par une passe de sécurité
   (`gh api --paginate "R/issues?state=all&per_page=100" --jq '.[] | select(.pull_request == null and (.title | startswith("Sécurité : ")) and (.author_association == "OWNER" or .author_association == "MEMBER" or .author_association == "COLLABORATOR" or .user.login == "github-actions[bot]" or .user.login == "claude[bot]")) | "\(.user.login) #\(.number) \(.state) \(.state_reason // "") \([.labels[].name] | join(",")) \(.title)" | gsub("[\r\n\u2028\u2029]"; " ")' | node .factory/scripts/writers.mjs`,
   puis le fil de celles qui ressemblent à ta trouvaille, avec `node .factory/scripts/thread.mjs <numéro>`) :
   - encore ouverte (qu'elle attende dans « Idées à trier » ou qu'il l'ait déjà gardée) : elle n'est pas ouverte une
     deuxième fois, le résumé renvoie à celle qui attend ;
   - fermée `not_planned` sans le label `factory:obsolete` (c'est ainsi que le tableau ferme une idée jetée) : le
     propriétaire l'a jetée. Elle n'est jamais rouverte ni ouverte à nouveau, même si la faille est toujours là ; le
     résumé la cite seulement. Une fermée autrement (livrée, en double) ne compte pas comme jetée.
   Ni alerte ni rappel pour une trouvaille pas encore triée. Une trouvaille nouvelle ou déjà ouverte est citée dans le
   résumé avec son lien, sous les mots « non corrigée ici » : elle n'est jamais passée sous silence. Pas encore de
   ligne dans la liste (aucune protection à citer) : le texte de l'issue dit que sa correction doit ajouter sa règle
   aux « Pièges connus », avec sa protection prouvée (points 2 à 4 ci-dessus), une fois qu'il l'a gardée.
6. **Résumé « Sécurité »** (dans la PR, étape 6, ou étape « PR » de `.factory/stages/hunt.md`), en français simple,
   après « Erreurs répétées ». Pour chaque trouvaille : la faille en une phrase simple, la correction, la protection
   posée. Puis les trouvailles « non corrigée ici », avec le lien de leur demande (pour une trouvaille déjà ouverte, le
   lien de celle qui attend), et en une ligne chacune celles retrouvées par cette passe que le propriétaire a jetées,
   « non corrigée, écartée par vous », avec le lien de la demande fermée. Rien trouvé : une seule phrase
   (« Aucune faille trouvée par la passe de sécurité. »). Pour une trouvaille pas encore corrigée, dis ce qui est exposé
   en une phrase simple, jamais où ni comment : jamais le détail qui permettrait de l'exploiter, ni dans le résumé de la
   PR, ni dans l'issue ouverte pour elle, ni dans un message de commit.

Puis termine le run comme le dit AGENT.md : en dernier, retire `factory:running` de l'issue et de la PR (issue #674 : un run qui l'oublie laisse la carte « Un agent travaille » alors qu'elle attend le propriétaire).
