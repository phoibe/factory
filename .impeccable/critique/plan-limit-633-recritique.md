⚠️ DEGRADED: single-context (re-critique ciblée demandée seule par l'appelant, sans sous-agents ; revue de design puis détecteur, dans cet ordre)

# Re-critique · Tableau, cartes mises de côté par la limite du forfait (#633), après 8e69b36

Cible : `panel/screen-board.mjs` (`card`), `panel/style.css` (`.doing.plan-limit`, `.doing.relaunch`), `panel/relaunch.mjs` (`planLimitLine`, `atText`).
Rendu : fixture e2e (`withPanel` + `issue`), Chromium /opt/pw-browsers/chromium, deviceScaleFactor 1 ; 1280 et 390 (clair, sombre), variantes à 360 et 1280 (clair, sombre).
Variantes : première carte heure inconnue, autre carte « lundi à 9:00 », « lundi 7 décembre à 9:00 », « reprise imminente », autre carte heure inconnue (« reprendra avec les autres »).
Captures : /tmp/claude-0/-home-user-factory/552c8b9a-1d49-55dc-b9fe-1b52517edd11/scratchpad/recrit/ (desk-light, desk-dark, phone-light, phone-dark, var-desk-light, var-desk-dark, var-phone360-light, var-phone360-dark).
Gardés volontairement (non recomptés comme défauts) : bouton « Débloquer », libellé « attend votre réponse » de la première carte.

## Suivi des problèmes précédents

| Problème (critiques a et b) | État | Constat au rendu |
|---|---|---|
| [P1] Heure et date coupées en colonnes (« 18:0 / 0 », « décem / bre ») | **Corrigé** | Une seule ligne de texte qui passe à la ligne entre les mots ; chaque nombre mono tient sur une ligne (mesuré : `getClientRects` = 1 partout, 1280 et 360) ; le point reste sur la première ligne ; plus de double espace dans « Relance prévue à 15:37 » |
| [P2] Raison en gris maigre sur la carte rouge | **Corrigé** | Encre, 600 (mesuré rgb(14,15,17) / 600 en clair) ; se lit comme la ligne d'action des autres cartes « À vous » ; cartes de la file en gris, 400 |
| [P2] « attend votre réponse » sur les autres cartes | **Corrigé** | Les cartes de la file disent « reprendra avec les autres » ; seule la carte rouge garde « attend votre réponse » (choix assumé) |
| [P3] « Débloquer » | Gardé (choix assumé) | — |

## Note de santé du design

| # | Heuristique | Note | Point clé |
|---|---|---|---|
| 1 | Visibilité de l'état | 4 | Heure de reprise entière et lisible partout |
| 2 | Langage du monde réel | 3 | « forfait », « reprise prévue », « reprendra avec les autres » : les mots du propriétaire |
| 3 | Contrôle et liberté | 3 | « Débloquer » pour relancer, attendre suffit sinon |
| 4 | Cohérence | 4 | Ligne principale en encre sur la carte rouge comme sur les autres cartes « À vous » ; même forme que « Relance prévue à … » |
| 5 | Prévention des erreurs | 2 | Heure inconnue : « attend votre réponse » peut encore pousser à répondre trop tôt (choix assumé, risque gardé) |
| 6 | Reconnaître plutôt que se souvenir | 3 | Rouge + « Bloqué » + raison, rien à retenir |
| 7 | Souplesse et efficacité | 3 | Un toucher vers la demande |
| 8 | Esthétique et sobriété | 3 | Plus de colonnes ; reste une heure rejetée seule en début de ligne (« … prévue à / 18:00 ») |
| 9 | Sortie d'erreur | 3 | Dit quoi et quand ; le détail est sur GitHub |
| 10 | Aide et documentation | 3 | Aucun texte d'explication à l'écran |
| **Total** | | **31/40** | **Bon ; plus de défaut de mise en page bloquant** |

## Spécificité du design

**Revue** : la correction reste dans le système : aucune couleur ni police nouvelle (encre et gris existants, chiffres mono existants), point gris réutilisé. Une seule carte rouge, la file reste calme ; le bleu reste sur le seul « go ». Clair et sombre identiques en structure, contraste correct sur le fond rouge doux.

**Détecteur** (`impeccable detect --json` sur le DOM rendu, board.html) : 1 avertissement `broken-image` (« <img> with no src »), même faux positif qu'avant (logo et avatar chargés par script, DOM copié hors page). Aucun motif interdit.

**Surcouche navigateur** : non injectée (rendu de fixture par script).

## Impression générale

Les trois défauts signalés ont disparu au rendu. La carte rouge se lit maintenant de haut en bas : titre, « Bloqué », la raison en encre, « Débloquer ». Les cartes de la file se taisent. Il ne reste qu'un détail de coupure de ligne.

## Ce qui marche

- **L'heure ne se casse plus** : « 18:00 », « 9:00 », « 7 décembre » restent entiers, la phrase passe à la ligne entre les mots, à 360 comme à 1280.
- **Hiérarchie juste sur la carte rouge** : la raison est la ligne principale, sans couleur ajoutée.
- **« reprendra avec les autres »** : la carte de la file heure inconnue ne demande plus rien à Pierre.

## Problèmes restants

### [P3] L'heure part seule à la ligne, « à » reste en fin de première ligne
- **Quoi** : sur ordinateur (carte de 328 px, cas le plus courant), « Limite du forfait atteinte · reprise prévue à » puis « 18:00 » seul sur la ligne suivante (rouge et file, clair et sombre). À 360 : « … prévue lundi / à 9:00 » (correct), mais « … prévue lundi / 7 décembre à 9:00 » sépare le jour de sa date.
- **Pourquoi** : l'information utile arrive détachée de sa préposition ; petite gêne de lecture, pas de perte d'information.
- **Correction** : dans `atText` (`panel/relaunch.mjs`), lier les morceaux par des espaces insécables : `` `à ${clockText(...)}` `` et, pour la date, joindre jour et heure par ` ` (ex. `` `${day.replace(/ /g, ' ')} ${time}` `` ou au moins `` `${day} ${time}` ``) ; adapter les attentes textuelles des tests (`test/relaunch.test.mjs`, `e2e/plan-limit.e2e.mjs`) ou normaliser ` ` en espace dans leurs comparaisons. Même effet sur « Relance prévue à 15:37 ».
- **Commande** : /impeccable typeset
- **État** : **corrigé**. `atText` lie « à » et l'heure, et le jour, la date et « à », par des espaces insécables (U+00A0) : la ligne passe avant « lundi 7 décembre à 9:00 » ou avant « à 18:00 », jamais au milieu. Même texte dans les messages GitHub (`scripts/lib/plan-limit-text.mjs`). Vérifié par `test/relaunch.test.mjs` (aucun espace sécable dans le groupe) et les attentes exactes de `test/plan-limit-text.test.mjs` et `e2e/plan-limit.e2e.mjs`, écrites avec le vrai caractère. « Relance prévue à 15:37 » (`relaunchLine`) n'est pas touché par cette correction.

### [P3, assumé] « attend votre réponse » sur la carte rouge quand la fin est inconnue
- Gardé volontairement (libellé de la spec). Risque inchangé : une réponse immédiate relance une tâche que Claude refusera encore. Si le cas se produit à l'usage : « Limite du forfait atteinte · fin inconnue ». Pas d'action demandée maintenant.

## Signaux d'alerte par persona

**Pierre (téléphone, quelques secondes)** : lit « Bloqué » puis la raison en gras, voit « reprise prévue à 18:00 » d'un bloc à 390 ; comprend qu'il peut attendre. Cartes grises de la file : rien à faire, bien compris.
**Casey (une main)** : « Débloquer » seul sur sa ligne, zone de toucher 44 px ; rien ne bouge.
**Sam (accessibilité)** : encre sur rouge doux largement AA ; gris de la file ≈ 5,3:1 ; point masqué aux lecteurs d'écran, phrase lue d'un tenant.

## Observations mineures

- Le point de la carte rouge reste gris alors que le texte passe en encre : discret, cohérent avec « Un agent travaille » (point gris + texte encre). Rien à changer.
- Faux positif du détecteur (`broken-image`) inchangé.

## Questions

Questions skipped: run autonome de la factory.
