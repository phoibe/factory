---
name: Factory
description: Un atelier monochrome, précis et aéré, où une seule couleur vive signale ce qui attend votre réponse.
colors:
  paper: "#fbfbfa"
  surface: "#ffffff"
  surface-2: "#f4f4f2"
  ink: "#0e0f11"
  muted: "#5f6368"
  line: "#e6e6e3"
  signal-blue: "#1850e8"
  signal-blue-soft: "#eaf0ff"
  ok-green: "#1a7f4b"
  danger-red: "#c62828"
  danger-bg: "#fdecea"
  scrim: "rgb(0 0 0 / .45)"
  warn-soft: "#fff4e5"
  warn-line: "#f3c58f"
  warn: "#b45309"
  ok-soft: "#ebf6ef"
  ok-line: "#a9d8bc"
  paper-dark: "#101113"
  surface-dark: "#18191c"
  surface-2-dark: "#1d1e22"
  ink-dark: "#f2f2ef"
  muted-dark: "#9aa0a6"
  line-dark: "#2a2c30"
  signal-blue-dark: "#6c93ff"
  signal-blue-soft-dark: "#16213f"
  ok-green-dark: "#6fcf97"
  danger-red-dark: "#ff8a80"
  danger-bg-dark: "#3a1f1c"
  warn-soft-dark: "#33240f"
  warn-line-dark: "#6b4a1f"
  warn-dark: "#f0a050"
  ok-soft-dark: "#12291c"
  ok-line-dark: "#285c3d"
typography:
  display:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1.3
  body:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Geist Mono, ui-monospace, SFMono-Regular, monospace"
    fontSize: "0.8125rem"
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: "0.01em"
rounded:
  sm: "6px"
  md: "10px"
  lg: "14px"
  full: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "48px"
components:
  button-primary:
    backgroundColor: "{colors.signal-blue}"
    textColor: "{colors.surface}"
    rounded: "{rounded.md}"
    padding: "12px 20px"
    height: "44px"
  button-quiet:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "12px 20px"
    height: "44px"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: "24px"
  card-you:
    backgroundColor: "{colors.signal-blue-soft}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: "24px"
---

# Design System: Factory

## 1. Overview

**Creative North Star: « Le plan d'architecte ».** Tout est net, rien ne dépasse. La précision de GitHub et de Vercel : beaucoup d'air, des filets fins, des chiffres alignés. Le panneau est calme parce qu'il ne montre que l'essentiel ; le détail est à un clic.

Le ressenti visé : au clair, aux commandes, serein. Jamais noyé sous les détails techniques, jamais infantilisé.

**Key Characteristics:**
- Une seule couleur vive, le bleu signal, réservée à ce qui attend une réponse.
- Tout le reste est gris, encre et papier tant que rien n'attend.
- Aéré : l'essentiel d'abord, le détail en un clic.
- Mouvement presque invisible : transitions douces, état qui change en direct.
- Le téléphone d'abord pour les actions rapides, l'ordinateur pour suivre et valider.

## 2. Colors

Un papier presque blanc le jour, un anthracite profond la nuit (automatique selon le système), une encre noire, et un bleu franc.

### Primary
- **Bleu signal** (`#1850e8`, nuit `#6c93ff`) : uniquement la carte « À vous » et son bouton « go » / « Ok » / « Oui pour tout » (exception : les boutons de connexion et de validation du jeton de lecture de la discussion). Les liens sont en encre soulignée, le bouton d'envoi de la discussion est encre. Fond doux associé (`#eaf0ff`, nuit `#16213f`).

### Neutral
- **Papier** (`#fbfbfa`, nuit `#101113`) : fond de page.
- **Surface** (`#ffffff`, nuit `#18191c`) : cartes.
- **Surface 2** (`#f4f4f2`, nuit `#1d1e22`) : un ton à côté du papier : cartes en file d'attente ou en attente de prise en compte, colonne des conversations, liste des projets (le jour), blocs de commande.
- **Encre** (`#0e0f11`, nuit `#f2f2ef`) : texte.
- **Gris discret** (`#5f6368`, nuit `#9aa0a6`) : texte secondaire.
- **Filet** (`#e6e6e3`, nuit `#2a2c30`) : bordures d'un pixel.
- **Bord de champ** (#985 ; 40 % d'encre dans le filet, au moins 3:1 sur la surface, de jour comme de nuit) : le contour d'un pixel de tout champ de saisie et de toute liste de choix, pour qu'on voie où écrire ; les cartes, les cadres et les boutons gardent le filet.

### Status
- **Voile** (`rgb(0 0 0 / .45)`) : derrière une fenêtre (code QR) et sur les vignettes d'images, pour détacher ce qui est devant.
- **Vert** (`#1a7f4b`, nuit `#6fcf97`) : terminé. **Rouge** (`#c62828`, nuit `#ff8a80`) : échec ; son fond doux (`#fdecea`, nuit `#3a1f1c`) teinte une carte bloquée et un message d'erreur de chargement. Toujours accompagnés d'un mot ou d'une icône, jamais seuls.
- **Orange** (`#b45309`, nuit `#f0a050`) : seulement le remplissage d'une jauge du haut à partir de 80 %, toujours à côté de son pourcentage (au moins 3:1 sur le rail, de jour comme de nuit).

**The One Voice Rule.** Le bleu apparaît sur un seul élément principal par écran : ce qui attend la réponse. Dans la section « À vous de jouer », c'est un bouton bleu par carte (« go » pour une spec, « Ok » pour des captures ou une recette, « Oui pour tout » pour des questions dont le dernier message de l'agent propose « oui à tout »), les autres boutons de la carte restent discrets. S'il n'y a rien à répondre, il n'y a pas de bleu. Seule exception : le point d'état bleu de la liste des projets, qui signale lui aussi une réponse attendue.

## 3. Typography

**Display / corps :** Geist (repli : police système sans empattement).
**Chiffres et identifiants :** Geist Mono pour les numéros de tâches, versions, durées.

- **Display** (600, 1.75rem, interligne 1.2, -0.02em) : titre d'écran.
- **Title** (600, 1.125rem) : titres de cartes.
- **Body** (400, 1rem, interligne 1.5) : texte, une courte phrase par ligne, 65 caractères maximum.
- **Label** (mono 500, 0.8125rem) : numéros, états, métadonnées.

**The Mono Numbers Rule.** Tout numéro (#33, 2 tâches, 3 min) est en police à chasse fixe : le chiffre seul, à la taille du texte qui l'entoure ; l'unité (« min », « h ») reste dans la police du texte.

## 4. Layout

Colonne unique sur téléphone, avec la carte « À vous » en haut ; largeur maximale de 1100 px sur ordinateur. Rythme sur une échelle de 4 / 8 / 16 / 24 / 48 px, de grandes marges entre sections (48 px) et des groupes serrés à l'intérieur. Les zones tactiles font au moins 44 px, placées sous le pouce en bas de la carte.

## 5. Elevation & Depth

Plat : la profondeur vient des filets d'un pixel et du contraste papier / surface, pas des ombres. Une ombre très légère (`0 1px 2px rgb(0 0 0 / .05)`) est permise uniquement sur les éléments flottants (menus).

## 6. Shapes

Coins doucement arrondis : 6 px (champs, puces), 10 px (boutons), 14 px (cartes, bulles de discussion), et entièrement arrondis (999 px) pour les pastilles de compte et les barres de progression. Pas de formes décoratives.

## 7. Components

- **Bouton principal** : fond bleu signal, texte blanc, 44 px de haut ; un seul par écran. Survol : légère variation de teinte. Focus : anneau de 2 px encre avec 2 px de marge (le bleu reste réservé à ce qui attend une réponse) ; liens, cartes, volets repliables et zones qui défilent ont le même anneau.
- **Bouton discret** : surface, filet, texte encre ; pour toutes les autres actions.
- **Carte** : surface, filet d'un pixel, coins 14 px, marge intérieure 24 px.
- **Section « À vous de jouer »** : en tête de page, titre et nombre comme les autres sections, puis une carte par demande au même format que les autres, teintée de bleu doux (rouge si bloquée) ; chaque carte a au plus un bouton bleu (« go », « Ok » ou « Oui pour tout », qui part dès le toucher), toujours en premier, sur la même ligne que les boutons discrets (un mot chacun, « Voir… », ou « Répondre » à côté de « Oui pour tout ») ; une carte de questions n'a « Oui pour tout » que si le dernier message de l'agent propose « oui à tout » (sinon seulement « Répondre ») et n'a aucun bouton de réponse tant que ses derniers messages n'ont pas été lus, sa ligne de boutons restant vide à leur hauteur (pour qu'aucun bouton ne prenne la place d'un autre sous le doigt et que la barre d'étapes ne saute pas), sauf une carte qui montrait déjà ses boutons et dont la demande change sans nouveau message (une étiquette ajoutée) : elle les garde ; ouvrir son titre pendant cette lecture ne la met pas en attente ; si ses messages ne peuvent pas être lus, elle montre « Répondre » seul ; une carte qui montre « Oui pour tout » reste dans « À vous de jouer » quand on l'ouvre avec « Répondre », comme une carte « go » / « Ok », alors qu'une carte de questions sans « Oui pour tout » passe en « Prise en compte en cours… » comme avant ; tous ces boutons ont la petite taille des boutons des cartes « Prise en compte en cours… » (32 px visibles, 44 px sous le doigt). Toutes les cartes de la section ont la même taille, quel que soit leur contenu ; la barre d'étapes et le temps restant sont alignés en bas de chaque carte. Le titre de la carte s'ouvre au toucher (44 px sous le doigt), pas le fond de la carte. Quand rien n'attend, une carte calme « Rien ne vous attend » la remplace.
- **Étiquette de taille** : en haut d'une carte, la taille de la demande (« petite demande », « grosse demande ») dans une puce neutre (fond filet, texte encre gras, coins 6 px ; fond surface et filet bleu doux sur une carte « À vous »), jamais en bleu.
- **Ligne de tâche** : numéro en mono, titre, état en gris ; une seule ligne, détail au clic.
- **Liste des projets** : colonne de 240 px collée au bord droit (au-delà de 900 px de large), fond un ton à côté du papier (surface 2 le jour, papier la nuit) et filet à gauche, titre « Projets » sans nombre ; un projet par ligne (44 px), par ordre alphabétique, nom coupé par « … ». Le projet ouvert : fond plus clair que la colonne (surface le jour, surface 2 la nuit), filet appuyé, coins 10 px, nom en gras (jamais de bleu). Sur téléphone, le nom du projet en haut ouvre la même liste en plein écran ; quand aucun point rouge, bleu ni orange n'est sur sa flèche, un point encre signale qu'un autre projet a une nouvelle réponse de l'agent.
- **Point d'état** : rond de 8 px à gauche du nom, un seul par projet : rouge (bloqué), bleu signal (à vous de jouer), gris discret (en cours), rien sinon ; légende au survol. Sur téléphone, un point rouge ou bleu posé sur la flèche à côté du nom du projet signale qu'un **autre** projet vous attend ; sinon, quand aucun point rouge, bleu ni orange n'y est, un point encre (même couleur que le texte) signale qu'un autre projet a une nouvelle réponse de l'agent (« Un autre projet a une nouvelle réponse »).
- **Nombre de nouvelles réponses** (#665) : ovale encre (fond encre, chiffre papier, mono, 18 px de haut, entièrement arrondi), le même sur l'onglet « Agent » et au bout de la ligne de chaque projet de la liste des projets ; il compte les conversations encore ouvertes qui ont une réponse de l'agent pas encore vue sur cet appareil. Jamais bleu ni rouge, jamais « 0 » ; légende « 1 nouvelle réponse » / « N nouvelles réponses » ; le nom du projet est coupé par « … » avant lui ; il ne remplace pas le point d'état.
- **Bandeau de nouvelle version** (#572) : quand une version plus récente du tableau de bord est en ligne, une bande pleine largeur sous la barre du haut (dans la barre : sur ordinateur elle reste collée en haut ; sur téléphone la barre défile avec la page et seule la bande reste collée en haut de l'écran ; dans une conversation ouverte de l'onglet « Agent », qui occupe tout l'écran du téléphone, la bande passe tout en haut de l'écran et la conversation commence juste dessous), fond surface 2, filet d'un pixel au-dessus, texte encre en petit (13 px) : « Une nouvelle version du tableau de bord est disponible. », puis à droite le bouton « Recharger », sans cadre dans la bande (zone de 44 px). Jamais de bleu, pas de croix : il reste jusqu'au rechargement, un seul même si plusieurs versions arrivent. La page ne se recharge jamais d'elle-même ; si un réglage, un message (texte ou images) ou une réponse de l'agent est en cours, ou si un message non envoyé attend dans l'onglet « Agent » (« Renvoyez ou modifiez d'abord vos messages non envoyés, puis rechargez. », en dernier), « Recharger » ne recharge pas : la phrase du bandeau est remplacée par ce qu'il faut faire d'abord, jusqu'à ce que ce soit fait ; un nouveau clic encore refusé fait brièvement clignoter cette phrase (150 ms, aucun mouvement si l'appareil demande moins d'animations), sans nouveau texte. Sur téléphone, le texte passe à la ligne et le bouton reste à droite, sur la même rangée. Les lecteurs d'écran annoncent la phrase dès que la bande apparaît, puis chaque refus.
- **Bandeau du réveil arrêté** (#959) : au-dessus du projet ouvert, à la place des autres avertissements oranges et dans le même encadré (fond et filet « avertissement », coins 10 px) : une phrase avec l'heure du dernier réveil (et le jour s'il n'est pas d'aujourd'hui), puis dessous le bouton secondaire « Relancer ». Après un clic, la phrase devient « Réveil régulier relancé. Il repart dans quelques minutes. » et le bouton s'en va ; le bandeau disparaît quand le réveil est reparti.
- **Jauges du haut** (#651) : dans la barre du haut, juste à droite du logo « Factory », deux boutons sans cadre, « Tous moteurs » puis « Fable », séparés de 12 px (cadre filet au survol, 44 px de haut, coins 10 px). Chacun montre le nom (encre), une barre fine de 4 px aux bouts arrondis (rail couleur `track`), de la même longueur dans les deux jauges, le pourcentage donné par Claude arrondi à l'unité, sans « ≈ » (encre, chiffres en mono, « % » dans la police du texte), puis « · lun. 9 h » (jour et heure de remise à zéro, en gris) ; quand le relevé affiché a plus de 15 minutes, son âge en gris à côté (« il y a 20 min », « il y a 2 h », « il y a 3 j »). Remplissage : gris (`muted`) en temps normal, orange (`warn`, qui ne sert qu'ici) à partir de 80 %, rouge (`danger`) à partir de 100 %, barre pleine et chiffre réel affiché (« 104 % ») au-delà ; chaque remplissage se détache du rail d'au moins 3:1, de jour comme de nuit, et un petit pourcentage reste une barre de 6 px au moins, jamais un point. Un relevé périmé (Claude ne donne plus les chiffres) est entièrement gris, chiffre et barre, la barre hachurée (jamais le gris plein d'un relevé frais), avec son âge. Avant le tout premier relevé : barre vide et « relevé en cours… » en gris ; si le relevé a échoué sans avoir jamais donné de chiffre : « indisponible ». Une fois passée l'heure de remise à zéro annoncée : « 0 % », sans date, jusqu'au relevé suivant. Quatre formes, selon la place laissée entre le logo et les boutons : une ligne par jauge (barre de 48 px, 13 px) quand la place le permet ; sinon deux lignes en 12 px (barre de 32 px) : le nom et le pourcentage, puis la barre, la remise à zéro et l'âge ; avec moins de place (téléphone), la remise à zéro sans espace (« jeu. 18h30 ») et, quand l'âge s'affiche, il prend sa place, toujours avec « il y a » (« il y a 20 min », jamais « 20 min » seul, qui se lirait comme une heure), les deux barres raccourcies ensemble à 24 px ; avec moins encore (fenêtre d'ordinateur avec la liste des projets), le nom, puis la barre et le pourcentage, forme qui ne sert que sans âge à montrer. Si même cette forme ne tient pas à côté des boutons (fenêtre d'ordinateur de moins de 1 190 px environ avec la liste des projets, ou de 900 px au plus sans elle), ou, quand l'âge s'affiche, si la forme précédente ne tient pas (moins de 1 265 px environ avec la liste des projets), les jauges prennent une rangée à elles juste sous le logo, dans la plus large forme qui y tient : le logo et les boutons de droite gardent leur rangée et leur place. Ces seuils se mesurent dans la police vraiment affichée (pendant le chargement de la police du panneau, le texte est plus large) ; quand la place manque de peu, les marges des jauges puis leurs deux barres, ensemble (16 px), se resserrent avant que les jauges ne passent dessous ; le nom n'est jamais coupé (sur un téléphone trop étroit, c'est la remise à zéro ou l'âge qui se termine par « … »). Pour un lecteur d'écran, chaque jauge se lit en entier : « Tous moteurs : 43 %, remise à zéro lundi à 9 h » (« , relevé il y a 2 h » quand l'âge s'affiche ; « remise à zéro passée » après la remise à zéro ; « Tous moteurs : relevé en cours… »). Un toucher ouvre la page « Consommation ». Jamais de bleu, aucune notification.

## 8. Do's and Don'ts

### Do
- Mettre ce qui attend une réponse en haut, en bleu, et le reste en gris.
- Écrire court, en français, au vouvoiement (« Répondez go »).
- Garder les transitions sous 200 ms, sans effet décoratif.
- Vérifier le contraste AA en clair et en sombre.

- Laisser chaque écran se passer d'explications : titres, libellés de boutons et de champs, messages d'erreur courts qui disent quoi faire, et une seule phrase courte sur un écran vide.

### Don't
- Ne pas écrire de paragraphe d'introduction, de texte « Comment ça marche », de sous-titre qui décrit l'écran, d'aide sous un champ dont le libellé suffit, d'info-bulle explicative, de tutoriel ou de visite guidée (sauf demande expresse du propriétaire).
- Ne pas faire un tableau de bord chargé façon outil d'entreprise.
- Ne pas utiliser le bleu pour de la décoration ni plus d'un appel principal par écran.
- Ne pas montrer de noms de fichiers, de branches ou de jargon technique au premier niveau.
- Ne pas infantiliser : pas de mascotte, pas d'humour appuyé, pas d'émojis décoratifs.
- Ne pas utiliser de dégradés, d'ombres fortes ni de bordures colorées latérales.

## Issue 123 additions
- **Téléphone** : en haut, seulement le nom du projet, l'état du site en ligne (« En ligne : à jour », « En ligne : 2 modifications d'écart »… sur une ligne discrète, en rouge quand la dernière publication a échoué), la ligne « Suite complète : verte · abc1234 · il y a 2 h » (en vert, en rouge gras quand elle a échoué) suivie du lien « Lancer » (pas sur l'onglet « Agent »), puis la carte « À vous » ; « Plus » (menu qui replie les actions secondaires) est à droite du nom. Sur un projet mis en production « sur accord », « Mise en production » est juste avant « Plus », et tous deux prennent leur propre ligne sous le nom, sur toute la largeur, quel que soit le nombre en attente : le « go » ne bouge jamais.
- **« go » immédiat** (#450) : un toucher sur « go », « Ok » ou « Oui pour tout » (#620, qui envoie « oui à tout ») envoie la réponse tout de suite ; le bouton affiche « Envoi… » le temps de l'envoi, puis « Envoyé ✓ » (gris, désactivé) jusqu'à ce que la carte change de colonne (#517), sans compte à rebours ni fenêtre de confirmation. Un toucher sur un bouton bleu qu'un déplacement des cartes vient d'amener sous le doigt (il a quitté sa place d'avant), ou qui vient d'apparaître à la place d'un autre bouton (moins de 0,6 s après son arrivée), est ignoré ; un bouton resté à sa place sur la page, ou à peine décalé (une ligne de texte qui passe à la ligne au-dessus), répond toujours, même si on vient de faire défiler : la carte suivante ne reçoit pas un second toucher destiné à la précédente. « Jeter » sur une idée part aussi au toucher.
- **Carte « Prise en compte en cours… »** (#517) : la ligne du haut dit depuis quand la réponse attend (« envoyé à l'instant », « envoyé il y a 3 min »), sous la ligne du type, au lieu du temps passé à l'étape.
- **Temps de la carte** (#722) : le « depuis … » en haut d'une carte compte depuis que la carte est dans sa situation actuelle, et repart de zéro à chaque reprise (jamais de cumul, jamais de rappel de l'attente passée). Un agent qui travaille : depuis qu'il a (re)pris le travail. « À vous de jouer » : depuis le dernier message de l'agent (question, spec, captures…), ou l'entrée dans la colonne si elle est plus récente. Attente d'une autre demande : depuis le début de l'attente. File d'attente et contrôles automatiques : depuis leur début. « Prise en charge imminente » : depuis que la carte attend ce démarrage. Lancement retenté ou pause du forfait : depuis la mise de côté. La ligne d'estimation du bas ne change pas.
- **Ligne « En attente de la n° … »** (#722) : une carte qui attend la fusion d'une autre demande dit « En attente de la n° 622 · titre » (titre quand il est connu), « En attente des n° 622 et 630 », « En attente des n° 622, 630 et 641 » (sans titres à partir de deux). Chaque numéro est un lien souligné, de la couleur de la ligne, qui ouvre la demande dans un nouvel onglet. Le reste de la carte (« En file d'attente », « Construction à venir », « Repart seule dès sa fusion ») ne change pas.
- **Carte coincée** (#792) : une carte que la factory a vue coincée (rien n'a bougé depuis une heure, une réparation faite, toujours rien 15 minutes après) prend le rouge des cartes bloquées, et sa dernière ligne, à la place du temps restant, dit en rouge gras « Bloquée depuis 1 h 20 : l'agent s'est arrêté sans finir. Écrivez « réessaie » sur la carte. » (la raison en mots simples : les contrôles n'ont pas démarré, le serveur de dev ne répond plus, GitHub ne répond pas…). Elle reste dans sa colonne. Dès que la carte bouge, la ligne part. Une carte qui attend le propriétaire n'est jamais coincée.
- **« En attente de la machine »** (#740) : une carte dont le passage de contrôles attend le serveur de dev dit « En attente de la machine », point éteint (gris, comme une carte qui attend), au lieu de « Contrôles automatiques en cours » ; « , tenue par la PR #629 de Atlas Nord » quand on sait qui la tient ; au-delà d'une heure « Attend la machine depuis 1 h 10 ». Jamais rouge, jamais dans « À vous de jouer ». Dès que le passage démarre, la carte redit « Contrôles automatiques en cours » et son « depuis … » repart de zéro. Si les tâches du projet ne peuvent pas être lues, la carte dit « Contrôles automatiques en cours », sans message.
- **Ligne d'une suite de branche** (#740) : au-dessus des sections, une ligne discrète en gris (13 px, sans cadre ni couleur) par suite de branche du projet qui attend la machine : « La suite de main attend la machine depuis 2 h 10 » (ordre d'arrivée à toute heure, #792). Absente quand rien n'attend.
- **Chargement** : cartes grises calmes, sans animation. **Erreur de discussions** : message permanent + « Réessayer ».

## Issue 460 additions (onglet Agent)
- **Largeur (issue 473, remplace « pleine largeur »)** : l'onglet « Agent » a la largeur des autres onglets. Un bouton à deux flèches en haut de la conversation (infobulle « Plein écran » / « Largeur normale ») le passe en plein écran : seuls la barre du haut et la liste des projets restent visibles, le cadre colle aux bords (ni marge ni coins arrondis). On en sort par le même bouton ou Échap ; jamais mémorisé, et absent sur téléphone. Les messages restent dans une colonne de lecture de 860 px au plus, centrée. La conversation occupe exactement la hauteur restante de l'écran : la zone de saisie est toujours visible.
- **Messages** : ceux du propriétaire dans une bulle bleu doux (fond `#eaf0ff`, filet `#b9cbfa` ; nuit `#16213f` / `#2c437f`) à droite ; ceux de l'agent sans bulle, comme un texte de document. Le bleu doux n'est pas un appel à l'action : la règle « une seule voix » vaut toujours pour le bleu vif.
- **Encadrés colorés** (exception assumée à « tout est gris ») : une ligne de l'agent qui commence par ⚠️ (orange doux `#fff4e5`, filet `#f3c58f`), ✅ (vert doux `#ebf6ef`, filet `#a9d8bc`) ou ➡️ (bleu doux). Filet d'un pixel tout autour, jamais de bordure latérale ; l'émoji reste visible, la couleur n'est jamais seule.
- **Copier** : bouton discret (icône + « Copier ») en haut à droite d'un bloc de commande, et « Copier la réponse » sous chaque réponse ; « Copié ✓ » (vert) ou « Copie impossible » pendant 2 s.
- **Attente (issue 642)** : une seule ligne sous le message, « Je démarre… 0:03 · d'habitude, quelques secondes », le temps écoulé en mono, qui repart de zéro à chaque message et disparaît avec la réponse. En direct, elle passe par les étapes réelles, dans l'ordre : « J'envoie vos images… » (seulement avec des images), « Je démarre… », « Je récupère le projet… », « Je lis la conversation… », « Je cherche dans le projet… », « Je lis le code… », « Je regarde votre image… », « J'écris la réponse… », « J'enregistre… » ; entre deux étapes, elle garde la dernière commencée. Par le chemin lent : « Message envoyé, l'agent va démarrer… » puis « L'agent a démarré, il lit le projet… », avec « d'habitude, environ 1 à 2 min ». Le délai habituel (« d'habitude, … ») ne se coupe jamais en deux lignes. Quand la discussion en direct ne répond pas, une note au-dessus le dit, alignée à gauche dans la colonne de l'agent comme la ligne d'attente : « La discussion en direct ne répond pas : réponse plus lente, environ 1 à 2 min » ; la zone de saisie reste disponible, « Terminer » est caché tant que la réponse est attendue, et la liste dit « L'agent réfléchit » sur sa ligne. Si le secours arrive au milieu d'une conversation en direct, la nouvelle conversation (même titre) montre d'abord l'échange qui précède, sans heure, puis le message reparti. Le message du propriétaire dit « envoi… » seulement tant que la discussion en direct ne l'a pas reçu, puis son heure. Une conversation pas encore dans la liste (son premier message en route) y figure déjà, en haut, avec « L'agent réfléchit » ; jamais « Aucune conversation pour l'instant. » pendant ce temps. Les lecteurs d'écran entendent chaque nouvelle étape une fois, jamais le temps qui défile ; les trois points portent le nom de l'étape en cours.
- **Image agrandie** : par-dessus la page sur un voile sombre (`rgb(0 0 0 / .8)`, plus opaque que le voile habituel pour isoler l'image) ; Échap, un clic à côté ou le bouton × la referme.
- **Message non envoyé (issue 580)** : la bulle du propriétaire garde sa place en bas de la conversation, sous les messages envoyés mais au-dessus de la ligne d'attente ou de la réponse en cours (plusieurs : dans l'ordre où ils ont été écrits). Dessous, alignée à droite, une ligne en rouge d'échec à 0,8125rem : « Non envoyé. » ou « L'agent n'a pas pu répondre. » en gras, puis la raison en une phrase qui dit quoi faire (« Connexion perdue, réessayez. », « Service indisponible, réessayez dans une minute. », « L'agent a refusé ce message : modifiez-le ou réessayez plus tard. », « Message trop long : raccourcissez-le avec « Modifier ». », « La réponse a été coupée, renvoyez le message. », « Le jeton de lecture avait été refusé : renvoyez le message. », lu une fois le nouveau jeton validé) ; jamais le texte brut du serveur. Puis deux petits boutons discrets, « Renvoyer » et « Modifier » (32 px visibles, 44 px sous le doigt) ; pour les lecteurs d'écran, chacun nomme son message (« Renvoyer « début du texte » », ou « Renvoyer l'image » / « les 2 images » sans texte). Après « Renvoyer », le clavier revient dans la zone de saisie (sur un écran tactile, sur la conversation, pour ne pas ouvrir le clavier de l'écran), ou sur « Renvoyer » du même message s'il échoue encore ; une mise à jour de la conversation en arrière-plan laisse le clavier sur le bouton où il était. Pas de fond rouge, pas de bordure colorée ; le rouge est toujours accompagné de ses mots. « Renvoyer » est grisé (opacité 0,6, comme les autres boutons désactivés) tant qu'une réponse est en route. Un échec ramène la conversation tout en bas, sur le message. La ligne reste tant que le propriétaire n'a rien fait. Dans la liste des conversations, la ligne d'une conversation qui garde un message non envoyé porte « Non envoyé » en petit, en rouge d'échec, à côté de l'heure. Le bouton « Nouvelle conversation » le porte aussi tant que le premier message d'une conversation pas encore créée attend. Ils sont gardés en mémoire seulement : le bandeau de nouvelle version refuse de recharger tant qu'il en reste (« Renvoyez ou modifiez d'abord vos messages non envoyés, puis rechargez. »).
- **Petit message temporaire** : fond encre, texte papier, coins 10 px, centré, à 24 px du bas. Dans l'onglet « Agent », 12 px au-dessus de la zone de saisie (images jointes comprises), jamais par-dessus ce qui est en train d'être écrit. Quand la zone de saisie n'est pas affichée (liste des conversations sur téléphone, carte du jeton de lecture), il garde sa place habituelle, à 24 px du bas.
- **Carte « Refaites votre jeton » (#737)** : en haut de l'onglet « Agent » seulement, au-dessus du cadre de la conversation (16 px dessous), quand le jeton du panneau ne peut pas lire l'adresse secrète du serveur de discussion ; la conversation reste dessous, sa zone de saisie utilisable (les messages partent par le chemin lent, avec la note habituelle). Carte (surface, filet d'1 px, coins 14 px ; 24 px de marge intérieure, 16 px sous 700 px de large) : le titre « Refaites votre jeton pour retrouver la discussion rapide », une phrase, le bouton secondaire « Créer le nouveau jeton sur GitHub ↗ » (nouvel onglet, nom de jeton daté, droits de plus déjà cochés ; son texte passe à la ligne au besoin), le champ « Nouveau jeton » puis le seul bouton bleu de l'écran, « Enregistrer » (« Vérification… » pendant le contrôle) ; sur ordinateur, le lien, le champ et le bouton tiennent sur une seule rangée pour laisser sa hauteur à la conversation ; sur téléphone, le champ prend toute la largeur et le bouton passe dessous. Refus en rouge d'échec sous le champ, en une phrase qui dit quoi faire (« Ce jeton est celui d'un autre compte GitHub : … », « Ce jeton n'a pas le droit de lire l'adresse du serveur : … », « GitHub refuse ce jeton : … », « GitHub ne répond pas, … »), sans couper « ci-dessus » ni laisser « : » seul en début de ligne. Une fois enregistré (sans déconnexion : conversations, brouillons et jeton de lecture restent), la carte disparaît et une ligne en petit gris la remplace : « Nouveau jeton enregistré. Vous pouvez supprimer l'ancien sur GitHub. », « sur GitHub » étant un lien (nouvel onglet). Une seule carte à la fois : celle du jeton de lecture n'apparaît qu'une fois l'adresse lue. Pas de carte en plein écran (la carte fait d'abord quitter le plein écran) ; GitHub indisponible ne la montre jamais.

## Mises en page

### Projet (en-tête commun aux onglets)
- **Disposition générale** : barre du haut (logo « Factory » à gauche, puis les deux jauges du haut, « Tous moteurs » et « Fable », boutons discrets à droite : « Outils Mac », « Déclarer stable » (visible seulement quand de vraies modifications attendent d'être déclarées stables, leur nombre entre parenthèses en mono), « Sur mon téléphone », « Réglages généraux », « Se déconnecter » en dernier ; ces boutons restent sur la rangée du logo, à la même place qu'en l'absence des jauges : quand les jauges n'ont pas la place entre eux, ce sont elles qui passent sur une rangée dessous ; sur une fenêtre trop étroite pour tous les boutons, par exemple avec « Déclarer stable », les derniers passent à la ligne, jamais coupés), puis l'en-tête compact du projet (#924) : sur la première ligne, le nom du projet en grand titre et, à droite, « Mise en production » (projet « sur accord ») puis le bouton « Plus » suivi d'un petit chevron gris (retourné quand le menu est ouvert), menu replié qui s'ouvre par-dessus le tableau (« Review générale », « Amélioration UI », « Stack technique ») ; dessous, une seule ligne grise en 14 px, qui passe à la ligne par groupes entiers, séparés par « · » en fin de groupe (jamais en début de ligne) : privé ou public et demandes en parallèle, état du site en ligne, suite complète avec « Voir » / « Lancer », traversée avec « Détail », puis les liens discrets (site en ligne, demandes sur GitHub, agents du jour). Les petits liens y gardent une zone de 44 px sous le doigt, qui déborde sur les lignes voisines. Ni « Nouvelle fonctionnalité » ni « Signaler un bug » : les demandes se créent depuis l'onglet « Agent ». Puis les onglets « Suivi », « Agent », « Paramètres ». Quand une nouvelle version du tableau de bord est en ligne, le bandeau de nouvelle version s'ajoute sous la barre du haut, sur tous les écrans (Réglages généraux et Agent en plein écran compris).
- **Sommaire ou navigation** : les onglets soulignés en encre ; la liste des projets, colonne de 240 px collée au bord droit, sert à changer de projet.
- **Largeur** : contenu de 1100 px au plus, aligné à gauche de l'espace laissé par la liste des projets.
- **Libellés et explications** : aucun texte d'explication ; seuls les titres, les libellés des boutons et la ligne d'état. Seule exception, au-dessus du titre : l'avis d'un projet privé que le serveur de dev ne voit pas (#504), un cadre orange doux compact (8 × 12 px de marge intérieure, texte en graisse 500, la phrase de ce qu'il faut faire, puis le bouton vers les clés GitHub), et l'état discret « Traversée » (#801), dont « 30 min » ne se coupe jamais, suivie d'un « Détail » replié, souligné en pointillé comme « Lancer », qui ouvre dessous une ligne grise par étape (#903) sans bouger lui-même ; sur téléphone, la commande à copier de l'avis du runner de mise en ligne tient sur une ligne coupée par « … », « Copier la commande » la donnant entière. Sur ordinateur, un avis sans commande tient sur une rangée, son bouton à droite ; aucun avis dans l'onglet « Agent » (la conversation prend la hauteur).
- **Volets repliables** : sur téléphone seulement, les avertissements orange après le premier (#993), repliés à chaque ouverture du tableau de bord derrière une ligne discrète sous le premier (« 2 autres avertissements » et un petit chevron gris, retourné quand elle est ouverte, 44 px de haut) ; ni avis ni ligne dans l'onglet « Agent ».
- **Sur téléphone** : la première rangée de la barre du haut porte le logo « Factory » et les deux jauges du haut, sans déborder ; la barre garde sa hauteur, et rien en dessous ne bouge. La liste des projets disparaît ; le nom du projet en haut, avec sa flèche, l'ouvre en plein écran ; quand aucun point rouge, bleu ni orange n'est sur la flèche, un point encre signale qu'un autre projet a une nouvelle réponse. À droite du nom, seulement « Plus » (sur un projet « sur accord », « Mise en production » et « Plus » ont leur ligne sous le nom), qui replie aussi les liens discrets et les boutons de la barre, dont « Réglages généraux » (les liens discrets, les trois demandes, les boutons de la barre, puis « Se déconnecter », chaque groupe séparé par un filet sur toute la largeur du menu ; les entrées sont alignées à gauche, sans cadre). Sous le nom, un état par ligne, sans « · » ; « Détail » reste à côté de la traversée quand il tient. Les onglets restent sur une ligne.
- **Écrans concernés** : Suivi, Agent, Paramètres (leur partie haute).

### Tableau de suivi (onglet « Suivi »)
- **Disposition générale** : une colonne de sections empilées, chacune avec son titre et son nombre en puce mono : d'abord « À vous de jouer » (ou la carte calme « Aucune fonctionnalité en cours » avec le point « En direct »), puis les agents au travail, la file d'attente, les idées à trier et « Terminé ». Dans chaque section, une grille de cartes de même taille (280 px au moins chacune, autant par ligne que la largeur le permet).
- **Sommaire ou navigation** : aucun ; l'ordre des sections est fixe, ce qui attend une réponse toujours en haut.
- **Largeur** : la largeur du contenu du projet (1100 px au plus).
- **Libellés et explications** : le titre de section et son nombre ; une section vide dit une seule phrase dans un cadre en pointillés (« Rien de livré pour l'instant. »).
- **Volets repliables** : les cartes « Mise en production » repliables (liste des modifications) ; le reste est ouvert.
- **Boutons des cartes** : petits (32 px visibles, 44 px sous le doigt) sur toutes les cartes : « go » / « Ok » / « Oui pour tout » et « Voir… » / « Lire » (la spec) / « Répondre » des cartes « À vous », « Débloquer » sous la ligne rouge d'une carte bloquée en route (qui ne dit plus « en cours »), boutons des cartes en attente, « Garder » / « Jeter » des idées.
- **Sur téléphone** : une carte par ligne, la carte « À vous » en tête ; les boutons d'une carte gardent leur petite taille, côte à côte.
- **Écrans concernés** : Suivi.

### Page de réglages (onglet « Paramètres »)
- **Disposition générale** : un titre « Ce projet : <nom> », puis une suite de blocs encadrés (cadre surface, filet d'un pixel, coins arrondis) avec leur titre posé sur le cadre : Mise en production, Site en ligne, Étapes, Demandes en parallèle, Contrat de la factory (son seul bouton, ou le lien de sa demande, sans phrase d'explication). Dans un bloc, un réglage par ligne, séparé du suivant par un filet. Les réglages techniques sont rangés tout en bas, sous « Avancé » (où le lien « Changer le réglage de tous les projets », vers la page « Réglages généraux », se trouve juste après le choix de machine propre au projet). Le dernier bloc d'« Avancé », « Savoir-faire », a une ligne par ensemble : sa case, son nom, le nombre de savoir-faire choisis (« 3 sur 15 ») et le volet « Choisir les savoir-faire ». Une barre « Enregistrer » avec l'état (« Tout est enregistré ») reste collée en bas de l'écran quand on fait défiler.
- **Sommaire ou navigation** : aucun ; l'ordre des blocs suit l'importance.
- **Largeur** : la largeur du contenu du projet ; les champs texte prennent toute la largeur du bloc, les champs nombre sont courts.
- **Libellés et explications** : libellé en gras au-dessus du champ, ou à droite de la case à cocher ou du bouton radio (toute la ligne coche la case) ; un réglage qui dépend d'un autre est décalé en dessous de lui, en gris. Pas d'aide sous les champs.
- **Volets repliables** : « Avancé », replié par défaut, avec une ligne de résumé grise sous son titre (« Serveur de dev · 7 contrôles sur 7 · … ») ; dans « Savoir-faire », « Choisir les savoir-faire » de chaque ensemble, ouvert d'office quand il en compte 3 au plus.
- **Sur téléphone** : mêmes blocs sur une colonne, pleine largeur.
- **Écrans concernés** : Paramètres.

### Réglages généraux (page à part)
- **Disposition générale** : ouverte par le bouton « Réglages généraux » de la barre du haut (ou par le lien « Changer le réglage de tous les projets » des Paramètres), elle remplace l'écran du projet (en-tête, onglets et panneaux disparaissent). En haut, le bouton-lien « ← Retour au projet », puis le titre « Réglages généraux », puis deux blocs encadrés comme ceux de « Paramètres » : « Modèles » (deux lignes, une par rôle, dans cet ordre : Réfléchir, Exécuter ; chacune avec son nom, une phrase d'aide grise d'une ligne courte, la liste du moteur et, à côté, la liste « Effort » : Faible, Moyen, Élevé, Très élevé, précédée sur la même ligne d'un petit libellé gris « Effort »), suivi du bouton-lien « Voir la consommation » (vers la page « Consommation »), et « Machine des tâches » (deux boutons radio). La même barre « Enregistrer » avec son état reste collée en bas.
- **Chargement** : la page s'ouvre aussitôt ; pendant la lecture des réglages, les blocs sont remplacés par le seul mot gris « Chargement… », sans autre texte. Le bouton du haut garde son libellé et sa largeur.
- **Sommaire ou navigation** : le lien de retour ramène au projet tel qu'on l'a laissé (même onglet) ; aucun autre sommaire. Tant que la page est ouverte, le bouton « Réglages généraux » de la barre du haut porte le même repère discret que le projet choisi dans la liste des projets (fond légèrement plus clair, bord à peine marqué, texte encre et gras sans changer de largeur, pour que la barre ne bouge pas ; ni cadre encre, ni trait en bas).
- **Largeur** : celle du contenu du projet ; les listes de choix de 420 px au plus.
- **Libellés et explications** : le nom du rôle en gras, sa phrase d'aide en gris dessous (une ligne courte, 65 caractères par ligne au plus, moins large que la liste), puis la liste ; aucun autre texte sous les deux rôles.
- **Boutons et champs inactifs** : opacité 55 %, curseur normal, filet inchangé au survol. Après un changement, le focus reste sur la liste ou le bouton touché ; sur la liste du moteur de « Réfléchir » quand il devient inactif.
- **Volets repliables** : aucun.
- **Sur téléphone** : une seule colonne, blocs et listes de choix pleine largeur (sauf la liste du moteur et la liste « Effort », le petit libellé « Effort » passant au-dessus de sa liste : la liste « Effort » a une largeur fixe de 120 px, où « Très élevé » se lit en entier, et la liste du moteur prend le reste de la ligne ; quand le nom de moteur le plus long et cette liste ne tiennent plus côte à côte, sous 420 px de large, par exemple à 390 px, toutes les lignes passent ensemble à l'une sous l'autre, les deux listes pleine largeur ; toutes les lignes ont donc toujours la même disposition, quel que soit l'effort choisi) ; le bouton d'ouverture se range dans « Plus » avec les autres.
- **Écrans concernés** : Réglages généraux.

### Consommation (page à part)
- **Disposition générale** : ouverte par le lien « Voir la consommation », sous le bloc « Modèles » des Réglages généraux, elle remplace la page Réglages généraux (le bouton « Réglages généraux » de la barre du haut garde son repère). En haut, le bouton-lien « ← Retour aux réglages généraux », puis le titre « Consommation », puis, seulement quand les jauges du haut ne se mettent plus à jour, une phrase courte juste sous le titre, 24 px au-dessus de la suite (en rouge, sans gras, suivie du lien « Renouveler la clé » vers la marche à suivre de la page de présentation de la factory, quand Claude a refusé la clé d'abonnement : « Claude a refusé la clé d'abonnement de la factory (dernier relevé il y a 3 h). » ; en gris quand Claude n'a pas donné les pourcentages : « Claude n'a pas donné les pourcentages au dernier relevé (il y a 3 h) : rien à faire, la factory réessaie toute seule. »), puis les deux listes « Période » et « Taille » (Toutes les demandes, Petites, Grosses ; une demande « moyenne » d'avant compte dans « Grosses ») côte à côte, le tableau des chiffres, une ligne grise en petit (13 px) sous le tableau (« Équivalent au tarif public de Claude du 3 nov. 2026. Ce n'est pas une facture. »), et enfin le bloc encadré « Mon forfait » (son titre, posé sur le cadre, est un titre de niveau 2). Dans ce bloc, ce qui se fait à chaque fois vient d'abord : « Nouveau relevé » (deux champs courts en pourcentage, « Noter le relevé »), la question « Oui » / « Non » / « Annuler » sur l'usage hors factory quand elle se pose, le dernier relevé avec « Supprimer ce relevé », le partage de la semaine en gras (« Jauge tous moteurs à … ») puis la ligne d'étalonnage en gris et en petit ; tout en bas, la remise à zéro, réglée une fois, tient sur une ligne (« Remise à zéro : jeudi 0 h · Fable : lundi 8 h ») avec « Modifier », qui rouvre ses listes jour et heure avec « Enregistrer » et « Annuler ». Tant qu'elle n'est pas enregistrée, ses listes viennent en premier dans le bloc. Après « Mon forfait », 24 px plus bas et en dernier sur la page, le bloc encadré « Qualité » (même cadre, titre posé sur le cadre, de niveau 2) : la liste « Projet » (« Tous les projets » par défaut, puis chaque projet par ordre alphabétique ; la changer ne touche que ce bloc ; sur ordinateur, à la largeur de son contenu comme les listes du haut), puis un tableau simple, sans cadre intérieur, des 8 dernières semaines, la plus récente en haut, en quatre colonnes (« Semaine du », étroite, puis « Allers-retours », « Bugs », « Pièges revenus »), 640 px au plus sur ordinateur ; les dates en maigre, les chiffres portent le poids. Il finit par la ligne « 8 semaines », faite comme la ligne « Total » du tableau du haut (en gras, filet de 2 px au-dessus) : la moyenne des allers-retours sur toutes les demandes notées, le total des bugs, le total des pièges revenus. **Règle des cases vides** : une case sans chiffre veut dire « pas de mesure » dans toutes les colonnes ; elle reste vide à l'écran, jamais « 0 », et un lecteur d'écran y lit « aucune donnée » ; « 0 » n'apparaît que pour une mesure qui vaut zéro. Une semaine sans aucune activité (ni livraison, ni bug, ni chasse) reste à sa place, sa date en gris. Quand un projet a trop de demandes fermées récentes pour être relu jusqu'au début des 8 semaines, les semaines qui commencent avant ce qui a pu être lu ne sont pas montrées (ni vides, ni en gris) : le tableau a moins de lignes, la semaine en cours restant toujours, et sa dernière ligne dit le nombre de semaines montrées (« 3 semaines », « 1 semaine ») au lieu de « 8 semaines » ; la phrase « aucune demande livrée » n'apparaît alors pas, les semaines connues restent montrées. Tant que moins de 4 semaines ont des allers-retours, une ligne grise en petit (13 px) sous le tableau : « Pas encore assez de semaines à montrer. ». Sans demande livrée en 8 semaines, une seule phrase grise à la place du tableau, sans cadre (jamais une carte dans le cadre du bloc), la liste restant au-dessus. Le bloc dit « Chargement… » en gris pendant sa lecture, sans retenir le reste de la page. Un projet illisible est nommé sous la liste, en rouge sans gras (« Les chiffres de qualité de <projet> n'ont pas pu être lus. »), suivi du bouton secondaire « Réessayer » (44 px), qui ne relit que les projets illisibles et ne redessine que ce bloc. Aucun graphique. Pendant la lecture des chiffres, le seul mot gris « Chargement… ». Sans aucune mesure, seule la phrase dans un cadre en pointillés reste (ni listes, ni ligne du tarif).
- **Tableau de chiffres** : dans un cadre surface (filet d'un pixel, coins 10 px), une ligne d'en-tête grise en petit, qui passe à la ligne entre les mots si besoin (« Type de tâche », « Moteur · effort », « Tâches », « Total », « En moyenne », puis « Semaine Fable » et « Semaine tous moteurs » seulement quand leur jauge est étalonnée), une ligne par type de tâche (« Réfléchir », « Exécuter » : l'agent qui pilote et les mesures d'avant les deux rôles y sont rangés), moteur et effort, dans l'ordre des Réglages généraux. Les nombres sont alignés à droite, en chiffres tabulaires ; seuls les chiffres sont en mono (l'unité, « $ », « M de tokens », reste dans la police du texte). Sous les dollars, le nombre de tokens en petit et en gris (sur téléphone, sur deux lignes au besoin : « 1,5 M » puis « de tokens », jamais coupé dans le nombre). À la place d'un chiffre, une expression (« trop peu de mesures », « tarif inconnu ») est en petit, en gris, dans la police du texte ; les lignes dépliées d'une ligne qui dit déjà « trop peu de mesures » montrent « — », comme la case « Semaine Fable » d'une ligne d'un autre moteur (la ligne « Total » garde son chiffre). Le nom du type, en gras avec un chevron, est un bouton (sans soulignement au survol) : il déplie dessous les lignes de ce qu'il contient (fond surface 2, la nuit fond filet pour se détacher du tableau ; nom décalé, en maigre, mêmes colonnes). La dernière ligne « Total », en gras, est séparée par un filet de 2 px. Les sept colonnes tiennent dans la largeur d'un ordinateur. Un projet illisible est signalé au-dessus des listes, en rouge (« Les chiffres de <projet> n'ont pas pu être lus. »).
- **Cadre qui défile** : quand des colonnes dépassent à droite, le contenu s'estompe vers le bord droit (fondu de 40 px) tandis que le cadre garde son filet et ses coins ; le fondu disparaît une fois au bout. La première colonne reste en place pendant le défilement, sur le fond de sa ligne, avec un filet d'un pixel à sa droite sur téléphone ; elle y est assez étroite (7 em environ, décalage des lignes dépliées de 24 px) pour que « Tâches » et « Total » se lisent sans défiler dès 320 px, hors du fondu.
- **Boutons et champs inactifs** : opacité 55 %, curseur normal. Le bouton qui enregistre dit « Enregistrement… » le temps de l'écriture. « Noter le relevé » reste actif avant la remise à zéro et répond « Choisissez d'abord la remise à zéro. ». Une remise à zéro incomplète est refusée par « Choisissez un jour et une heure. », qui disparaît dès qu'une liste change.
- **Suppression en deux temps** : « Supprimer ce relevé » devient « Confirmer la suppression » au premier toucher ; le second supprime. Toute autre action (liste, champ, autre bouton) le ramène à « Supprimer ce relevé ». Pas de fenêtre de confirmation.
- **Sommaire ou navigation** : le lien de retour ramène aux Réglages généraux tels qu'on les a laissés (choix non enregistrés compris) ; aucun autre sommaire. Après « Noter le relevé », le focus va à la question ; après l'enregistrement, au message, sinon au champ « Tous moteurs (%) ».
- **Largeur** : celle du contenu du projet ; le tableau prend toute la largeur, les champs de relevé sont courts.
- **Libellés et explications** : libellés en gras au-dessus des listes et des champs ; seules explications, la ligne grise sous la question « Avez-vous utilisé Claude en dehors de la factory depuis le relevé précédent ? » et, dans le bloc « Qualité », la ligne grise « Pas encore assez de semaines à montrer. ».
- **Volets repliables** : les lignes du tableau, repliées par défaut (le chevron tourne quand la ligne est dépliée) ; la remise à zéro, repliée sur une ligne une fois enregistrée.
- **Sur téléphone** : une seule colonne ; les deux listes l'une sous l'autre, de même largeur ; dans le tableau, « Moteur · effort » passe en gris sous le nom du type, pour que « Tâches » et « Total » se voient sans défiler ; les titres de colonnes et « trop peu de mesures » restent sur une ligne, et un nom de type sur deux lignes reste dans sa ligne ; les autres colonnes défilent de gauche à droite dans le cadre sans faire déborder la page. Les quatre colonnes du bloc « Qualité » tiennent dans la largeur sans défiler, leurs titres sur deux lignes au plus ; sa liste « Projet » prend toute la largeur.
- **Écrans concernés** : Consommation.

### Pile des contrôles (page à part)
- **Disposition générale** : ouverte par le bouton « Contrôles » de la barre du haut, placé juste avant « Réglages généraux », elle remplace l'écran du projet comme les Réglages généraux ; elle est la même quel que soit le projet ouvert. En haut, le bouton-lien « ← Retour au projet », le titre « Pile des contrôles », une phrase grise d'une ligne (« Tous les projets partagent le serveur de dev : un seul contrôle passe à la fois. »), puis le bandeau du contrôle en cours : cadre vert pâle (fond « ok » doux, filet « ok »), coins 14 px, point vert, une petite ligne grise « **En cours** · projet · #n » (sans « #n » quand le titre est déjà « Demande #n »), le titre de la demande en gras, et à droite « depuis 6 min » en gris ; sans contrôle en cours, le même cadre en surface neutre dit « Aucun contrôle en cours. » ; un contrôle anormalement long passe le cadre et le point en orange doux (fond et filet « avertissement »), avec sous le titre la ligne « Anormalement long : les autres contrôles attendent. » et le lien « Voir sur GitHub ». 24 px plus bas, le titre de niveau 2 « À suivre » avec le nombre dans une pastille, puis la liste numérotée des contrôles qui attendent, dans leur ordre de passage, dans un cadre surface (filet d'un pixel, coins 14 px), une ligne par contrôle séparée par un filet : la poignée (⠿, bouton de 44 px), le rang en chiffres mono gris, puis le titre en gras (une ligne, coupé par « … » sur ordinateur) et dessous, en gris et en petit, le projet, « #n », une pastille au contour fin en mono (« contrôles » ou « suite de branche » ; aucune pour la suite complète, dont le titre le dit ; « #n » absent quand le titre est déjà « Demande #n ») et l'attente (« attend depuis 3 min », « à l'instant ») ; à droite, le bouton secondaire « Passer en tête » (pas sur la première ligne). Sous la liste, une ligne grise en petit : « Glissez une ligne par sa poignée pour changer l'ordre. Le contrôle en cours n'est jamais interrompu. » (l'aide du clavier n'est lue que par le lecteur d'écran). Aucune barre de progression ni heure estimée.
- **Déplacer** : la ligne prise par sa poignée suit le doigt ou la souris parmi les autres (contour encre de 2 px, ombre légère) ; lâchée, le nouvel ordre s'affiche aussitôt et s'enregistre, et le message du bas le confirme (« « titre » passe en n° 1. ») ; un échec remet l'ordre d'avant avec le message « L'ordre n'a pas pu être enregistré. ». Au clavier, la poignée prend les flèches haut et bas (et Début, Fin) ; après tout déplacement, le focus va à la poignée de la ligne déplacée ; le nouveau rang est annoncé au lecteur d'écran (« … passe en n° 1. »).
- **États** : « Chargement… » gris à l'ouverture ; pile vide : « Aucun contrôle n'attend la machine. » ; serveur de dev en secours GitHub : la seule phrase grise « Le serveur de dev ne fait pas de contrôles pour l'instant : ils passent sur les machines GitHub, sans attendre. » ; GitHub qui ne répond pas : une ligne grise sous la liste (ou à la place de tout à l'ouverture). **Hors de la pile** (#845) : une modification de la colonne « Contrôles » du tableau que la pile ne tient pas est toujours montrée plus bas, sous le titre de niveau 2 « Hors de la pile » et sa pastille, dans le même cadre que la liste (sans poignée ni rang) : son titre en gras, puis en gris et en petit le projet, « #n » et la raison (« sur les machines GitHub, sans attendre » pour un projet public ou servi par GitHub, « l'agent la corrige, ses contrôles repartiront ensuite » pendant une correction, « se prépare, pas encore dans la file » sinon) ; aussi sous la phrase du secours GitHub ; un projet illisible ne cache jamais la pile : une ligne grise en petit le dit (« Certaines demandes à l'étape Contrôles n'ont pas pu être lues. Nouvel essai dans 30 secondes. »). La page se relit toute seule toutes les 30 secondes, jamais sous un doigt qui glisse.
- **Sommaire ou navigation** : le lien de retour ramène au projet tel qu'on l'a laissé ; ouvrir les Réglages généraux ferme la pile, et l'inverse. Tant que la page est ouverte, le bouton « Contrôles » porte le même repère que « Réglages généraux ».
- **Largeur** : celle du contenu du projet ; le bandeau et la liste prennent toute la largeur.
- **Libellés et explications** : la phrase sous le titre et la ligne sous la liste, voulues par le propriétaire dans la maquette validée ; aucun autre texte.
- **Volets repliables** : aucun.
- **Sur téléphone** : une seule colonne ; le bouton « Contrôles » se range dans « Plus » ; dans le bandeau, « depuis 6 min » passe sous le titre ; dans la liste, le titre passe à la ligne au lieu d'être coupé, et « Passer en tête » est toujours visible, sous le texte de sa ligne, aligné sur le titre (sur ordinateur, il n'apparaît que sur la ligne survolée ou qui a le focus).
- **Écrans concernés** : Pile des contrôles.

### Discussion (onglet « Agent »)
- **Disposition générale** : un grand cadre en deux colonnes qui occupe toute la hauteur restante de l'écran : à gauche (290 px, fond un ton à côté) « Nouvelle conversation » puis la liste des conversations ; à droite l'en-tête de la conversation (titre, bouton plein écran), les messages, et la zone de saisie toujours visible en bas (image, champ, envoi).
- **Sommaire ou navigation** : la liste des conversations à gauche.
- **Largeur** : la largeur des autres onglets ; les messages dans une colonne de lecture de 860 px au plus, centrée. Plein écran sur demande (voir « Issue 460 additions »).
- **Libellés et explications** : une conversation vide montre un titre et trois exemples de messages à toucher, centrés ; rien d'autre.
- **Volets repliables** : les propositions de demande dans une réponse (détail repliable).
- **Conversation passée par le chemin lent** : même disposition qu'une autre, zone de saisie comprise, dès le moment du secours ; le message suivant part dans la même conversation, toujours par le chemin lent (« Nouvelle conversation » repart en direct). Les notes de la conversation ont un filet plein d'1 px, jamais pointillé. La liste mélange les conversations des deux chemins par date.
- **Sur téléphone** : une seule colonne : la liste des conversations, puis la conversation ouverte à sa place ; pas de plein écran. Les petits messages temporaires s'affichent par-dessus la conversation ouverte, juste au-dessus de la zone de saisie.
- **Écrans concernés** : Agent.

### Page d'accueil réduite (connexion, aucun projet)
- **Disposition générale** : une seule carte centrée, titre, une phrase au plus, puis le champ et le bouton.
- **Sommaire ou navigation** : aucun.
- **Largeur** : 560 px au plus, centrée.
- **Libellés et explications** : libellé au-dessus du champ ; message d'erreur court sous le champ.
- **Volets repliables** : aucun.
- **Sur téléphone** : la carte prend toute la largeur, marges de 16 px.
- **Écrans concernés** : connexion à GitHub, « Aucun projet pour l'instant », jeton de lecture de la discussion.

### Fenêtre (par-dessus le projet)
- **Disposition générale** : une fenêtre centrée sur le voile : titre en haut, contenu, puis les boutons en bas à droite (l'action principale en dernier).
- **Sommaire ou navigation** : aucun ; Échap ou « Fermer » la referme.
- **Largeur** : selon le contenu : 380 px (code QR), 640 px (stack technique, mise en production, pas encore en ligne), toujours la largeur de l'écran moins 32 px au plus.
- **Libellés et explications** : titre court ; le texte de la fiche lue en 65 caractères par ligne au plus.
- **Volets repliables** : aucun.
- **Sur téléphone** : presque plein écran, marges de 16 px, le contenu défile et les boutons restent en bas.
- **Écrans concernés** : Ouvrir sur votre téléphone, Stack technique, Mettre en production, Pas encore en ligne, liste des projets (téléphone), image agrandie.
