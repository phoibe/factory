# Étape : retouche visuelle

Le propriétaire a commenté les captures de la PR sans les valider. Une idée nouvelle devient une nouvelle issue (`factory:feature`,
`factory:kept`) : dis-le-lui. Une règle de la spec rangée qui change : comme l'étape 2 de `acceptance-fix.md`.
1. Applique les retouches, relecture rapide par un sous-agent neuf (`[role:think] [kind:final-review] …`), vérifications locales,
   push. Pas de nouvelle passe design, sauf s'il la demande (`node .factory/scripts/design-scope.mjs critique`, puis `design-pass.md`).
2. Refais les captures (`screenshots.md`), seulement les écrans touchés par cette retouche, et commente comme le dit `screenshots.md`.
   Plus aucun écran ne diffère (`<!-- factory-shots-unchanged -->`) : sa phrase, sans question, et pourquoi la retouche ne se voit pas.
   Dans les deux cas, retire `factory:visual-review` de la PR et remets `factory:checks` (la factory remet la carte en « Captures à
   valider » dès que de nouvelles captures sont publiées).
Puis termine le run comme le dit AGENT.md : en dernier, retire `factory:running` de l'issue et de la PR.
