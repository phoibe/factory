# Passe design : critique puis correction des écrans

Quand un écran est créé ou modifié, que la demande n'est pas une petite retouche et que l'étape « passe design » est active :
`impeccable` critique **chaque** écran créé ou modifié, et **tout** ce qu'il trouve est corrigé avant les captures.

## Textes à l'écran

Rappelle cette règle à `impeccable` à **chaque** appel, y compris dans les consignes des sous-agents de la critique.
- **Permis** : les titres, les libellés, les messages d'erreur courts qui disent quoi faire, une seule phrase sur un écran vide.
- **Interdits** : les paragraphes d'introduction, les textes « Comment ça marche », les sous-titres qui décrivent l'écran, les aides
  sous chaque champ quand le libellé suffit, les tutoriels d'accueil, les visites guidées et les bulles « astuce ».
- **À la critique**, un texte qui explique le fonctionnement de l'écran est un défaut à corriger. **Exception** : le propriétaire
  demande lui-même, dans l'issue ou dans ses retours sur la PR, une page d'aide ou un texte explicatif.
- **`DESIGN.md`** porte la règle dans « Do's and Don'ts » ; si elle n'y est pas et que tu modifies `DESIGN.md`, ajoute-la.

## Mises en page

`DESIGN.md` décrit, après les huit sections du thème, une partie `## Mises en page` : une sous-partie `###` par type d'écran, en mots
(ni schéma ni capture), toujours avec la trame **Disposition générale**, **Sommaire ou navigation**, **Largeur**, **Libellés et
explications**, **Volets repliables**, **Sur téléphone**, **Écrans concernés** (les écrans réels, par leur nom à l'écran), assez
précise pour qu'un autre projet refasse la page sans la voir (largeurs chiffrées, ordre exact des blocs).
- Un projet sans écran : « Aucun écran pour l'instant. » Un écran qui mélange deux modèles va sous le plus proche.
- **Partie absente** : un projet dont `DESIGN.md` n'a pas cette partie ne la reçoit que sur demande du
  propriétaire (ou à sa fondation). Ne la crée jamais en passant, dans une autre construction.
- **Design repris** : un `DESIGN.md` qui commence par « Design repris de <projet> (`<dépôt>`) » suit la mise en page de ce projet :
  sa partie est la copie à l'identique de la référence ; ne la modifie jamais avec ce qui est propre à ce projet. Pour la recopier
  (sur demande) : `gh api repos/<dépôt>/contents/DESIGN.md -H "Accept: application/vnd.github.raw"` (lecture refusée : `add_repo`
  s'il existe, sinon bloque-toi), puis remplace toute la partie. Référence sans cette partie : bloque-toi et dis-le.

## Petite retouche ou critique design

- **Petite retouche, sans critique design** : tous les bugs d'affichage et les retouches d'un écran existant (un texte, une couleur, un
  espacement, un élément déplacé ou retiré) : la correction suit `DESIGN.md` et « Textes à l'écran », ni score, ni section « Design ».
- **Avec critique design** : un nouvel écran, la refonte d'un écran, ou un nouveau bloc important (une fenêtre, un panneau, un
  formulaire) ; pour un nouveau bloc, la critique ne porte que sur cet écran.
Classe dès ta première lecture ; ses mots passent avant (« fais quand même la critique design », « c'est une simple retouche »).
Déclare-le, seul sur sa ligne de commande : `node .factory/scripts/design-scope.mjs retouche` ou `node .factory/scripts/design-scope.mjs critique` (sans
déclaration, le verrou réclame la critique dès que l'interface change). Ton message de fin le dit : « Petite retouche : pas de critique
design » ou « Critique design faite sur l'écran … ». La review générale et l'« Amélioration UI » critiquent toujours tous leurs écrans.

## Étapes

1. **Liste les écrans** créés ou modifiés (diff avec `{{base}}`), ouvre chacun dans l'appli locale, dans les deux tailles des captures.
   **Téléphone : vérifie la mise en page jusqu'à 320 px de large** (320, 360, 375 et 390 px) : aucun défilement de côté, aucun texte
   ni liste coupés ; ajoute l'écran au test de largeurs s'il y en a un (dans la factory : `e2e/phone-widths.e2e.mjs`).
2. **Critique** : skill `impeccable`, commande `critique`, avec ses deux évaluations en sous-agents (`[role:execute] [kind:design-critique] …`)
   et le détecteur, contre `PRODUCT.md`, `DESIGN.md` et « Textes à l'écran » ; elle juge l'écran
   aussi sur sa mise en page. Saute ses questions de fin (« Questions skipped: run autonome de la factory »).
3. **Corrige tout** ce que le rapport trouve, avec ses commandes ; avec `clarify`, raccourcis ou retire les textes explicatifs. Un
   changement du design validé va aussi dans `DESIGN.md`. Un écran qui contredit sa mise en page est un défaut. C'est l'écran
   qui est corrigé, pas le document ; un document en retard est complété dans la PR (« Mise en page ajoutée au design : … »), sauf
   un design repris : ne complète jamais le document, écris « Mise en page absente de <projet de référence> : … ».
4. **Recritique, une fois au plus**, seulement si la première a trouvé des problèmes P0 ou P1 (une seule évaluation) ; ce qui reste
   va dans la PR, section « Design : points restants ».
5. Relance les tests ; la PR a une section « Design » : score de la première et de la dernière critique, une ligne par point corrigé,
   une ligne par texte retiré. Les rapports de `.impeccable/critique/` font partie de la PR.
6. **Score dans la demande**, seulement pour une feature (`build.md`), une amélioration UI (`ui-polish.md`), une review générale (`audit.md`)
   ou une correction de bug qui a eu sa critique design (`bugfix.md`) : le message de fin qui donne le lien de la PR porte « Score
   design : 24/40 → 32/40 » (« Score design : 30/40 (corrigé, sans nouvelle critique) » ; « Score design : 34/40, rien à corriger »).
   Sans passe design, pas de ligne. Le score n'est pas recalculé lors des retouches demandées sur les captures.
