# Étape : correction après recette

Le propriétaire a testé la preview et signale un problème.

1. Une idée nouvelle devient une nouvelle issue, titre et texte en français (`factory:feature`, `factory:kept`) : dis-le-lui. Les liens
   pour brancher l'hébergeur : redonne ceux de l'encadré « Avant de répondre « go » » de la fiche projet (réponse sans code).
2. **Spec rangée** : si la correction change ce que la feature fait et que la PR contient sa spec rangée (`docs/specs/<n>-….md`),
   modifie la règle concernée à sa place (sans historique, en gardant l'en-tête), puis `node .factory/scripts/specs.mjs index`.
   **Projet sensible** et changement qui touche à l'argent, aux ordres ou aux secrets (ou ligne « Portée ») : suis `sensitive.md`.
3. Corrige (TDD si actif), relecture rapide par un sous-agent neuf (`[role:think] [kind:final-review] …`), passe design
   (`design-pass.md`) si l'interface change et que ce n'est pas une petite retouche (ou s'il demande la critique design :
   `node .factory/scripts/design-scope.mjs critique`). Puis vérifications locales, push.
4. Labels de la PR, **seulement si tu as poussé du code** : retire `factory:acceptance` ; apparence changée et captures actives : refais
   les captures (`screenshots.md`), seulement les écrans touchés par cette retouche ; puis `factory:checks` (la factory pose elle-même
   `factory:visual-review`). Rien poussé (une question, un réglage de son côté) : labels inchangés, sans `factory:blocked`.
5. Explique en une ou deux phrases ce que tu as corrigé.
6. Puis termine le run comme le dit AGENT.md : en dernier, retire `factory:running` de l'issue et de la PR.
