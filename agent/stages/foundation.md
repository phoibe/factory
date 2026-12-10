# Étape : fondations du projet

La fiche projet est validée (dernier `<!-- factory-brief -->`) : pose le socle de l'appli jusqu'à une PR, sans feature.
**Révision** (`PRODUCT.md` ou `docs/PRODUCT.md` existe) : branche `claude/issue-<n>-revision` ; `PRODUCT.md` à jour à la racine et, selon le changement,
`DESIGN.md` et `.impeccable/` (étape 3) ou `stack` de `factory.config.json`, sans toucher au code ; ce qui demande du code devient une issue (étape 9) ou
complète celle qui le couvre. PR (« La fiche produit mise à jour : … »), `factory:checks` ; sur l'issue, lien de la PR et issues créées.

**Adoption** (du code, pas de fiche produit) : ne refais pas l'appli et ne change pas son comportement. Branche `claude/issue-<n>-adoption`
depuis la branche par défaut ; `PRODUCT.md` (étape 2) et `stack` ; look gardé : skill `impeccable`, commande `document`, `DESIGN.md` (« Textes
à l'écran », « Mises en page » des écrans existants ; « Design repris » de `design-pass.md` s'il suit un autre projet) et `.impeccable/design.json` ;
nouveau look : documents de l'étape 3 et une issue « Appliquer le nouveau design ». Seulement ce qui manque pour que les six scripts (étape 5)
existent et passent ; hébergeur pas encore déployé : étape 5. Un contrôle rouge à cause du code existant : corrige le petit, sinon une issue
`factory:bug` par problème, expliquée dans la PR. `STACK.md` d'après le code, issues des **Prochaines features** (étape 9), PR (« L'entrée du
projet dans la factory : … ») : captures si l'écran change, sinon `factory:checks` directement. Sinon (projet vide) :

1. **Branche** `claude/issue-<n>-foundation` depuis `{{base}}`.
2. **Fiche produit** : `PRODUCT.md`, en français, fidèle à la fiche, au format de `impeccable` (`reference/init.md`, étape 4), plus « Première version »,
   « Hors sujet » et « Stack ».
3. **Documents de design** (skill `impeccable`) : `DESIGN.md` au format de `reference/document.md` (jetons, les huit sections, « Do's and
   Don'ts » nourri des anti-inspirations et de la règle « Textes à l'écran » de `.factory/stages/design-pass.md`), puis sa partie « Mises en page »
   (page d'accueil) ; `.impeccable/design.json` ; `.impeccable/config.json` avec `"buildPath": "code"`. Seule source des couleurs et polices.
   **Design repris** : lis ces deux fichiers du projet cité (`gh api repos/<dépôt>/contents/<fichier> -H "Accept: application/vnd.github.raw"` ;
   refusé : `add_repo` s'il existe, sinon bloque-toi) et recopie-les à l'identique, thème **et** « Mises en page », seuls le nom et ce que la fiche
   demande changés, avec en tête de `DESIGN.md` la ligne « Design repris de <projet> (`<dépôt>`) ». Le nouveau projet ne reste pas lié à l'autre.
4. **Stack** : seulement `stack` de `factory.config.json`, en une phrase.
5. **Squelette**, versions stables récentes : jetons de `DESIGN.md` dans le thème, polices chargées ; une page d'accueil (nom de l'appli et sa
   phrase) ; les scripts `typecheck`, `lint`, `test`, `build`, `test:a11y` (Playwright + axe-core) et `test:e2e` (Playwright, `e2e/`, « j'ouvre
   l'appli et je vois sa page d'accueil »), verts, `e2e/smoke-routes.txt` ; `STACK.md` (`.factory/stages/stack.md`) ; `README.md` (ci-dessous) ;
   **l'hébergeur retenu** : sans compte (par exemple GitHub Pages), mets-le en place toi-même (workflow, réglages) ; pour Pages, revérifie que le
   dépôt est public (`gh api repos/<dépôt> --jq .private`, jamais de changement de visibilité ; privé : pas de Pages, ouvre la PR et dis-le-lui),
   environnement nommé exactement `github-pages` ; un réglage refusé : le clic exact et son lien dans la PR. Avec compte : seulement la configuration
   (déclare le type d'appli de la stack choisie, si l'hébergeur le demande), jamais de connexion à son compte. Un service à créer par lui attend.
6. **Revue de code** et **passe design** comme dans `.factory/stages/build.md` (étapes 5 et 6, sur la page d'accueil), puis les six scripts.
7. **PR** (API REST) : résumé en français (« Les fondations de l'appli : … »), `Closes #<n>`, détails techniques en anglais. **Hébergeur pas
   encore branché** (aucun déploiement : `gh api "repos/<dépôt>/deployments?per_page=1"`, aucun commentaire de son bot, lu avec
   `node .factory/scripts/thread.mjs <numéro de PR>`) : PR quand même, sans aperçu, en redonnant les liens et clics de la fiche.
8. **Captures** (si active) : `.factory/stages/screenshots.md` (pas de « avant ») ; copie `/tmp/shots/after/accueil--desktop.png` (`--tablet` pour un
   projet tablette) dans `docs/readme/accueil.png`, poussée avec la PR ; puis `factory:checks` (elle pose elle-même `factory:visual-review`).
9. **Issues de la première version** : une par feature, titre et texte en français (« Feature : … »), `factory:feature` et `factory:kept`.
10. L'issue garde `factory:building`. Message : le lien de la PR et les issues créées, à lancer d'un « go » une fois les fondations en ligne.

**Présentation `README.md`** (jamais pour la factory elle-même : `repo` et `factory` du payload sont le même dépôt) : en français, vouvoiement, courte
(une minute de lecture), rien d'inventé. Tu n'ajoutes jamais de licence. Titres dans cet ordre, une partie sans objet sautée : `# <Nom>` et une ou deux
phrases ; `## À quoi sert <nom>` ; `## Adresse` (`gh api repos/<repo> --jq .homepage`, sinon l'hébergement ; sinon « Pas encore en ligne. »), puis, si
l'étape 8 l'a prise, la capture de la page d'accueil `![Page d'accueil de <nom>](docs/readme/accueil.png)` ; `## Ce que vous pouvez faire` (une ligne
par possibilité) ; `## Lancer et tester` (commandes exactes) ; `## Licence` (seulement si elle existe).

Puis termine le run comme le dit AGENT.md : en dernier, retire `factory:running` de l'issue et de la PR.
