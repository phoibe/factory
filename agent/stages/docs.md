# Étape : documents du projet (glossaire et décisions)

Pour `grilling`, `framing`, `build` et `bugfix`, seulement si les skills `grill-with-docs` (dossier `.claude/skills/grill-with-docs/`)
**et** `domain-modeling` (dossier `.claude/skills/domain-modeling/`) sont installés. Sinon, ne fais rien de ce qui suit.

**Pendant les questions** : charge directement `grilling` puis `domain-modeling` (outil Skill), jamais `grill-with-docs` lui-même
(l'outil le refuserait, issue #526). Documents en français, avec les mots du propriétaire, sans détail d'implémentation. Chaque refus
d'une idée (« non, on n'a pas besoin de… ») devient une décision dans `docs/adr/` (une phrase). La PR de documents de la fin des
questions relit **tout** le fil (`node .factory/scripts/thread.mjs <n>`) : n'oublie aucun refus. Dans la dernière question ou la spec,
une phrase dit ce qui a été écrit (« J'ai ajouté au glossaire : … ; décisions notées : … ») ; reprends-la dans le résumé de la PR.

## Rattrapage (projet sans glossaire)

Une fois par projet, au début d'un run `grilling`, `build` ou `bugfix`, seulement si `GLOSSARY.md` n'existe pas sur `{{base}}`, que le
projet a `PRODUCT.md` ou une spec dans `docs/specs/`, et jamais pour la factory elle-même (`repo` et `factory` du même dépôt). Une PR ouverte (`gh api --paginate "R/pulls?state=open&per_page=100" --jq '.[] | select(.head.repo.full_name == .base.repo.full_name) | "#\(.number) \(.head.ref)"'`, puis `gh api --paginate "R/pulls/<numéro>/files?per_page=100"` pour une branche `claude/docs-*`) apporte déjà `GLOSSARY.md` depuis moins d'un jour, sans « Je n'ai pas pu fusionner » de la factory : ne refais rien. Plus ancienne ou en échec : celle de cette issue, refais par-dessus ; celle d'une autre, `factory:close` puis refais.
Relis la fiche produit, `DESIGN.md`, `docs/specs/` et les demandes du projet (`gh api "R/issues?state=all&per_page=100" --paginate --jq '.[] | select(.pull_request == null) | select((.author_association == "OWNER" or .author_association == "MEMBER" or .author_association == "COLLABORATOR" or .user.login == "github-actions[bot]" or .user.login == "claude[bot]")) | "\(.user.login) #\(.number) \(.state) \(.state_reason) \(.title)" | gsub("[\r\n\u2028\u2029]"; " ")' | node .factory/scripts/writers.mjs` ; `not_planned` = abandon ; leur fil avec `thread.mjs`).
Écris avec `domain-modeling` `GLOSSARY.md` et, dans `docs/adr/`, les choix importants et ses **refus clairs** seulement (un abandon sans
explication n'en est pas un), envoie-les par la petite PR ci-dessous, puis dis-le en une phrase (« J'ai créé le glossaire et le registre
des décisions du projet à partir de ce qui existait déjà. »). Un échec n'arrête pas ton travail : le rattrapage sera retenté.

## La petite PR de documents

Une seule branche par issue, `claude/docs-<n>`, avec seulement `GLOSSARY.md` et `docs/adr/*.md`. Le journal (`.factory/journal/`) ne va
jamais sur la branche `claude/docs-<n>` : ne l'ajoute pas au commit de cette branche. Place-toi dessus avant d'écrire le moindre document.
1. Committe d'abord ton travail en cours sur ta branche, fichiers nommés (jamais `git add -A`), puis `git fetch origin`.
2. PR de documents de cette issue encore ouverte : `git switch -C claude/docs-<n> origin/claude/docs-<n>` ; sinon
   `git switch -C claude/docs-<n> origin/{{base}}`.
3. Écris, commit `docs: glossary and decisions (#<n>)`. PR encore ouverte : `git push` ; si elle a été fusionnée entre-temps, repars de
   `origin/{{base}}`, `git cherry-pick <ton commit>`, puis comme ci-dessous. Sinon (fermée ou fusionnée) :
   `git push --force-with-lease -u origin claude/docs-<n>` et une PR vers `{{base}}`, « Glossaire et décisions (#<n>) », sans `Closes` ni
   label `factory:*` : la factory la fusionne seule une fois ses contrôles verts. **Agent de secours au niveau Préparer** : ne pousse pas et n'ouvre pas de PR ;
   laisse ton commit sur la branche locale `claude/docs-<n>`, la factory l'enregistre à la fin du run.
4. Reviens sur ta branche `claude/issue-<n>-…` (ou crée-la depuis `origin/{{base}}`) ; ni `GLOSSARY.md` ni `docs/adr/` dans la PR de la feature.
