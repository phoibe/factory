⚠️ DEGRADED: single-context (évaluation B demandée seule par l'appelant, sans sous-agents ; revue de design puis détecteur, dans cet ordre)

# Critique B · Tableau, cartes mises de côté par la limite du forfait (#633)

Cible : `panel/screen-board.mjs` (fonction `card`), `panel/style.css` (`.doing.plan-limit`), `panel/relaunch.mjs` (`planLimitLine`).
Rendu : fixture e2e (`withPanel` + `issue`), Chromium /opt/pw-browsers/chromium, deviceScaleFactor 1, 1280×1100 et 390×844 (plus 360×800 pour les variantes), clair et sombre.
Tableau de test : #3 première carte mise de côté (bloquée, « À vous de jouer »), #5 autre carte touchée (file d'attente), #4 « Relance prévue à … » (agents au travail), #6 agent au travail, #7 spec à valider (« go »). Variantes : heure inconnue, « lundi à 9:00 », date éloignée « lundi 7 décembre à 9:00 », « reprise imminente ».
Captures : /tmp/claude-0/-home-user-factory/552c8b9a-1d49-55dc-b9fe-1b52517edd11/scratchpad/critB/ (desk-light, desk-dark, phone-light, phone-dark, var-desk, var-phone, var-phone-fix).

## Note de santé du design

| # | Heuristique | Note | Point clé |
|---|---|---|---|
| 1 | Visibilité de l'état | 3 | L'heure de reprise est là, mais coupée en morceaux (« 18:0 / 0 ») sur ordinateur |
| 2 | Langage du monde réel | 3 | « Limite du forfait atteinte » est le mot du propriétaire ; « attend votre réponse » ne dit ni quoi ni quand |
| 3 | Contrôle et liberté | 3 | « Débloquer » permet de relancer tout de suite ; attendre suffit sinon |
| 4 | Cohérence | 3 | Même forme que « Relance prévue à … » ; mais seule carte « À vous » sans ligne d'action en encre grasse |
| 5 | Prévention des erreurs | 2 | « attend votre réponse » pousse à répondre tout de suite, alors qu'une réponse avant la fin de la limite échoue à nouveau |
| 6 | Reconnaître plutôt que se souvenir | 3 | Rouge + « Bloqué » + raison sur la carte, rien à retenir |
| 7 | Souplesse et efficacité | 3 | Un toucher vers la demande, où le message détaille les deux choix |
| 8 | Esthétique et sobriété | 2 | Ligne éclatée en colonnes (« décem / bre à », « 9: / 00 ») ; sinon sobre, sans couleur ni police nouvelle |
| 9 | Sortie d'erreur | 3 | Dit ce qui se passe et quand ; le « quoi faire » est sur GitHub |
| 10 | Aide et documentation | 3 | Aucun texte d'explication à l'écran, conforme à la règle |
| **Total** | | **28/40** | **Bon, avec un défaut de mise en page visible à corriger** |

## Spécificité du design

**Revue** : le changement s'insère proprement dans le système existant. Aucune couleur, police ou composant nouveau : la mention réutilise la ligne d'état à point gris de « Relance prévue à … », la carte bloquée garde son fond rouge doux, son filet rouge et l'étiquette « Bloqué », la carte touchée reste grise dans la file. Le bleu reste sur le seul « go » de #7 (règle « une seule voix » respectée). L'estimation « Ensuite ~… de travail » disparaît des cartes mises de côté, ce qui évite une promesse fausse. Le point du projet passe au rouge pour la seule première carte, comme prévu.

**Détecteur** (`impeccable detect --json` sur le DOM du tableau rendu) : 1 avertissement `broken-image` (« <img> with no src ») : faux positif, dû à la copie du DOM hors de la page (le logo et l'avatar sont chargés par le script). Aucun motif interdit (dégradé, bordure latérale, ombre forte) trouvé. Le détecteur ne voit pas le défaut principal ci-dessous, qui n'apparaît qu'au rendu.

**Surcouche navigateur** : non injectée (évaluation sur rendu de fixture par script) ; aucune surcouche visible.

## Impression générale

Pour Pierre sur son téléphone, la carte se lit en deux secondes : rouge, « Bloqué », « Limite du forfait atteinte · reprise prévue à 18:00 », « Débloquer ». Il comprend ce qui arrive et qu'il peut ne rien faire. Deux choses gâchent : sur ordinateur (et sur téléphone dès que la date s'allonge), l'heure est coupée en deux et posée dans une colonne à part ; et la raison du blocage, la seule information utile, est le texte le plus pâle de la carte, sous un « Bloqué » rouge qui crie.

## Ce qui marche

- **Une seule carte rouge, les autres calmes.** La première carte est dans « À vous de jouer », les cartes touchées ensuite sont grises dans la file, sans « Bloqué » ni rouge, avec la même mention : Pierre voit d'un coup d'œil qu'il n'y a qu'une chose qui le concerne.
- **Une phrase courte et factuelle**, sans explication du fonctionnement : le mot « forfait » est le sien, l'heure est en chiffres à chasse fixe, le jour s'ajoute seulement quand il le faut (« lundi à 9:00 »), « reprise imminente » couvre l'heure dépassée.
- **Pas de fausse estimation** : la ligne « Ensuite ~… min de travail des agents » disparaît tant que la carte est de côté ; « Relance prévue à … » reste distincte pour les échecs passagers.

## Problèmes prioritaires

### [P1] L'heure et la date se cassent en colonnes dans la mention
- **Quoi** : `.doing` est en `display: inline-flex` ; `monoNumbers` entoure les chiffres d'un `<span>` mono, si bien que le texte et chaque nombre deviennent des éléments flex séparés. Quand la ligne ne tient pas, chaque morceau se rétrécit dans sa propre colonne : « Limite du forfait atteinte · reprise prévue à » à gauche et « 18:0 / 0 » à droite sur ordinateur (carte de 328 px, cas le plus courant, clair et sombre, sur la carte rouge comme sur la grise) ; sur téléphone 360–390 px, « lundi à » / « 9:0 / 0 », et la date éloignée éclate en quatre colonnes : « reprise prévue lundi » | « 7 » | « décem / bre à » | « 9: / 00 ».
- **Pourquoi c'est grave** : l'heure de reprise est la seule information qui dit à Pierre s'il doit agir ; « 18:0 / 0 » se lit mal, « décem/bre » fait cassé.
- **Correction** : dans `card()`, entourer le texte d'un `<span>` comme le fait déjà la ligne d'attente (`waits`) : `el('p', { class: 'doing plan-limit' }, el('span', { class: 'dot', 'aria-hidden': 'true' }), el('span', {}, planLimit))`. Le texte et les chiffres mono restent alors en ligne et passent à la ligne entre les mots (vérifié en page : « … reprise prévue lundi / à 9:00 », « … lundi / 7 décembre à 9:00 »). Pour garder le point en haut de la première ligne : `.doing.plan-limit { align-items: baseline; }` (ou `flex-start`). Faire de même pour `.doing.relaunch` (écart double visible aujourd'hui : « Relance prévue à␣␣15:29 »). Ajouter à `e2e/plan-limit.e2e.mjs`, sur une carte de 328 px et à 360 px avec la date éloignée, une vérification que chaque nombre mono tient sur une seule ligne (`getClientRects().length === 1`) et que la ligne n'a qu'un seul enfant texte en plus du point.
- **Commande** : /impeccable layout

### [P2] Sur la carte rouge, la raison est le texte le plus discret
- **Quoi** : sur une carte « À vous de jouer », la mention remplace la ligne d'action en encre grasse (« Débloquez l'agent → ») mais garde le style des cartes qui n'attendent rien : 13 px, gris discret, maigre. La carte se lit « Bloqué » (rouge gras) puis une ligne grise.
- **Pourquoi** : Pierre doit comprendre *pourquoi* c'est bloqué et *si* il doit faire quelque chose ; c'est exactement ce que dit la mention, et c'est ce qu'on voit le moins. Toutes les autres cartes « À vous » ont leur phrase principale en encre.
- **Correction** : garder le gris seulement hors de « À vous de jouer » : remplacer la règle par `.doing.relaunch, .ticket:not(.yours) .doing.plan-limit { color: var(--muted); font-weight: 400; }` et laisser `.ticket.yours .doing.plan-limit` en encre (`var(--text)`, 600 comme `.doing`). Aucune couleur nouvelle.
- **Commande** : /impeccable typeset

### [P2] « attend votre réponse » invite à répondre trop tôt
- **Quoi** : quand Claude n'a pas donné d'heure de fin, la carte dit « Limite du forfait atteinte · attend votre réponse ». Le message de la demande dit pourtant « Quand la limite sera passée, répondez ici » : une réponse immédiate relance une tâche que Claude refusera encore (nouvelle pause).
- **Pourquoi** : sur téléphone, Pierre lit « attend votre réponse », touche « Débloquer » et répond « réessaie » tout de suite ; la carte repart, rebute, revient. La couleur rouge et la place dans « À vous de jouer » disent déjà qu'elle l'attend ; la seconde moitié de la mention n'apporte que l'ambiguïté.
- **Correction** : dire le fait manquant à la place : « Limite du forfait atteinte · fin inconnue » (ou « · heure de reprise inconnue »). C'est un écart au libellé écrit dans la spec (point 3) : à faire valider par le propriétaire, ou garder le libellé de la spec et accepter le risque.
- **Commande** : /impeccable clarify

### [P3] « Débloquer » sur une carte qui se débloquera seule
- **Quoi** : avec une heure connue, la carte dit « reprise prévue à 18:00 » et propose « Débloquer » ; le bouton ouvre la demande, où le message propose d'attendre ou de changer de moteur.
- **Pourquoi** : léger doute « dois-je débloquer ? ». Le bouton est juste (répondre relance tout de suite), et la mention dit que rien n'est obligatoire ; acceptable en l'état.
- **Correction** : ne rien changer maintenant ; si le doute se confirme à l'usage, libellé « Relancer » pour ce seul cas (un mot, pas d'explication).
- **Commande** : /impeccable clarify

## Signaux d'alerte par persona

**Pierre (propriétaire, non technique, regarde son téléphone quelques secondes)** : le rouge et « Bloqué » lui disent « à vous », la ligne grise lui dit « rien à faire avant 18:00 » ; il doit lire la ligne la plus pâle pour trancher (P2). Sur ordinateur, l'heure « 18:0 / 0 » se lit de travers (P1). Heure inconnue : « attend votre réponse » le pousse à répondre trop tôt (P2). Les cartes grises de la file portent la même mention sans rien lui demander : bien compris.

**Casey (mobile, une main)** : « Débloquer » est un petit bouton discret (32 px visibles, 44 px au doigt), sous le pouce, seul sur sa ligne ; rien ne bouge. Aucun souci.

**Sam (accessibilité)** : contraste du gris sur le fond rouge doux ≈ 5,3:1 (clair) et ≈ 5,9:1 (sombre), AA respecté ; le point est masqué aux lecteurs d'écran, la phrase est lue d'un seul tenant. « Bloqué » est un mot, pas seulement une couleur.

## Observations mineures

- Les cartes de la file mises de côté ne nomment pas la carte qui a sonné (#3) : c'est dans leur message GitHub, pas besoin à l'écran.
- La mention n'affiche jamais « · » en début de ligne après passage à la ligne une fois la correction P1 faite (vérifié à 360 px).
- Faux positif du détecteur (`broken-image`) dû à la copie du DOM hors page.

## Questions

Questions skipped: run autonome de la factory.
