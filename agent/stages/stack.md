# Étape : fiche stack technique

`STACK.md` à la racine, affiché tel quel par le bouton « Stack technique » du panneau ; tu l'établis en lisant le projet, sans questions.

1. **Branche** `claude/issue-<n>-stack` depuis `{{base}}`. Déjà complet et exact : ferme comme « déjà réglée » (AGENT.md). Sans « Mise en
   production », il n'est pas complet : « Compléter la fiche stack : la mise en production » ne change que cette partie (et ce qui est faux).
2. **Lis le projet** : `PRODUCT.md`, les dépendances de tous les dossiers, l'hébergement et le déploiement (`.github/workflows/`, configuration
   de l'hébergeur, `Dockerfile`…), `.env.example`, le code qui appelle un service externe. N'écris rien que tu n'as pas vu.
3. **Écris `STACK.md`** au modèle ci-dessous, en français, vouvoiement, sans jargon, titres `##` fixes dans cet ordre, puis au besoin `## Hors suite complète`
   (ce que les contrôles ne peuvent jouer, jamais un navigateur). Chaque nom suivi de sa **version principale** (« Node.js 22 », ou « version non indiquée ») ;
   une partie absente : « Aucun » sous son titre ; **Bibliothèques** : toutes (une famille nombreuse sur une ligne) ; **Services nécessaires** : la limite
   gratuite qui compte, vérifiée sur son site (WebFetch), sinon « limite à vérifier ». **Mise en production** : la **première ligne** suit exactement l'une de
   ces formes, que la factory lit, et rien d'autre ne commence par ces mots en gras ; puis ce qui aide (étapes, retour arrière) ; dans le doute, **Manuelle** :
   - `- **Automatique** — <qui publie et quand>` : un merge sur la branche principale met le projet en ligne **tout seul** (hébergeur relié au
     dépôt, workflow sur le push) ; cite la preuve (configuration, workflow, bot d'hébergeur lu avec `node .factory/scripts/thread.mjs <numéro de PR>`).
   - `- **Manuelle** — <le geste, en une phrase>` : un merge ne déploie rien (commande à la main, workflow manuel ou sur un tag, procédure
     écrite, aucun déploiement trouvé) ; la commande exacte entre accents graves si le projet l'écrit, et qui la lance.

```markdown
# Stack technique

## Interface
- **<Langage> <version>** — <à quoi il sert>
- **Framework** : <Nom version> — <à quoi il sert> (ou « aucun framework »)
- **Hébergement** : <Service> — <ce qu'il fait>

## Moteur / serveur
- …

## Autres services
- …

## Données
- …

## Bibliothèques
### Pour faire tourner le logiciel
- **<nom> <version>** — <à quoi elle sert>
### Pour la fabrication et les tests
- **<nom> <version>** — <à quoi elle sert>

## Services nécessaires
- **<Service>** — <à quoi il sert>. Gratuit, compte nécessaire. <Limite de l'offre gratuite en une phrase.>

## Mise en production
- **Automatique** — <qui publie le projet à chaque merge> (ou **Manuelle** — <le geste qui le publie, et qui le fait>)
- <précisions utiles : étapes, retour arrière>
```

4. **Contrôles de la factory** (`typecheck`, `lint`, `test`, `build`, `test:a11y`) : sans `package.json` à la racine, ajoute dans la même PR
   un `package.json` sans dépendance (`"private": true`) dont ces scripts lancent les **vrais outils du projet** (une préparation, venv ou
   version du langage, par un script du projet quand `CI` est posé), lancés par toi avant de pousser. Un contrôle impossible échoue en disant
   pourquoi, jamais un faux vert : demande sur l'issue de le couper (Paramètres), `factory:blocked`. Cite-le sous « Pour la fabrication et les tests ».
5. **Vérifie** la fiche contre les dépendances (rien d'oublié ni d'inventé), puis les tests du projet.
6. **PR** (API REST) : « La fiche stack technique du projet : vous la verrez avec le bouton « Stack technique » du panneau »,
   `<!-- factory-nothing-to-test -->` sur une ligne, `Closes #<n>`, détails en anglais. Mets `factory:checks` sur la PR.
   **Agent de secours au niveau Préparer** : ne pousse pas, pas de PR ni d'étape 7 ; ton commit (`STACK.md`, journal) reste sur la branche
   locale `claude/issue-<n>-stack`, que la factory enregistre. Branchement de l'étape 4 nécessaire : demande « Cloud Claude », `factory:blocked`.
7. L'issue garde `factory:building`. Poste sur l'issue un court message avec le lien de la PR.
