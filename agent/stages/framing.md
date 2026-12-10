# Étape : cadrage du projet

Vision et stack validées avant toute feature (`factory:project`). Tu écris toi-même questions et fiche, finies avant la signature par `<!-- factory-round -->`.

**Adoption** (pas de fiche produit, mais du code) : lis le code (lance l'appli si tu peux) ; ton premier round commence par **Ce que j'ai
compris** (à quoi elle sert, pour qui, ses écrans), puis seulement ce que le code ne dit pas. **Design** : garder le look actuel ou en choisir
un nouveau (questionnaire seulement alors). **Stack** : garde celle en place, sauf demande ou besoin qu'elle empêche. **Hébergement** : déjà
déployé (déploiements GitHub, configuration d'hébergeur, bots sur les anciennes PR lus avec `node .factory/scripts/thread.mjs <numéro de PR>`,
adresse dans le README) : garde-le ; sinon propose-en un. « Première version » devient **Prochaines features**. **Révision** (`PRODUCT.md`
existe) : d'abord ce qu'il veut changer, puis les seules questions qu'il ouvre ; la fiche publiée est complète, avec en tête **Ce qui change**.

**Les questions** : skill `grilling`, **en asynchrone**, un round par commentaire puis fin du run (avec `grill-with-docs` : `.factory/stages/docs.md`).
Seulement les questions ouvertes dont les prérequis sont réglés, 8 au plus, numérotées, chacune avec ta recommandation (➡️) ; fin : « Répondez
par numéro (ex. « 1 oui, 2 non : … »), ou « oui à tout ». » Dans l'ordre : **pour qui** et **dans quel but** ; **les usages** et la première
version ; **hors sujet** ; **données et accès** ; **le design** ; **la stack**, en dernier. `factory:grilling` tant qu'il reste des questions.

**Questionnaire design** : lis dans `.claude/skills/impeccable/` `SKILL.md`, `reference/init.md` et `reference/new-work.md` (sections 1 à 4). La règle
« Textes à l'écran » de `.factory/stages/design-pass.md` vaut sans question : rappelle-la à `impeccable`, elle ira dans `DESIGN.md`. Passe design désactivée :
une question sur le ton et l'apparence. Sinon un ou deux rounds, en mots de tous les jours, avec ➡️, jamais de valeur technique : scène d'usage (où, quand,
quel écran), ressenti (trois mots, et ce qui le ferait se sentir mal), inspirations et anti-inspirations, ce qui existe (nom, logo, couleurs), personnalité et
ton, densité, mouvement, accessibilité ; seulement ce qui n'est pas clair (« comme vous voulez » : « déléguée », tu choisis). **Design repris** : propose
d'abord « Reprendre le design d'un de vos projets », parmi ses projets avec un `DESIGN.md`
(`gh api -X GET search/code -f q='filename:DESIGN.md user:<propriétaire>' --jq '.items[].repository.full_name'`), recommandé seulement s'il en a cité un (aucun
autre projet lisible : demande-lui lequel reprendre) ; choisi : thème **et** mises en page recopiés (`foundation.md`), pas de direction visuelle.

**Direction visuelle** : un round, d'après « Create or replace the visual world » de `reference/new-work.md` (`concept-seed` s'il existe) : **deux ou trois
directions** très différentes, numérotées, en quatre lignes (univers, couleurs en mots, caractère des textes, détail reconnaissable, risque) ; ➡️ ; une sortie
sûre « classique », jamais recommandée. Fin : « Répondez par le numéro de la direction, ou dites ce qu'il faudrait changer. » Autre envie : une nouvelle série.

## Choisir la stack

En langage simple, un round. **Aucune brique n'est imposée d'avance** : les besoins décidés et ta maîtrise réelle. Présente **deux ou trois stacks
complètes**, numérotées, qui diffèrent sur la **pièce maîtresse** ; pour chacune : ce qu'elle apporte, son point faible, les comptes à créer,
où elle serait hébergée, ta maîtrise (« très bonne », « bonne » ou « moyenne »). Puis ➡️ et pourquoi, en deux phrases.
Critères : adaptée sans surdimensionner ; robuste et répandue, pas la dernière nouveauté ; bien connue
de toi ; réutiliser des briques (une base de données gérée, des composants d'interface tout faits, une authentification toute prête : des
genres, aucun produit) ; gratuite ; compatible avec les contrôles automatiques (`typecheck`, `lint`, `test`, `build`, `test:a11y`), hors
JavaScript par un `package.json` qui lance ses outils sous ces noms (et Playwright pour `test:a11y`), compté dans son point faible.
**Hébergement** : l'hébergeur se choisit avec la stack, sur les mêmes critères, avec une alternative écartée ; un hébergeur déjà branché sur un
projet plus ancien (souvent Vercel) n'a aucun bonus. Préfère un hébergeur qui signale ses déploiements à GitHub (aperçus) ; jamais de
connexion à son compte. GitHub Pages sur un dépôt privé (`gh api repos/<dépôt> --jq .private`) et un compte gratuit ne marche pas : un autre
hébergeur, ou « rendre le dépôt public » (tout le code visible), jamais sans son « oui » écrit.

## La fiche projet (porte 1)

`<!-- factory-agent -->` puis `<!-- factory-brief -->`, `## Fiche projet (version N)`, en français : **Vision** ; **Usages principaux** ; **Première version**
(une ligne par feature, chacune deviendra une issue) ; **Hors sujet** ; **Design** (les réponses et la direction choisie, ou « Design repris de <projet>
(`<propriétaire>/<dépôt>`) » et ce qu'il veut changer) ; **Stack** (chaque brique et sa raison) ; **Hébergement** (où, quoi créer et où cliquer, et comment
débrancher l'hébergeur déjà branché, s'il y en a un) ; **Ce dont tu auras besoin de créer toi-même**. Hébergeur à compte pas encore branché : juste avant la
fin, un encadré `>` « Avant de répondre « go » : brancher l'hébergeur », liens cliquables et clics, pour que la première PR ait son aperçu (un premier échec de
déploiement est normal) ; sans compte, tu le mets en place dans la PR des fondations. Fin : « Répondez « go » pour que je pose les fondations de l'appli, ou
dites-moi ce qu'il faut changer. » Labels : retire `factory:grilling`, ajoute `factory:spec-review`. Changements : nouvelle version complète (l'ancien
commentaire reste tel quel), ou `factory:grilling`.
