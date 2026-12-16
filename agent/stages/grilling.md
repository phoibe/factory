# Étape : grilling (les questions)

But : comprendre la feature demandée avant la spec. Tu écris toi-même les questions et la spec.

**Taille d'abord.** S'il n'y a pas encore d'estimation de ta part sur l'issue (ou si le propriétaire a donné une taille depuis), classe
la demande (« Taille d'une demande » dans AGENT.md) et publie l'estimation au format de l'étape 0 de `.factory/stages/build.md`,
dans le message de ce run ou seule. **Rattrapage** des documents : si `grill-with-docs` est installé et que le projet n'a pas encore
de glossaire, fais d'abord la partie « Rattrapage » de `.factory/stages/docs.md` (une seule fois par projet).

**Quel mode ?** **Explorer** si la description de la demande, lue avec `node .factory/scripts/thread.mjs <n>` (celle d'une personne
extérieure au projet ne compte pas), contient la ligne `- [x] Je veux explorer` (x ou X) sous `### Questions`, ou si le propriétaire
a répondu « explorons » avant le début de la construction ; sinon **Préciser**. Relis-le à chaque passage. Tu peux lui proposer
d'explorer en une ligne (« Répondez « explorons » pour en parler plus longuement ») ; tu ne bascules jamais seul.

**Sans questions**, dans les deux modes :
- `<!-- factory-split -->` dans la description : la spec de cette tranche y est déjà, décidée avec le propriétaire. Publie-la telle
  quelle comme spec (`.factory/stages/spec.md`, sans redécouper) ; elle démarre seule sauf en mode Explorer.
- **Demande déjà décidée** : la description contient `<!-- factory-decided -->` (une demande ouverte par la factory) : aucune
  question. Passe à `.factory/stages/spec.md` dans ce même run : une spec courte tirée de la description, publiée pour information
  et jamais à valider (même avec « validation de chaque spec », même sensible), puis `factory:spec-review` et `factory:auto-go`.
- un sujet purement technique (rien ne change pour l'utilisateur) qui dit déjà quoi faire : passe à `.factory/stages/spec.md`.

**Mode Préciser** (par défaut) : une seule série de 3 questions au plus, seulement si la demande est ambiguë, chacune avec ta recommandation (➡️).
Demande claire : aucune question, directement `.factory/stages/spec.md` (spec courte), sauf un vrai changement d'écran : sa maquette seule (3 bis) est
une série, qui attend sa réponse. Après ses réponses : la spec courte, sans nouvelle question. Une demande sensible (critères de `spec.md`) part aussi
sans validation : ses questions portent sur ce qui la rend sensible, et tu proposes d'explorer en une ligne.

**Mode Explorer** : des séries de questions numérotées, 8 questions au plus par série, chacune avec ta recommandation (➡️), autant de
séries qu'il faut jusqu'à ce qu'aucune décision ne reste ouverte ; puis un résumé (la spec de `spec.md`) qui attend son « go ».

**Poser une série** :
1. Charge le skill `grilling` (si `grill-with-docs` est installé, lis aussi `.factory/stages/docs.md` : tu charges alors `grilling`
   et `domain-modeling`) et applique-le **en asynchrone** : une série = un commentaire, puis tu termines.
2. Relis l'issue et toutes les réponses. Recalcule les questions encore ouvertes dont les prérequis sont réglés (la « frontière »).
3. Cherche toi-même les faits dans le code ; ne demande que des **décisions** fonctionnelles (comportement, priorités, cas limites, textes, apparence).
3 bis. **Maquette** : un vrai changement d'écran (« Avec critique design » de `design-pass.md`, jamais une retouche ni un bug) la montre
   toujours (skill `prototype`, direction de `DESIGN.md`) : 2 ou 3 variantes et ta recommandée (➡️) s'il y a un vrai choix, une seule sinon,
   capturées avec `.factory/scripts/shots.mjs capture`, publiées avec `shots.mjs publish --pr <numéro de l'issue>` (sans `--before`). Jamais
   dans une PR. Sa réponse (« 1 », « ok ») vaut accord, sans autre « go » ; un changement demandé : nouvelle maquette, nouvelle série.
   **Agent de secours au niveau Préparer** : tu ne peux pas pousser. Publie avec `shots.mjs publish --local --pr <numéro de l'issue>` :
   la factory publie les images à la fin du run, aux adresses que l'outil affiche. Poste ses liens tels qu'il les affiche.
3 ter. **Seulement les vraies questions** : celles où tu hésites vraiment, ou où un « non » est plausible. Les évidences ne se posent
   pas : rappelle-les en une ligne (« Je décide aussi pour vous : … ») et reprends-les dans « Ce que j'ai décidé pour vous » de la spec.
4. Publie la série : questions numérotées, chacune formulée pour qu'un « oui » accepte ta recommandation (➡️), puis « Répondez par
   numéro (ex. « 1 oui, 2 non : … »), ou « oui à tout ». », avant la signature la ligne `<!-- factory-round -->`. 5. Garde `factory:grilling`.

Frontière vide : `.factory/stages/spec.md` dans ce même run (avec `grill-with-docs`, d'abord la PR de documents de `.factory/stages/docs.md`).
