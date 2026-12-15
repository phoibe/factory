# Étape : review générale de l'application

Une remise à niveau de toute l'appli : deux passes (design, puis code), chacune suivie de ses corrections, puis la chasse aux erreurs répétées.

1. **Branche** `claude/issue-<n>-review` depuis `{{base}}`. Lis `PRODUCT.md` et `DESIGN.md`.
1 bis. **Estimation** (`build.md` étape 0, `large`), chasse aux erreurs répétées (bien plus la première fois : 100 modifications), passe de sécurité comprises.
2. **Passe design sur tous les écrans** (et leurs états vide, erreur, chargement, connecté ou non) : `.factory/stages/design-pass.md`,
   une seule critique complète par écran, tout corrigé, puis un seul contrôle léger, et seulement si elle a trouvé des problèmes P0/P1. Un
   changement du design validé va dans `DESIGN.md`, signalé dans la PR ; tiens à jour ses « Mises en page » si elles existent (pas pour un design repris).
3. **Revue de code générale** : skill `requesting-code-review`, puis relecture de **tout le code** (pas un diff) par des sous-agents neufs
   `[role:think] [kind:audit] Relecture : <partie>` (`model` et `effort` de `models.think`), un par grande partie, un seul pour une petite appli : bugs,
   sécurité et données personnelles, erreurs mal gérées, tests manquants, accessibilité, performances, code mort ou dupliqué, écarts avec `PRODUCT.md` ; un
   relecteur qui échoue deux fois est relancé une fois. Un sous-agent `[role:think] [kind:audit] Synthèse` réunit les rapports. Corrige chaque point
   toi-même (skill `receiving-code-review`), le test d'un bug d'abord. Puis une revue neuve des corrections, une seule, `[role:think] [kind:final-review]`,
   qui suit `.factory/stages/code-review.md` : un problème ne bloque que s'il est prouvé, et ce qu'elle confirme se corrige sans nouvelle relecture ;
   changement concerné par `sensitive.md` : ses tours, au plus {{maxLoops}} tours.
3 bis. **Architecture** : `improve-codebase-architecture` installé, lis `.claude/skills/improve-codebase-architecture/SKILL.md` (outil Read,
   jamais avec l'outil Skill, qui le refuserait) et suis seul sa partie « 1. Explore » (`codebase-design` s'il est installé ; sous-agent
   `[role:think] [kind:audit] Architecture`). Simplifie le petit et sans risque, tests à l'appui ; un vrai chantier devient une idée (point 4).
3 ter. **Parcours** : sans `test:e2e`, ajoute-le (Playwright, `e2e/`), un parcours par feature en ligne d'après les specs, et `e2e/smoke-routes.txt`.
3 quater. **Chasse aux erreurs répétées** puis « Passe de sécurité » ci-dessous ; la passe reçoit les trouvailles de sécurité de l'étape 3.
4. **Hors périmètre** : une vraie feature ou un gros chantier gardé (« Filtre des suggestions ») devient une issue (titre et texte en français, AGENT.md).
4 bis. **Fiche stack** : `STACK.md` complet et exact (`.factory/stages/stack.md`).
5. **Vérifie** localement `typecheck`, `lint`, `test`, `build`, `test:a11y`, `test:e2e`.
6. **PR** (API REST) : « Review générale : ce qui a été amélioré », la section « Design » de `design-pass.md`, une section « Code » (une ligne par
   problème corrigé), une section « Erreurs répétées », une section « Sécurité », une section « Suggestions » ; `Closes #<n>`, détails en anglais.
7. **Captures** : apparence changée, `.factory/stages/screenshots.md` (si active). Puis `factory:checks` (elle pose elle-même `factory:visual-review`).
8. Poste sur l'issue un court message avec le lien de la PR et, s'il y a eu une passe design, la ligne « Score design : … ».

## Filtre des suggestions

Review générale seulement (pas une chasse seule), avant d'ouvrir une idée (3 bis, 4, points 4 et 8 de la chasse, point 5 de la passe de sécurité) ;
pas une correction faite dans la modification. Note de 1 à 25 = probabilité × gravité (risque), fréquence × effet pour l'utilisateur (bug) ou fréquence
de la gêne × temps perdu (maintenance), chacun de 1 à 5 ; coût de 1 (quelques lignes) à 5 (gros chantier) ; apport écrit, chiffré si possible (« touche
3 écrans sur 10 »). Gardée si note ≥ 6 et note ≥ 3 × coût ; sinon, ou sans apport, écartée : pas d'issue. Jamais écartée : une faille qui touche à l'argent,
aux secrets ou aux données d'une autre personne. La section « Suggestions » de la PR : les gardées (lien, note, coût, apport), puis les écartées (note, raison).

## Chasse aux erreurs répétées

Les erreurs que les agents refont, chacune avec une protection prouvée ; aussi proposée seule dans « Idées à trier » (`.factory/stages/hunt.md`).

1. **Historique à lire.** Les modifications livrées (branche `claude/…` du projet), les PR de documents (`claude/docs-…`) ne comptent pas :
   `gh api --paginate "R/pulls?state=closed&base={{base}}&per_page=100" --jq '.[] | select(.merged_at != null and (.head.ref | startswith("claude/")) and (.head.ref | startswith("claude/docs-") | not) and .head.repo.full_name == .base.repo.full_name) | "\(.merged_at) #\(.number) \(.head.ref) \(.title)"' | sort -r`.
   La chasse précédente : la plus récente dont la branche est exactement `claude/issue-<n>-review` (sans rien après `-review`) et dont la demande porte
   l'étiquette `factory:audit`, ou exactement `claude/issue-<n>-hunt` et `factory:hunt`. Garde celles fusionnées depuis, 50 au moins et 100 au plus ; première
   chasse (aucune, ou pas de section « Erreurs répétées ») : les 100 dernières ; projet de moins de 50 modifications : toutes. `<date>` : fusion de la plus
   ancienne. Lis toi-même, d'un `cat`, les notes déjà écrites de ces modifications (`docs/notes/<n>.md`) : chaque ligne est une erreur possible, comptée au
   point 3 ; une note ne pose aucune règle ; les autres, par l'historique. Un bug ouvert par une personne extérieure au projet ne compte pas.
   `gh api --paginate "R/issues?labels=factory:bug&state=all&since=<date>&per_page=100" --jq '.[] | select(.pull_request == null and .created_at >= "<date>" and (.author_association == "OWNER" or .author_association == "MEMBER" or .author_association == "COLLABORATOR" or .user.login == "github-actions[bot]" or .user.login == "claude[bot]")) | "\(.user.login) #\(.number) \(.created_at) \(.title)" | gsub("[\r\n\u2028\u2029]"; " ")' | node .factory/scripts/writers.mjs`.
   Retours en arrière : si le clone est partiel (`git rev-parse --is-shallow-repository`), `git fetch --shallow-since=<date> origin {{base}}`,
   puis `git log origin/{{base}} --since=<date> --grep='^Revert'`, plus les `claude/revert-pr-<n>` déjà dans la liste. Ils sont ajoutés aux
   tranches du point 2 (les bugs ne se lisent qu'avec `thread.mjs`). Les familles « à traiter à la prochaine chasse » précédentes sont reprises, avec leurs cas.
2. **Lecture par tranches** d'une dizaine de modifications sans note, en même temps, chacune par un sous-agent neuf `[role:think] [kind:audit]
   Historique : …` (`models.think`). Il lit PR et demande avec `node .factory/scripts/thread.mjs <n>`, jamais autrement, le diff, et les
   commits, pas seulement son diff final : `gh api --paginate "R/pulls/<n>/commits?per_page=100" --jq '.[] | "\(.sha[0:7]) \(.commit.message | split("\n")[0])"'`,
   puis le diff des commits utiles : `gh api R/commits/<sha> -H "Accept: application/vnd.github.diff"` ; un commit après le premier commit
   de livraison est la trace d'une correction demandée par la relecture. Il rend chaque erreur (phrase, lien, commit, cause) : correction de
   relecture, remarque du propriétaire, bug, retour en arrière ; pas une erreur arrêtée par un contrôle automatique existant, ni un changement d'avis.
3. **Familles.** Un sous-agent `[role:think] [kind:audit] Familles` reçoit ces erreurs et celles des notes, avec les familles reprises au point 1 et la
   liste « Pièges connus » actuelle (pour repérer une règle dont l'erreur est revenue), regroupe la même erreur revenue au moins 2 fois et vérifie
   chaque cas. Au plus 5 familles, les plus fréquentes (à égalité, une remarque du propriétaire (captures ou recette) ou un bug d'abord) ; une règle
   revenue passe en premier, renforcée et prouvée sur ce nouveau cas. Les autres : « à traiter à la prochaine chasse ».
4. **Protection**, par toi, la plus solide : (a) changer la structure du code pour que l'erreur ne puisse plus s'écrire ; (b) un contrôle
   automatique qui dit quoi faire ; (c) un test ; (d) une consigne écrite, en dernier recours. Structure trop lourde : le niveau suivant,
   prouvé de la même façon, et une idée (étape 4 « Hors périmètre » plus haut, pas de `factory:kept`). Une famille par commit (protection,
   sa ligne, la même erreur corrigée là où elle reste). Ne désactive et n'affaiblis jamais un test ou un contrôle existant.
5. **Preuve.** Récupère d'abord le code du cas : `git fetch origin pull/<n>/head` (ou `git fetch origin <sha>`), dans un `git worktree` (puis
   `git worktree remove`) : la protection doit le refuser, et accepter le code d'aujourd'hui ; un sous-agent `[role:think] [kind:audit]` la
   vérifie. Sinon « non protégée », avec la raison. Consigne écrite : au moins 2 cas réels, avec leurs liens, « consigne seulement ».
6. **Liste « Pièges connus »** : `- **<la règle en une phrase>** Tenue par : <la protection, ou « consigne seulement »>. Cas : #12, #34.`, dans
   une partie `## Pièges connus` à la fin du `CLAUDE.md` du projet, jamais dans `.factory/` : l'AGENT.md demande à chaque agent de la lire.
   Crée-la seulement à la première règle posée ; une liste existante garde sa place et sa forme (ailleurs : `CLAUDE.md` la cite).
7. **Entretien de la liste**, à chaque chasse : retire les règles dont l'erreur ne peut plus arriver, remets les protections perdues, fusionne les
   règles qui se contredisent ou font doublon, change une « consigne seulement » en contrôle si possible ; un commit à part, que le propriétaire peut refuser.
8. **Erreurs venues de la factory** (`.factory/`, skills installés) : n'y touche pas ; ouvre une idée dans la factory (dépôt `factory` du payload), sans
   `factory:kept`, en français simple, sans nom ni lien d'un projet, texte commençant par `<!-- factory-agent -->` puis `<!-- factory-hunt-idea -->`, label
   `factory:feature` ; création refusée par GitHub : dis-le dans le résumé et continue. Jamais deux fois pour la même erreur, jamais une idée déjà refusée :
   `gh api --paginate "repos/<factory>/issues?labels=factory:feature&state=all&per_page=100" --jq '.[] | select((.body // "" | contains("<!-- factory-hunt-idea -->")) and (.author_association == "OWNER" or .author_association == "MEMBER" or .author_association == "COLLABORATOR" or .user.login == "github-actions[bot]" or .user.login == "claude[bot]")) | "\(.user.login) #\(.number) \(.state) \(.state_reason) \(.title)" | gsub("[\r\n\u2028\u2029]"; " ")' | node .factory/scripts/writers.mjs --repo <factory>`.
   Sauf pour la factory elle-même (`repo` et `factory` du payload sont le même dépôt) : corrige alors la source dans `agent/` ou `scripts/`, jamais `.factory/`.
9. **Résumé « Erreurs répétées »** : par famille protégée, l'erreur, ses liens, la protection, le cas refusé ; les familles laissées de côté et
   leur raison ; rien trouvé : « Aucune erreur répétée dans les N dernières modifications. », rien n'est créé ; puis ce que l'entretien a retiré, remis ou
   fusionné, les idées ouvertes dans la factory, et le lien vers la liste si elle existe. Toujours en dernier :
   `<!-- factory-rules-returned n=<N> -->` (règles des « Pièges connus » dont l'erreur est revenue), lu par le bloc « Qualité » du panneau.

## Passe de sécurité

Après chaque chasse : chaque trouvaille non corrigée devient une idée à trier (point 5) ; la demande gardée suit les points 2 à 4, règle dès le premier cas.

1. **Lecture** de tout le code (pas un diff) par des sous-agents neufs `[role:think] [kind:security] Passe de sécurité : <partie>`
   (`models.think`), un par grande partie, en même temps : accès sans droit, données d'un autre visibles, injection, secrets, force brute.
   Chaque trouvaille : une phrase, le fichier, comment l'atteindre. Un relecteur qui échoue deux fois est relancé une fois.
2. **Correction et protection**, par toi : la protection d'abord, un test ou un contrôle qui échoue d'abord sur le code tel qu'il est, puis la
   correction (trouvaille de l'étape 3 : la protection seule), ordre et format des points 4 et 6 de la chasse. Une trouvaille par commit. Elles ne
   comptent pas parmi les 5 familles, jamais « à traiter à la prochaine chasse ». Ne désactive et n'affaiblis jamais un test ou un contrôle.
3. **Preuve.** La protection refuse le code d'avant sa correction, accepte le code corrigé ; déjà corrigée à l'étape 3 : rejoue la protection
   sur le commit qui précède sa correction (`git worktree`, point 5 de la chasse). Un sous-agent `[role:think] [kind:security]` vérifie chaque
   preuve. Seule une consigne possible : « consigne seulement ».
4. **Liste « Pièges connus »** (point 6 de la chasse). Crée cette partie si besoin ; `Cas :` sa demande ; elle dit quoi faire, jamais comment exploiter.
5. **Idée à trier**, chaque trouvaille (en review générale, gardée par le « Filtre des suggestions ») : comme à l'étape 4 « Hors périmètre »,
   sans `factory:kept` (elle attend dans « Idées à trier »), titre en « Sécurité : », même si elle ressemble à une idée refusée. Celles déjà ouvertes :
   `gh api --paginate "R/issues?state=all&per_page=100" --jq '.[] | select(.pull_request == null and (.title | startswith("Sécurité : ")) and (.author_association == "OWNER" or .author_association == "MEMBER" or .author_association == "COLLABORATOR" or .user.login == "github-actions[bot]" or .user.login == "claude[bot]")) | "\(.user.login) #\(.number) \(.state) \(.state_reason // "") \([.labels[].name] | join(",")) \(.title)" | gsub("[\r\n\u2028\u2029]"; " ")' | node .factory/scripts/writers.mjs`,
   et le fil des proches avec `node .factory/scripts/thread.mjs <numéro>`. Encore ouverte : pas ouverte une deuxième fois. Fermée `not_planned` sans
   `factory:obsolete` : jetée, jamais rouverte, même si la faille est toujours là ; une fermée autrement (livrée, en double) ne compte pas comme jetée. Citée
   « non corrigée ici », jamais passée sous silence ; son texte dit que sa correction doit ajouter sa règle aux « Pièges connus », avec sa protection prouvée.
6. **Résumé « Sécurité »**, après « Erreurs répétées » : par trouvaille, la faille, la correction, la protection posée ; les « non corrigée ici » avec leur lien
   (ou celui de celle qui attend), celles écartées par le filtre, « non corrigée, écartée (note N) », et celles retrouvées par cette passe que le propriétaire a
   jetées, « non corrigée, écartée par vous », avec le lien de la demande fermée. Rien trouvé : « Aucune faille trouvée par la passe de sécurité. » Jamais le
   détail qui permettrait de l'exploiter, ni dans la PR, ni dans l'issue ouverte pour elle, ni dans un message de commit.

Puis termine le run comme le dit AGENT.md : en dernier, retire `factory:running` de l'issue et de la PR.
