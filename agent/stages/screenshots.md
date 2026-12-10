# Sous-étape : captures avant/après (clair et sombre, côte à côte)

`<outil>` est le chemin complet de `.factory/scripts/shots.mjs` **dans le dossier du projet** (celui de la branche, même pour « avant »).

1. Capture **seulement les écrans touchés par la demande** (créés ou modifiés), dans leur état le plus parlant ; les autres écrans
   sont laissés aux tests et à la review générale (`docs/adr/0039`).
   - **Élément commun** à plusieurs écrans (en-tête, menu) : au plus 3 écrans, les plus représentatifs ; nomme les autres avec
     `--also "<écrans>"` sur `publish` : l'outil écrit « Même élément aussi présent sur : … ».
   - **Deux tailles** (toujours deux tailles, jamais trois) : téléphone et ordinateur ; si `PRODUCT.md` dit que l'appli sert surtout
     sur tablette, ajoute `--second tablet` aux commandes `capture` (avant comme après).
   - **Retouche** (après une remarque sur les captures ou en recette) : seulement les écrans touchés par cette retouche ; dis que
     les écrans déjà montrés n'ont pas bougé.
2. **Thème sombre** : s'il suit `prefers-color-scheme`, rien à faire. S'il est activé par une classe ou un attribut, ajoute
   `--dark-class <classe>` ou `--dark-attr <nom=valeur>` aux commandes `capture`. Introuvable : ne devine pas, dis-le dans la PR.
   **Écrans derrière une connexion** : ne saute jamais les captures. Lance l'appli avec la base locale des tests, crée un compte de
   démonstration et passe le cookie de session (`--cookie <nom>=<valeur>` sur `capture`), avant comme après.
3. **Après** : lance l'appli de la branche à l'heure fixe, en arrière-plan et en une seule commande :
   `node <outil> run -- sh -c 'npm run build && exec npm run start -- -p 3000'` (ou `node <outil> run -- npm run dev`). Une appli
   dans un autre langage : son moyen habituel (`faketime`…). Si l'heure fixe casse l'appli (renvoi vers la page de connexion),
   relance les deux applis sans `run` et compte sur le filet (étape 4 bis) ; crée alors aussi le compte de démonstration à travers
   `node <outil> run -- …`. Arrête une appli en arrêtant sa commande `run`. Vérifie que les écrans connectés montrent bien l'appli
   connectée. Attends qu'elle réponde (`curl -sf --retry 60 --retry-delay 5 --retry-connrefused http://localhost:3000 >/dev/null`),
   puis `node .factory/scripts/shots.mjs capture --base-url http://localhost:3000 --routes /,/autre --out /tmp/shots/after`.
4. **Avant** : `git worktree add /tmp/before origin/{{base}}`, `cd /tmp/before && npm ci`, puis
   `cd /tmp/before && node <outil> run -- sh -c 'npm run build && exec npm run start -- -p 3001'`, attends le port 3001, puis la même
   commande `capture` avec `--base-url http://localhost:3001 --out /tmp/shots/before`. Si `{{base}}` n'a pas encore d'appli, pas
   de « avant ». L'outil fige l'écran (heure, animations, curseur) : un écran identique n'est pas montré, au moindre point de
   différence il l'est.
4 bis. **Le filet** : un écran qui a changé sans que la demande l'explique, dont la **seule** différence est une donnée qui change
   d'elle-même (heure, date, hasard, donnée d'internet), s'écarte : fichier JSON `{"<écran>": "<raison>"}` (raison en français simple)
   et `--set-aside <fichier>` sur `publish`. N'écarte **jamais** un écran que la demande devait changer, un nouvel écran, ni une
   différence de texte, de mise en page ou de couleurs : au moindre doute, l'écran est montré.
5. `node .factory/scripts/shots.mjs publish --pr <numéro> --before /tmp/shots/before --after /tmp/shots/after > /tmp/shots.md`
   (sans `--before` s'il n'y en a pas ; `--set-aside`, `--also` si besoin) : une image avant/après par écran, taille et thème, des
   cadres rouges sur ce qui a changé (aucun autour du contenu décalé ; « tout l'écran a changé » quand presque tout diffère). Le script
   pousse ces images sur `claude/factory-assets`. **Tu ne publies jamais son tableau** : la factory le publie dès que tu poses
   `factory:checks`. Ne recopie aucun lien d'image.
6. **Aucun écran n'a changé** : la sortie contient `<!-- factory-shots-unchanged -->` et la phrase « J'ai comparé les écrans touchés
   par la demande, en clair et en sombre : aucun n'a changé d'apparence. ». Si un changement d'apparence était prévu, revérifie
   d'abord tes captures. Confirmé : commente la PR (`<!-- factory-agent -->` puis la sortie telle quelle, et pourquoi rien ne se voit
   si un changement était prévu). On ne demande rien au propriétaire : pas `factory:visual-review`, seulement `factory:checks`.
7. **Au moins un écran a changé** : commente la PR, sans le tableau : `<!-- factory-agent -->`, une phrase par écran sur ce qui
   change (en clair puis en sombre ; un écran qui ne devait pas changer : corrige-le ou explique), « Les captures suivent juste en
   dessous, publiées par la factory. », puis « Répondez « ok » si cela vous convient (clair et sombre), ou dites-moi ce qu'il faut
   retoucher. ». Mets ensuite `factory:checks`, **jamais `factory:visual-review` toi-même** : la factory publie les captures, puis
   met elle-même la carte en « Captures à valider ».
