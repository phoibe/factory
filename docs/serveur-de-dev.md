# Serveur de dev : faire tourner les tâches de vos projets privés sur votre machine

Les tâches automatiques de la factory (tri des demandes, vérification toutes les 5 minutes, contrôles, vérification
des aperçus et de la mise en ligne) d'un **projet privé** tournent sur votre serveur de dev quand ses runners sont
connectés à GitHub, et repassent toutes seules sur les machines GitHub quand il est éteint ou déconnecté. Vous
économisez ainsi votre quota GitHub. Les projets publics restent toujours sur les machines GitHub (gratuites pour eux).

Deux choses à faire :

1. **Une seule fois** : créer la clé d'accès qui permet à la factory de voir si le serveur est connecté et de
   basculer d'une machine à l'autre (5 minutes).
2. **Pour chaque projet privé** : installer ses runners sur le serveur, avec une seule commande (5 minutes la
   première fois, 1 minute pour chaque projet suivant).

Un « runner », c'est un petit programme qui attend sur votre serveur et exécute les tâches du projet. Ces tâches
sont de trois familles :

- celles qui font tourner le **code du projet** (ses contrôles, ses tests) ;
- celles qui utilisent **vos clés** (prendre en compte votre réponse, publier le rapport) et ne font jamais tourner
  le code du projet ;
- pour un projet qui a une commande « Déployer », sa **mise en ligne**, qui se sert des clés de mise en ligne de ce
  seul projet.

Les familles ne se mélangent jamais : chacune a ses runners, sous son propre compte du serveur. Le **compte du
code** fait tourner le code des projets ; le **compte des clés** fait les tâches qui utilisent vos clés, et le compte
du code ne peut pas entrer chez lui. Ainsi, un code de projet qui se comporterait mal ne peut jamais lire vos clés.
Le **compte de mise en ligne** d'un projet ne sert qu'à la commande « Déployer » de ce projet, et c'est là que la
commande d'installation prépare ses clés de mise en ligne : ni le compte du code, ni le compte des clés, ni la mise en ligne d'un autre projet
ne peuvent y entrer.

Chaque projet privé a donc **2 runners** sur le serveur : 1 pour le code et 1 pour les clés, plus 1 runner de mise en
ligne pour un projet qui a une commande « Déployer ». Un seul passage de contrôles tourne à la fois sur la machine,
dans l'ordre d'arrivée : un deuxième runner du code n'y gagnerait rien.

## 1. Créer la clé d'accès des runners (une seule fois)

1. Ouvrez <https://github.com/settings/personal-access-tokens/new>.
2. **Token name** : `factory runners`. **Expiration** : 1 an (la factory vous prévient une semaine avant la fin).
3. **Repository access** : « Only select repositories », puis cochez vos projets privés (pensez à ajouter les
   nouveaux plus tard ; un projet que la clé ne voit pas reste simplement sur les machines GitHub).
   Le réveil régulier de la factory, toutes les 5 minutes, n'atteint aussi que les projets cochés, publics compris : un
   autre projet n'avance qu'à ses propres événements GitHub (un message, une étiquette).
4. **Repository permissions** :
   - **Administration** : Read-only (voir si les runners du serveur sont connectés) ;
   - **Variables** : Read and write (noter dans chaque projet « serveur » ou « GitHub ») ;
   - **Actions** : Read and write (relancer sur GitHub les tâches coincées sur le serveur éteint) ;
   - **Contents** : Read-only (lire le réglage de chaque projet) ;
   - **Dependabot alerts** : Read-only (la veille de nuit des failles lit les bibliothèques vulnérables) ;
   - **Issues** : Read and write (la veille de nuit ouvre la demande « Sécurité : … » du projet touché, et la
     « Reconstruction des réglages » recrée les étiquettes disparues d'un projet privé ; sans ce droit, ces étiquettes
     sont listées à refaire à la main) ;
   - « Metadata » est cochée d'office.

   Pour la veille de nuit des failles, cochez dans **Repository access** tous vos projets, publics compris, puis
   allumez une fois les alertes de GitHub pour tous vos projets : <https://github.com/settings/security_analysis>,
   ligne **Dependabot alerts**, **Enable all**, et cochez « Automatically enable for new repositories ». La clé reste
   en lecture seule sur « Administration » exprès : en écriture, elle pourrait supprimer un projet.
   La veille ne voit que les projets de votre compte, pas ceux d'une organisation. Sans les deux droits ci-dessus, elle
   ne lit rien : le journal de la tâche « Veille de nuit des failles » dit alors « not read (403) » pour chaque projet.
5. **Generate token**, puis copiez la clé.

Ouvrez ensuite <https://github.com/phoibe/factory/settings/secrets/actions>, **New repository secret** :
nom `FACTORY_RUNNERS_TOKEN`, valeur : la clé copiée. C'est tout.

## 2. Installer les runners d'un projet privé

### Ce qu'il vous faut

- Un terminal ouvert sur votre serveur de dev (par exemple depuis votre Mac, comme d'habitude avec Tailscale).
- Votre mot de passe du serveur : la commande peut vous le demander pour installer des logiciels.
- Le nom du projet privé (par exemple `mon-appli`).

Rien à ouvrir ni à régler sur le serveur : il reste derrière Tailscale. Les runners vont eux-mêmes chercher leur
travail chez GitHub.

### La commande

Copiez cette ligne dans le terminal du serveur, remplacez `mon-appli` par le nom de votre projet, puis appuyez sur
Entrée :

```
bash <(curl -fsSL https://raw.githubusercontent.com/phoibe/factory/stable/scripts/dev-server.sh) mon-appli
```

Les outils Mac « Nouveau projet » et « Adopter un projet » la lancent eux-mêmes à la fin, pour un projet privé : ils se
connectent à votre serveur (par `ssh`) et y installent les runners. La première fois, ils vous demandent l'adresse du
serveur (par exemple `pierre@mon-serveur`) ; elle reste sur votre ordinateur, jamais envoyée à GitHub. Si le serveur
demande votre mot de passe ou une connexion à GitHub, répondez dans la même fenêtre. S'il ne répond pas, la mise en
place se termine quand même et l'outil vous donne la ligne à relancer.

Si vous ne mettez pas de nom de projet, la commande vous montre la liste de vos projets privés de la factory et vous
choisissez par numéro.

Pour ramener d'un coup tous vos projets privés de la factory à leurs 2 runners (par exemple après une mise à jour de
la factory qui en retire), lancez une seule fois :

```
bash <(curl -fsSL https://raw.githubusercontent.com/phoibe/factory/stable/scripts/dev-server.sh) --tous
```

La commande passe vos projets un par un : elle ajoute ce qui manque et retire les runners en trop qu'elle avait mis sur
ce serveur (un deuxième runner du code ou des clés, un ancien runner « léger »). Un runner occupé par une tâche reste
jusqu'à la prochaine fois ; un projet qui ne passe pas est nommé à la fin, les autres continuent.

### Ce que fait la commande

1. **La première fois seulement**, la commande vous demande de vous connecter à GitHub : elle affiche un code.
   Appuyez sur Entrée, ouvrez https://github.com/login/device sur votre Mac ou votre téléphone, tapez le code,
   validez. Ensuite elle installe les logiciels
   dont les tâches ont besoin, y compris les trois navigateurs que joue la « Suite complète » : Chromium, WebKit
   (celui de Safari) et Firefox. Ils sont téléchargés une seule fois, dans le dossier du compte du code que tous ses
   runners partagent (la commande affiche la place qu'ils prennent). Cela prend quelques minutes. Les contrôles
   de chaque PR ne jouent toujours que Chromium.
   **Serveur installé avant l'arrivée de WebKit et Firefox** : relancez une fois la commande d'installation (celle
   d'un de vos projets privés suffit pour tout le serveur) ; elle installe ce qui manque, puis ne le refait plus.
   **Si les navigateurs ne s'installent pas**, la commande l'affiche, installe les runners quand même et réessaie à la
   prochaine relance. Elle ne s'arrête que s'il manque un outil sans lequel les runners ne marchent pas (Git ou
   Node.js, par exemple), et dit lequel.
   **Ubuntu 26.04** : la commande sait y installer les trois navigateurs. Un projet joue pourtant ses tests avec sa
   propre version de Playwright : une version trop ancienne pour Ubuntu 26.04 (la 1.56.1, par exemple) est à mettre à
   jour dans ce projet pour y jouer sa « Suite complète ».
2. Elle prépare les comptes du serveur : le compte du code et le compte des clés, plus, pour un projet qui a une
   commande « Déployer », son compte de mise en ligne (`factory-ml-` suivi du numéro du projet chez GitHub). Aucun
   n'a accès à votre connexion GitHub.
3. Elle regarde les runners que le projet a déjà, et **ajoute seulement ce qui manque** pour arriver à 4 : 2 pour
   le code, sous le compte du code, et 2 pour les clés, sous le compte des clés.
   - Si une installation précédente s'est arrêtée au milieu, elle vous dit quel runner elle retire, le retire
     entièrement (son dossier, son démarrage automatique et son inscription chez GitHub), puis recommence. Elle ne
     touche jamais un runner qui fonctionne, ni un runner occupé par une tâche, ni un runner installé à la main.
   - Avant d'ajouter quoi que ce soit, elle vérifie qu'il y a la place pour **tous** les runners à ajouter (ceux du
     code et ceux des clés), en gardant 5 % du disque libre. Sinon, elle s'arrête avec trois chiffres : la place
     libre, la place nécessaire et ce qu'il manque. Aucun runner n'est écrit sur le serveur ni inscrit chez GitHub
     (seul le relevé de la place, quelques petits fichiers, est mis en place, voir plus bas) : faites de la place,
     puis relancez la commande.
   - Elle met en place le relevé de la place libre du serveur (voir plus bas) et en envoie un premier tout de suite.
     Elle le fait avant de vérifier la place, même quand l'ajout est ensuite refusé : le panneau montre ainsi la
     place libre d'un serveur trop plein.
   - Les nouveaux runners se servent tous d'une seule copie du logiciel des runners, partagée par tout le serveur
     (voir « Une seule copie du logiciel des runners » plus bas) : chaque nouveau runner ne prend presque pas de
     place en plus.
4. Elle fait démarrer les runners tout seuls à chaque redémarrage du serveur. Un contrôle arrêté faute de mémoire
   échoue seul, le runner continue d'écouter, et un runner arrêté anormalement redémarre seul 15 secondes plus tard.
5. Elle vérifie elle-même que le compte du code ne peut pas entrer chez le compte des clés, ni aucun autre compte
   chez le compte de mise en ligne, et l'écrit : « Séparation vérifiée ». Si ce n'est pas le cas, elle s'arrête et
   dit pourquoi.
6. Elle affiche « C'est prêt » avec le lien pour vérifier. Pour un projet qui a une commande « Déployer », elle prépare
   d'abord sa mise en ligne (partie suivante) et ne dit « C'est prêt » qu'après un essai du déploiement réussi.

### Préparer la mise en ligne d'un projet

Pour un projet privé qui a une commande « Déployer », l'installation continue seule :

1. **Clé GitHub** : une clé en lecture seule, réservée à ce projet, est créée dans son compte de mise en ligne. Seule sa
   partie publique part chez GitHub. L'empreinte de GitHub est comparée à celle que GitHub publie ; une différence
   arrête tout.
2. **Serveur de production** : le projet le décrit dans ses réglages (adresse et compte qui reçoit la mise en ligne,
   dépôt de production, fichier qui dit la version en service). Votre ordinateur vous montre tout cela, l'empreinte du
   serveur et la ligne ajoutée, puis attend votre « oui ». Votre propre accès ne sert que cette fois.
   - **Garde-fou** : la clé du projet peut seulement envoyer et lire son code, et lire sa version en service. Tout le
     reste est refusé, y compris ouvrir une session. Le garde-fou est installé s'il n'y en a pas. S'il y en a déjà un
     d'une autre forme, la commande n'y touche pas : elle vous montre quoi y ajouter.
   - **Compte** : un administrateur est toujours refusé. Un compte qui a accès à Docker est accepté, grâce au garde-fou,
     et l'écran vous le dit. Si le compte n'existe pas encore, vous recevez les commandes à lancer vous-même.
   - **Empreinte** : elle est lue sur le serveur lui-même. Si votre ordinateur ne connaît pas encore ce serveur, vous
     recevez la commande à y lancer, puis vous collez sa réponse. Une différence arrête tout.
   - **Copies** : chaque fichier modifié est d'abord copié à côté, avec la date.
3. **Préparation du projet** (dépôt de production, adresse publiée), s'il en a une. Ce que le garde-fou refuse à la clé
   du projet, elle vous le donne en commande à lancer, puis réessaie.
4. **Essai du déploiement** : rien n'est publié. Réussi : « C'est prêt ». Raté, absent, ou étape sautée : « Pas encore
   prêt », avec la liste de ce qui manque. Le bouton « Mise en production » reste utilisable.
5. **Anciennes clés**, si le projet en signale sous le compte du code : la commande propose de les supprimer et de
   retirer leur accès. Rien n'est effacé sans votre « oui ». Sur le serveur de production, vous les retirez avec votre
   propre accès, par la commande affichée ; une clé qui y entre encore est gardée.

Tout part de votre ordinateur, avec l'outil d'ajout d'un projet. Pour un projet déjà installé, ou pour reprendre une
préparation interrompue, dans le Terminal de votre ordinateur (remplacez `mon-appli`) :

    bash <(curl -fsSL https://raw.githubusercontent.com/phoibe/factory/stable/scripts/factory.sh) mise-en-ligne mon-appli

La commande que donne le tableau de bord, lancée sur le serveur de dev, fait la même chose, sauf l'étape 2 : elle vous
donne alors cette ligne à lancer sur votre ordinateur.

### Vérifier que ça marche

Ouvrez la page des runners du projet (remplacez `mon-appli`) :
`https://github.com/phoibe/mon-appli/settings/actions/runners`

Vous devez y voir 2 runners avec un point vert et le mot **« Idle »** : ils sont connectés et attendent du travail.
Quand une tâche tourne, ils affichent « Active ».

Au plus tard 15 minutes après, le panneau (onglet « Paramètres », « Avancé », section « Machine des tâches ») affiche
« Serveur de dev : en ligne » pour ce projet.

## Ce qui se passe ensuite

- Toutes les 15 minutes, la factory demande à GitHub si les runners de chaque projet privé sont connectés (votre
  serveur, derrière Tailscale, n'a rien à ouvrir).
- Serveur éteint ou déconnecté : le projet passe sur les machines GitHub, les tâches coincées sur le serveur sont
  annulées puis relancées sur GitHub, et vous recevez une notification. Il revient sur le serveur, avec une
  notification, dès qu'il est de nouveau connecté : rien ne reste bloqué.
- Chaque famille suit ses propres runners : les tâches du code vont sur les runners du code, celles qui utilisent
  vos clés sur les runners des clés. Si les runners des clés sont éteints, leurs tâches passent sur les machines
  GitHub, jamais sur les runners du code.
- La mise en ligne d'un projet sur le serveur ne tourne que sur son runner de mise en ligne, jamais ailleurs. S'il
  est éteint ou pas encore installé, elle attend et repart toute seule dès qu'il est connecté. Le tableau de bord le
  dit en haut du projet, avec la commande à lancer, avant même un clic sur « Mise en production » (par exemple quand
  un projet reçoit sa commande « Déployer » après son installation) ; la carte de la mise en production le dit aussi
  dès que la mise en ligne part. Les deux se fient au dernier contrôle (toutes les 15 minutes environ) ; sans contrôle
  récent, la carte dit que l'état du runner n'a pas pu être vérifié.
- Serveur allumé mais occupé : les tâches attendent leur tour sur le serveur.
- L'agent de secours (un projet réglé pour travailler dans GitHub) tourne toujours sur les machines GitHub, jamais
  sur votre serveur.
- Sans clé, clé expirée ou refusée : tout reste sur les machines GitHub, et le panneau affiche « clé d'accès
  manquante ». Une clé qui expire alors qu'un projet est sur le serveur ne peut plus le remettre sur GitHub : d'où
  l'alerte une semaine avant l'expiration.

## La place libre du serveur

Toutes les 5 minutes, le serveur relève lui-même la place libre du disque où sont installés ses runners, et
l'envoie à la factory (un pourcentage, rien d'autre). Le panneau l'affiche dans « Paramètres », section « Machine
des tâches ».

**Pour l'activer, relancez une fois la commande d'installation sur le serveur** (celle d'un de vos projets privés,
une seule fois suffit pour tout le serveur). D'ici là, le panneau affiche « place libre inconnue » et rien ne change.

Ensuite :

- **Sous 15 %** : vous recevez une notification, « Serveur de dev : il reste 12 % de place libre. », et un bandeau
  s'affiche en haut du panneau avec le chiffre et l'heure de la mesure (« 12 % de place libre à 12 h 32 »), tant que la place reste sous 15 %. Rien d'autre ne change : les
  tâches continuent de tourner sur le serveur.
- **Sous 5 %** (serveur de dev presque plein) : vous recevez une notification, « Serveur de dev presque plein (4 %
  de place libre) : les tâches passent sur les machines GitHub. ». Les nouvelles tâches de vos projets privés partent
  sur les machines GitHub, comme quand le serveur est éteint, celles qui utilisent vos clés comprises ; celles déjà
  commencées sur le serveur vont au bout.
  Les cartes des demandes concernées indiquent « serveur de dev presque plein : contrôles sur les machines GitHub ».
  Pendant ce temps, ces tâches consomment votre quota GitHub.
- **Retour au-dessus de 10 %** : les nouvelles tâches reviennent sur le serveur et la mention disparaît des cartes.
  Entre 5 % et 10 %, rien ne bouge, pour éviter les allers-retours quand la place hésite autour de 5 %.
- **Retour au-dessus de 15 %** : le bandeau disparaît et vous recevez « Serveur de dev : la place est revenue (22 %
  de place libre). »

**Un changement net se voit vite.** Le bandeau, les notifications et le passage sur les machines GitHub suivent un
contrôle de la factory, que GitHub ne lance parfois que toutes les quelques heures. Le serveur le lance donc lui-même
quand la place passe sous 15 % ou sous 5 %, remonte à 15 % ou plus, repasse au-dessus de 10 % après avoir été presque
pleine, ou a bougé d'au moins 5 points : une fois par quart d'heure au plus. Un serveur installé avant cette nouveauté
ne le fait qu'une fois la commande d'installation relancée. Le bandeau s'efface quand le dernier contrôle a plus de
2 heures ; la carte d'alerte, elle, reste ouverte.

**`/tmp` aussi.** Sur beaucoup de serveurs, `/tmp` est gardé en mémoire vive, à part du disque des runners, et bien
plus petit. Le relevé regarde donc les deux et envoie le plus bas ; la notification dit lequel manque de place
(« … de place libre dans /tmp » ou « … sur le disque »). Si `/tmp` est sur le disque des runners, un seul chiffre est
envoyé, celui du disque.

Trois notifications au plus, jamais répétées tant que la place reste du même côté. Si la place tombe d'un coup
sous 5 %, vous ne recevez que celle des 5 %. En dehors du ménage automatique ci-dessous (et seulement si vous l'avez
accepté), la factory n'efface rien pour faire de la place.

Le panneau affiche « place libre inconnue », et rien ne bascule à cause de la place, quand le serveur n'a pas encore
été réglé, quand il est éteint ou déconnecté, ou quand son dernier relevé date de plus d'une demi-heure. Si le
serveur était déjà presque plein à ce moment-là, les tâches restent sur les machines GitHub jusqu'à un nouveau
relevé.

## Le ménage automatique

Les tâches laissent des fichiers derrière elles sur le serveur. Le ménage automatique les enlève tout seul, pour que
la place ne file pas. Il ne s'occupe que de ce que les runners ont laissé, et seulement de cette liste fermée :

- les fichiers temporaires des runners, laissés par une tâche finie depuis plus d'une heure ;
- les outils téléchargés par les runners qui n'ont pas servi depuis 7 jours ;
- les restes d'un projet qui n'est plus installé et qui n'ont pas servi depuis 30 jours (rien de ce genre n'est enlevé
  tant qu'un runner de toute une organisation est sur le serveur) ;
- les anciennes versions des navigateurs de test, quand une plus récente est là et que l'ancienne n'a pas servi
  depuis 30 jours ;
- les anciennes bases de vulnérabilités, dans les mêmes conditions (une plus récente est là, 30 jours sans servir) ;
- dans `/tmp`, les restes de tests des comptes des runners qui n'ont pas changé depuis 24 h et qu'aucun programme n'a
  ouverts, et seulement ceux-ci : `playwright_*`, `playwright-artifacts-*`, `pytest-of-*/pytest-*`, `pip-*`, `tmp*`
  (ajouté par la version 2 de la liste : il demande votre nouveau « oui »). Ce que d'autres comptes (le vôtre
  compris) ont mis dans `/tmp` n'est jamais touché, même quand `/tmp` est presque plein.

Par ailleurs (sans attendre votre « oui »), chaque passage de contrôles lancé sur le serveur écrit ses fichiers temporaires dans un dossier à
lui, sur le disque des runners (plus dans `/tmp`), effacé à la fin du passage, réussi ou non : le ménage de `/tmp`
n'est plus qu'un filet de sécurité.

**Ce qu'il ne touche jamais** : votre propre compte (celui avec lequel vous lancez la commande), vos propres
applications, qui tournent sous votre compte, les dossiers de travail des projets installés sur le serveur, ce qu'un
programme encore en marche utilise, et tout ce qui n'est pas dans la liste ci-dessus. Il ne travaille pas en administrateur : il n'a que les droits des comptes des runners,
et ne peut donc enlever que ce qui leur appartient. Il n'enlève rien à un runner occupé par une tâche, et attend
quand un passage de contrôles tient la machine.

**L'essai à blanc, puis votre « oui ».** La première fois, la commande d'installation fait un passage à blanc : elle
montre, lieu par lieu, ce que le ménage enlèverait aujourd'hui et la place que ça libérerait, sans rien enlever.
Elle vous dit aussi si d'anciennes versions traînent dans votre propre compte (le ménage n'y touchera pas : c'est à
vous de voir). Puis elle demande « Activer le ménage automatique ? ». Seul « oui » l'active ; toute autre réponse,
ou pas de réponse, le laisse arrêté et rien n'est enlevé. Si une version plus récente de la factory ajoute un lieu à
la liste, la commande vous repose la question en marquant le nouveau lieu ; sans « oui », le ménage continue avec la
liste que vous aviez acceptée.

**Quand il passe.** Une fois chaque nuit, entre 2 h et 6 h du matin (heure du serveur), jamais en pleine journée : après
votre « oui », le premier passage a donc lieu la nuit suivante. Si le serveur était éteint cette nuit-là, le passage
attend la nuit suivante. Et une fois de plus, à toute heure, dès que la place libre passe sous 15 %.

**Où le voir.** Le panneau montre le dernier ménage à côté de la place libre (« Paramètres », section « Machine des
tâches », et le bandeau quand la place manque) : « Dernier ménage le 9 décembre : 1,2 Go libérés. ». Le détail de
chaque passage (ce qui a été enlevé, ce qui a été laissé et pourquoi) est gardé sur le serveur : voir « Pour la
technique ».

**L'arrêter.** Relancez la commande d'installation en ajoutant `--sans-menage` :

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/phoibe/factory/stable/scripts/dev-server.sh) --sans-menage
```

Le ménage s'arrête tout de suite, même s'il était en train de passer, et n'enlève plus rien. Pour le remettre, relancez la commande d'un projet sans
`--sans-menage` : elle refait l'essai à blanc et vous repose la question.

## Projets installés avant la séparation

Un projet privé installé avant l'arrivée du compte des clés n'a pas encore ses runners des clés. Si vous ne faites rien,
rien ne bloque : ses tâches qui utilisent vos clés tournent sur les machines GitHub en attendant, et vous recevez
une seule notification. Ses autres tâches restent sur le serveur.

Le panneau (onglet « Paramètres », « Avancé », section « Machine des tâches ») affiche alors pour ce projet :
« À sécuriser : relancez la commande d'installation sur le serveur », avec la commande et un bouton pour la copier.

Lancez la commande une fois pour chaque projet privé concerné : elle garde les runners du code et ajoute les 2
runners des clés. Au plus tard 15 minutes après, les tâches qui utilisent vos clés reviennent sur le serveur et
l'avertissement disparaît.

## Un passage de contrôles à la fois

Les suites de tests de deux projets qui tournent ensemble sur le serveur se ralentissent et peuvent échouer sans
raison. La factory réserve donc la machine : le passage de contrôles d'une modification (de la première étape
jusqu'à la relance des rouges comprise) garde le serveur pour lui seul du début à la fin, et un seul passage la
tient à la fois, tous projets confondus. Les autres attendent leur tour, dans l'ordre d'arrivée.

- **Ce que montre la carte.** Tant que son passage attend, la carte d'une modification affiche « En attente de la
  machine », avec, quand le panneau le sait, qui la tient (« En attente de la machine, tenue par la PR #629 de
  Mon-site »). Au-delà d'une heure, elle le dit : « Attend la machine depuis 1 h 10, tenue par la PR #629 de
  Mon-site ». Dès que le passage commence, elle affiche « Contrôles automatiques en cours », et son temps repart
  de zéro.
- **Attendre n'est jamais un échec.** Une modification qui attend la machine n'a pas de contrôle rouge, ne part pas
  en correction, et ce temps ne compte pas dans la « Durée maximale des contrôles ». L'attente n'a pas de limite :
  le passage attend son tour, aussi longtemps qu'il le faut.
- **Les suites de branche.** Les suites que vos projets lancent eux-mêmes (sur `main`, `preprod` ou à heure fixe)
  attendent leur tour, comme les modifications, dans l'ordre d'arrivée, à toute heure. Une ligne discrète au-dessus
  des colonnes le dit pour chaque suite de branche qui attend : « La suite de main attend la machine depuis
  2 h 10 ». Une suite qui attend n'échoue jamais à cause de l'attente. Si deux lancements de la même suite attendent,
  seul le plus récent teste : l'ancien apparaît annulé, jamais réussi. Une suite déjà commencée n'est jamais arrêtée.
- **La suite avant mise en ligne.** Les tests dont une mise en ligne attend le résultat passent eux aussi dans l'ordre
  d'arrivée. La mise en ligne
  elle-même, un aperçu ou la remise à jour d'un environnement de dev ne testent rien : ils partent aussitôt.
- **La case à décocher.** Dans « Paramètres », section « Contrôles automatiques », la case « Réserver le serveur de
  dev pendant les contrôles » est cochée par défaut. Décochée, ce projet ne réserve plus rien et n'attend plus
  personne : ses contrôles partent aussitôt, quitte à tourner en même temps que d'autres.
- Sur les machines GitHub, rien n'est réservé : chaque tâche y a sa propre machine.

## Une seule copie du logiciel des runners

Chaque runner avait sa propre copie complète du logiciel des runners, d'environ 680 Mo. Désormais, tous les runners
du serveur se servent d'une seule copie, partagée, qui appartient à l'administrateur du serveur : les tâches des
projets peuvent s'en servir mais pas la modifier, si bien qu'un projet ne peut pas piéger les runners d'un autre.
Chaque runner qui y passe libère environ 680 Mo.

**Ce que fait la commande pour un projet.** Quand vous la relancez pour un projet dont les runners ont encore leur
propre copie, elle les fait passer à la copie partagée :

- Elle commence par vérifier qu'il y a la place pour la copie partagée (si elle n'est pas encore sur le serveur),
  en gardant 5 % du disque libre. Sinon, elle s'arrête avec les trois chiffres, sans avoir touché à aucun runner.
- Elle annonce combien de runners passent et la place gagnée, puis les fait passer **un à la fois**.
- La commande ne coupe pas de tâche en cours : elle n'arrête un runner que lorsqu'il ne fait rien, vu deux fois de
  suite à la fois chez GitHub et sur le serveur lui-même (aucune tâche de ce runner en cours sur la machine). GitHub
  peut encore lui donner une tâche pendant l'attente : la commande la voit et attend qu'elle soit finie. S'il est
  encore occupé au bout d'une demi-heure, elle le laisse tel quel et le nomme à la fin comme « à faire à la prochaine
  relance ».
- Un cas rare reste possible : GitHub peut confier une tâche au runner dans les quelques secondes entre le dernier
  regard et l'arrêt. Cette tâche apparaît alors en échec (croix rouge) ; il suffit de la relancer, elle ira sur un
  autre runner ou sur celui-ci une fois revenu.
- Une fois le runner passé, elle vérifie qu'il est de nouveau connecté chez GitHub. S'il ne l'est pas au bout de
  quelques minutes, elle le remet exactement comme avant, avec sa propre copie, le nomme, et **continue** : les
  autres runners, les vérifications, puis la préparation de la mise en ligne. Les runners déjà passés le restent.
- Un runner qui n'a pas pu passer garde son propre logiciel et marche comme avant. Les fois suivantes, la commande le
  rappelle en une ligne sans l'arrêter ; elle ne réessaie que lorsqu'une nouvelle version du logiciel des runners sort.
- S'il n'est toujours pas connecté une fois remis comme avant, la commande va quand même au bout et le redit en
  dernier, avec le lien vers les réglages du projet. Si c'est le runner des clés ou celui de mise en ligne, elle
  n'annonce pas la mise en ligne prête, car elle en a besoin.
- À la fin, elle dit combien de runners sont passés et la place gagnée.
- Si la commande est coupée en route (terminal fermé, connexion perdue), relancez-la : elle termine ou défait
  d'abord le passage qui était en cours, puis continue.
- Elle ne tourne qu'une fois à la fois sur le serveur : lancée une seconde fois dans un autre terminal, elle le dit
  (« La commande est déjà en cours sur ce serveur… ») et ne fait rien.

**Les runners installés à la main.** Ils ne passent qu'avec votre accord. La commande les montre d'abord, chacun
avec la place qu'il libérerait, et rappelle que chacun garde son démarrage automatique et que les règles de
pare-feu du serveur restent telles qu'elles sont. Puis elle vous demande : « Faire passer ces runners installés à
la main à la copie partagée ? Répondez « oui » pour continuer ». Ils passent seulement si vous tapez « oui » (en
majuscules ou en minuscules), après les runners de la factory et de la même façon, un à la fois. Toute autre
réponse, ou Entrée seule, ne change rien : elle écrit « Runners installés à la main laissés tels quels : relancez
la commande pour les faire passer plus tard » et continue. Certains ne sont jamais proposés, et la commande dit
pourquoi : un runner installé par l'administrateur, démarré avec les droits de l'administrateur, sous un compte
qui a trop de droits, ou sur un autre disque que la copie partagée garde son propre logiciel.

**Les mises à jour.** Les runners ne se mettent plus à jour tout seuls : la copie partagée appartient à
l'administrateur, et un runner ne peut pas la changer. Quand GitHub publie une nouvelle version du logiciel des
runners, relancez la commande d'installation pour chaque projet privé : elle met la copie partagée à la nouvelle
version et y fait passer les runners du projet, de la même façon (un à la fois, sans couper de tâche). GitHub
arrête de donner des tâches à un runner qui a environ un mois de retard : relancez donc la commande au moins une
fois par mois, ou dès que des tâches restent en attente (voir les questions fréquentes).

## Questions fréquentes

**Le projet avait déjà un runner sur le serveur.** Il est gardé tel quel et réutilisé. La commande lui ajoute
seulement l'étiquette de la factory et le démarrage automatique, puis installe ce qui manque pour arriver à 4
(2 pour le code, 2 pour les clés).

**Le serveur avait déjà ses runners, sous un compte à part et protégés par un pare-feu.**
La commande les garde : leur démarrage automatique, écrit à la main, n'est pas réécrit. Elle leur ajoute
seulement l'étiquette de la factory, et installe sur le serveur ce que les contrôles de la factory demandent. Elle
vous propose de les faire passer à la copie partagée du logiciel des runners, et ne le fait qu'après votre « oui »
(voir « Une seule copie du logiciel des runners »). Ce
compte protégé reste le compte du code : les runners du code qui manquent le rejoignent, derrière les mêmes
protections. Seul le compte des clés est ajouté, avec son runner. Un compte qui aurait accès à l'administrateur ou
à Docker n'est jamais repris, ni pour le code ni pour les clés : la commande s'arrête et le dit.

**Un runner qui n'est pas sur ce serveur (un ancien, ou sur une autre machine) ?** La commande le laisse tel quel chez
GitHub, mais ne le compte pas : elle installe 2 runners sur le serveur. Vous pouvez le supprimer depuis la page des runners.

**Le runner du code est numéroté 2 ou 3, ou un runner « hors ligne » de ce serveur traîne dans la liste ?** C'est la trace
d'une installation interrompue. Relancez la commande : elle retire d'abord le runner resté à moitié installé (elle
vous dit lequel), et chez GitHub le runner hors ligne qui n'a plus de
dossier sur le serveur, puis remet le runner du code sous le numéro 1 (le nouveau est ajouté avant que l'ancien parte).
Si la place manque toujours, elle s'arrête avec les trois chiffres. Un runner occupé par une tâche n'est pas touché : relancez simplement la commande un peu
plus tard.

**Le panneau affiche « place libre inconnue ».** Relancez la commande d'installation sur le serveur : elle remet le
relevé en place et en envoie un tout de suite. Si elle dit que la place libre n'a pas pu être envoyée, c'est que la
connexion GitHub du serveur ne marche pas pour le relevé (expirée, ou valable seulement dans ce terminal) : tapez
`gh auth login` sur le serveur, connectez-vous comme la première fois, puis relancez la commande.

**La commande dit que le serveur n'a pas pu lancer le contrôle de la factory.** La place libre est bien envoyée, mais
le bandeau peut avoir plusieurs heures de retard. Relancez la commande : GitHub était peut-être en panne. Si le message
revient, la connexion GitHub du serveur n'a pas le droit de lancer ce contrôle : tapez `gh auth login`, connectez-vous
par le navigateur avec le compte propriétaire de la factory, puis relancez la commande. (Si vous vous connectez avec
un jeton limité à certains projets, il lui faut sur la factory « Actions » et « Variables » en lecture et écriture.)

**La commande refuse d'ajouter un runner par manque de place, et c'est mon premier projet sur ce serveur.** Aucun
runner n'a été écrit ni inscrit, mais le relevé de la place est déjà en place : le panneau montre la place libre du
serveur dans les minutes qui suivent. Faites de la place, puis relancez la commande.

**Je ne sais plus si je l'ai déjà lancée.** Relancez-la sans crainte : elle ne change rien si tout est déjà en place,
et le dit (« Rien à ajouter »).

**Les tâches d'un projet restent en attente alors que ses runners sont connectés.** Le plus souvent, GitHub a
publié une nouvelle version du logiciel des runners et ne donne plus de tâches à ceux qui ont trop de retard : les
runners ne se mettent plus à jour tout seuls. Relancez la commande d'installation pour ce projet sur le serveur :
elle met le logiciel à jour et y fait passer ses runners, un à la fois.

**Un projet public ?** La commande refuse : un projet public n'a jamais de runner sur le serveur. Ses tâches
tournent sur les machines GitHub, gratuites pour lui, et votre serveur n'exécute ainsi jamais le travail proposé par
un inconnu.

**Un projet devenu public ?** Au contrôle suivant (un quart d'heure au plus), la factory retire ses runners du
serveur, arrête ce qui y tournait encore pour lui et le relance sur les machines GitHub, puis vous envoie une alerte.
Si elle n'y arrive pas (la clé « factory runners » ne couvre plus ce projet), le panneau affiche « Projet public avec
des runners encore inscrits sur le serveur de dev : retirez-les » : supprimez-les sur GitHub (« Settings »,
« Actions », « Runners ») ou cochez le projet dans la clé. S'il redevient privé, rien ne revient seul : le panneau
propose la commande d'installation.

**Tailscale est coupé ?** Les runners continuent de travailler tant que le serveur a accès à Internet.

**Un message d'erreur en rouge ?** Il dit en français ce qui manque. Corrigez ce qu'il demande, puis relancez la
même commande.

## Pour la technique

- Copie partagée du logiciel des runners (issue #748, ADR 0053 et 0059) : `/home/factory-runner-software/<version>`
  (`$SHARED_DIR/<x.y.z>`), à root, en lecture seule pour le compte du code et le compte des clés (`verify_shared_copy`
  le contrôle à chaque relance et arrête la commande sinon). La version vient de
  `gh api repos/actions/runner/releases/latest`, l'archive est gardée en cache ; elle est dépaquetée dans
  `$SHARED_DIR/.stage/` (root, 700) puis mise en place d'un coup. Les dossiers d'une version plus ancienne
  (`$SHARED_DIR/<x.y.z>` seulement) sont alors effacés : les runners qui y sont encore (ceux d'un autre projet pas
  encore relancé) gardent tous leurs fichiers, qui restent sur le disque tant qu'un dossier de runner y renvoie.
- Le `bin` et le `externals` de chaque runner sont des arbres de liens durs vers la copie partagée (`cp -al`), pas
  des liens symboliques : le runner retrouve son dossier comme le parent de son vrai `bin`, et un lien symbolique
  l'enverrait dans la copie partagée. Les autres fichiers du haut du dossier (`run.sh`, `env.sh`, …) sont de simples
  copies au compte du runner. Un runner neuf est inscrit par root avec `--disableupdate` dans le dossier de travail
  de root, puis le dossier est donné à son compte sans `bin` ni `externals`. Un runner passé reçoit
  `"disableUpdate": true` dans son `.runner` (seul changement de ce fichier, ancienne version gardée le temps du
  passage dans `.runner.factory-old`).
- Place comptée : 700 Mo pour la copie partagée quand elle manque (+ 250 Mo si l'archive n'est pas en cache), 50 Mo
  par nouveau runner, + 5 % du disque. Un runner dont le dossier est sur un autre disque que `$SHARED_DIR` ne peut
  pas y être lié : un nouveau reçoit une copie complète à root (700 Mo comptés), un ancien garde la sienne.
- Passage d'un runner (`switch_one`) : fichier d'état `/var/lib/factory-dev-server/switch-<id>` (root, 600 : le
  projet, le nom, les étiquettes) ; étiquettes propres retirées (les tâches qui les demandent vont ailleurs, mais cela
  n'empêche pas GitHub de lui en donner une autre : les tâches du code ne demandent que `self-hosted`, étiquette par
  défaut qu'on ne peut pas retirer) ; ce qui protège une tâche, c'est l'attente : deux relevés de suite où GitHub le
  montre `busy=false` et où aucun processus `Runner.Worker` lancé depuis son dossier ne tourne sur le serveur
  (`job_running`, lu par root dans `/proc`), le dernier juste avant l'arrêt (au plus `IDLE_WAIT`, 30 min, sinon
  étiquettes rendues et runner sauté). Fenêtre acceptée : une tâche `self-hosted` donnée par GitHub entre ce dernier
  relevé et l'arrêt (quelques secondes) est annulée par l'arrêt et se relance à la main ; la fermer demanderait l'aide
  du runner lui-même ; arrêt du service ; attente que GitHub le montre hors ligne ; l'ancien `bin`, `externals` et les
  scripts partent dans `$SHARED_DIR/.switch/<id>` (root, 700, même disque : de simples renommages, jamais d'écriture à
  travers un lien posé par une tâche) ; mise en place des arbres liés ; étiquettes rendues, puis démarrage
  (`start_runner` ; #1005 : un runner des clés ou de mise en ligne n'a que son étiquette propre, et GitHub semble
  refuser la session d'un runner qui n'en a aucune, « Failed to create broker session: Bad Request ») ; attente qu'il
  soit en ligne (au plus `ONLINE_WAIT`, 3 min ; une tâche à lui en cours à la fin de l'attente compte comme « en ligne
  »). En ligne : ancienne copie effacée (d'abord renommée d'un coup en `<id>.gone`, nom que la reprise ne lit jamais,
  puis supprimée ; un `.gone` laissé par une commande coupée est supprimé au début de la suivante : une copie à moitié
  effacée n'est jamais prise pour un passage en cours), fichier d'état retiré. Sinon : arrêt, ancienne copie remise,
  `.runner` d'origine, étiquettes rendues, démarrage, et note `/var/lib/factory-dev-server/kept-<projet>-<id>` (root, 600 : le
  projet, le nom, la version refusée) ; la commande continue. Tant que la note porte la dernière version,
  `switch_candidates` laisse ce runner de côté ; elle part quand il passe ou qu'il est retiré (pour réessayer avant,
  l'administrateur supprime ce fichier). Un service qui n'a pas démarré (au passage ou une fois remis) ne laisse pas de note : nouvel essai à
  la relance. Une erreur pendant le déplacement des fichiers arrête toujours la commande. Un runner encore montré en
  ligne après son arrêt est redémarré sans rien changer et laissé pour la prochaine relance.
- Reprise : à la relance, avant tout, chaque fichier `switch-<id>` de ce projet (ceux des autres ne sont jamais
  touchés) est terminé (passage fini et runner en ligne) ou défait (ancienne copie remise depuis
  `$SHARED_DIR/.switch/<id>`), puis les étiquettes sont rendues. Le service ainsi arrêté puis démarré doit avoir
  pour `User=` le compte du dossier et démarrer ce dossier (`runs_folder`) : un `.service` réécrit par une tâche ne
  fait jamais arrêter le runner d'un autre compte. Un `.factory-old` trouvé dans un dossier de runner
  ne compte pas : seuls les fichiers de root font foi. Une seule commande à la fois : `flock` sur
  `/var/lib/factory-dev-server/run.lock`, libéré dès que la commande se termine, de quelque façon que ce soit.
- Runners installés à la main : seulement ceux dont le `.runner` nomme ce projet et que GitHub liste pour lui,
  après « oui ». Leur service n'est qu'arrêté puis démarré (jamais réécrit), aucune règle de pare-feu n'est lue ni
  écrite, `_work` n'est jamais touché. Exclus : dossier à root, service sans `User=` ou avec `User=root`, service dont
  `User=` n'est pas le propriétaire du dossier, compte installé à la main qui n'est pas isolé (`isolated` : groupes `sudo`, `wheel`, `docker`…),
  dossier sur un autre disque.
- Le choix est la variable `FACTORY_RUNS_ON` de chaque projet (les étiquettes des runners, en JSON, par défaut
  `["self-hosted"]`), lue par chaque `runs-on` des workflows de la factory. Sans variable : machines GitHub.
- Le réglage général et l'état du dernier contrôle sont sur la branche `factory-runners` de la factory
  (`settings.json`, `status.json`). Les projets y sont désignés par une empreinte, jamais par leur nom.
- Les étiquettes demandées aux runners se changent dans `settings.json` (`"labels": ["self-hosted", "…"]`). La
  commande d'installation donne à chaque runner du code l'étiquette `factory-dev`.
- Les tâches du code lisent `FACTORY_RUNS_ON`. Les tâches à clés lisent `FACTORY_RUNS_ON_KEYS` (`["factory-cles"]`) :
  decide, relaunch-soon, release, report, preview-wait, preview, production-step, production (`relay.yml`) et sync
  (`sync.yml`). Sans cette variable, elles tournent sur les machines GitHub, jamais sur un runner du code.
- Les runners des clés tournent sous le compte `factory-cles` et sont enregistrés sans les étiquettes par défaut,
  avec la seule étiquette `factory-cles` : aucun travail qui demande `self-hosted` ou `factory-dev` ne peut y tomber,
  et la vérification du quart d'heure ne les compte jamais parmi les runners du code. Elle pose
  `FACTORY_RUNS_ON_KEYS` tant qu'un runner des clés est en ligne, et la retire sinon.
- Le runner de mise en ligne d'un projet qui a une commande « Déployer » tourne sous le compte `factory-ml-<numéro
  du projet>` (le numéro, jamais le nom), dont le dossier est fermé à tous les autres comptes, et n'a que l'étiquette
  `factory-mise-en-ligne`. Seule la tâche `deploy` de `relay.yml` lit `FACTORY_RUNS_ON_DEPLOY`
  (`["factory-mise-en-ligne"]`) : la vérification du quart d'heure la pose d'après le seul réglage du projet (privé,
  sur le serveur), jamais d'après l'état du runner, et n'annule jamais une tâche qui l'attend. Sans cette variable
  (projet public ou réglé sur GitHub), la mise en ligne tourne sur les machines GitHub. Pour un projet qui a une
  commande « Déployer », la vérification écrit aussi `deploy` (`online`, `offline` ou `missing`) dans `status.json` ;
  absent, l'état est inconnu.
- La préparation de la mise en ligne (`prepare_deploy` de `scripts/dev-server.sh`) lit `commands.deployCheck` et le
  réglage facultatif `deployServer` du projet : `address` (`compte@serveur` ou `compte@serveur:port`), `repository`
  et `versionFile` (chemins complets sur le serveur de production ; sans eux, rien n'y est ajouté), `prepare`
  (lancée une fois par adresse et par commande) et `oldKeys` (chemins dans le dossier du compte du code). Tout est écrit
  par le compte de mise en ligne lui-même, dans son dossier `.ssh` (`factory-github`, `factory-production`,
  `factory-config`). `prepare` et l'essai tournent sur la branche principale du projet, avec le numéro de sa dernière
  version (`0.0.0` avant la première), sans rien de l'environnement du propriétaire. Code de sortie 3 : runners
  installés, mise en ligne pas encore prête. Sur le serveur de production, le compte garde
  `~/.factory/garde-fou` et sa liste `garde-fou.liste` (« numéro du projet, dépôt, fichier de version ») ; la ligne de la
  clé est `restrict,command="~/.factory/garde-fou <numéro>" …`, et les copies s'appellent `<fichier>.avant-<date>-<heure>`.
  `PRODUCTION_SCRIPT` de `scripts/factory.sh` les pose.
- Un projet qui a des runners du code mais aucun runner des clés porte `toSecure: true` dans `status.json` : c'est
  ce qui fait afficher l'avertissement « À sécuriser » dans le panneau.
- La règle (une tâche à clés ne tourne jamais sur un runner du code, une tâche du code ne porte jamais de clé) est
  dans « Pièges connus » de `CLAUDE.md`, et tenue par le test `test/job-families.test.mjs`.
- La place libre : le serveur écrit la variable Actions `FACTORY_DEV_DISK` de la factory (`phoibe/factory`),
  `{"free":12,"at":1796846400,"where":"disk"}` (`free` = 100 − le `Use%` de `df -P` du disque des runners, ou de
  `/tmp` quand il est sur un autre point de montage et plus plein, `where` vaut alors `"tmp"` ; `at` = `date +%s`), avec
  la connexion `gh` du compte qui a lancé la commande. Le script `disk-report.sh` et son réglage `disk-report.conf`
  sont dans `/usr/local/lib/factory-dev-server` (propriété de root, réécrits à chaque relance) ; le service
  `factory-dev-disk.service` (oneshot, `TimeoutStartSec=2min`) est lancé toutes les 5 minutes par
  `factory-dev-disk.timer`, et une première fois par la commande elle-même. Le script n'envoie que ces nombres et
  le mot `where`, et n'efface rien. Le chemin de `/tmp` est sa ligne `TMP=` (issue #931).
- Lancement du contrôle (issue #1003) : après l'envoi, `disk-report.sh` lance `runners.yml` (`POST
  …/actions/workflows/runners.yml/dispatches`, `ref=main`, même connexion `gh`) selon son état, une ligne
  « dernier essai (epoch s), place au dernier lancement réussi ou `-`, presque plein `0|1`, `ok|failed` » dans
  `/run/factory-dev-disk/launch` (ligne `STATE=` du réglage ; dossier créé par `RuntimeDirectory=` et gardé par
  `RuntimeDirectoryPreserve=yes`, en mémoire : écrit même sur un disque plein, perdu au redémarrage, ce qui coûte un
  lancement). L'essai est noté avant l'appel : 900 s au moins entre deux, réussis ou non. Un échec ne touche jamais
  l'envoi. La commande d'installation efface l'état, sauf un lancement réussi de moins de 15 minutes : elle vérifie
  ainsi le droit de lancer.
- Ménage automatique (issue #749) : le programme `server-cleanup.mjs` (dans `/usr/local/lib/factory-dev-server`,
  propriété de root, son empreinte sha256 épinglée dans `dev-server.sh` par `CLEANUP_SHA256`) est lancé toutes les
  15 minutes par `factory-dev-cleanup-code.timer` et `factory-dev-cleanup-keys.timer`, sous le compte du code et
  sous celui des clés (jamais root ni le propriétaire, `NoNewPrivileges=yes`, `Nice=19`, `IOSchedulingClass=idle`,
  écriture limitée par `ReadWritePaths`). À chaque tour, il décide seul : un passage par nuit entre 2 h et 6 h
  (une nuit manquée attend la suivante), un passage dès que la place libre passe sous 15 % (un seul par baisse). Les réglages de chaque compte sont
  `cleanup-code.json` et `cleanup-keys.json` (root, `640`), l'accord du propriétaire `cleanup-approved` (root, `644`,
  le numéro de version de la liste acceptée ; `0` ou absent : rien n'est enlevé). Le dernier usage d'un outil, d'un
  navigateur ou d'une base est la date de dernière lecture de ses fichiers : sur un disque monté `noatime`, ces lieux
  sont sautés.
- `/tmp` (issue #931, liste version 2) : le chemin est `tmpDir` des réglages de chaque compte. Seules les entrées du
  haut de `/tmp` qui appartiennent au compte, sur le même disque que `/tmp`, jamais un lien, et dont le nom commence
  par `playwright_`, `playwright-artifacts-`, `pip-` ou `tmp`, plus les `pytest-<n>` d'un `pytest-of-*` du compte.
  Une entrée part quand rien n'y a changé depuis 24 h (date de modification), même si un runner travaille, mais
  jamais si un programme du compte y a un fichier ouvert (`/proc/<pid>/fd`), son programme ou son dossier de
  travail. Le service n'a plus `PrivateTmp=yes` (il cacherait le vrai `/tmp`) et reçoit `ReadWritePaths=-/tmp`. La
  place libre qui décide d'un passage sous 15 % est la plus basse du disque et de `/tmp` quand ils sont distincts.
- Dossier temporaire de chaque passage (issue #931) : sur un runner du serveur, `machine-turn.mjs reserve` crée
  `$RUNNER_TEMP/pass-XXXXXX` (`700`) et pose `TMPDIR` et `FACTORY_PASS_TMP` pour les étapes suivantes (un projet qui
  ne réserve pas la machine passe par `machine-turn.mjs tmp`, qui ne fait que cela) ;
  `machine-turn.mjs release` l'efface (seulement un vrai dossier juste sous `RUNNER_TEMP`, jamais un lien), et le
  runner vide de toute façon `RUNNER_TEMP` à la fin de chaque tâche.
- La trace du ménage est dans `/var/lib/factory-dev-cleanup/code/` et `/var/lib/factory-dev-cleanup/keys/` :
  `trace.jsonl` (une ligne par passage, à blanc compris, avec chaque dossier enlevé, sa taille, les erreurs et ce qui
  a été sauté ; lisible par son seul compte : `sudo cat /var/lib/factory-dev-cleanup/code/trace.jsonl`),
  `last.json` (`{"at":…,"freed":…}`, le dernier vrai passage) et `state.json`. Le relevé de la place ajoute à
  `FACTORY_DEV_DISK` `"cleanup":{"at":…,"freed":…}` : `at` est le dernier passage des deux comptes, `freed` la somme
  de ceux de l'heure qui le précède ; des nombres seulement, jamais un chemin ni un nom de projet. Le chemin de la
  trace est passé au relevé par la ligne `TRACE=` de `disk-report.conf`.
- `--sans-menage` remet l'accord à `0` (fichier `cleanup-approved` et réglages), arrête les deux timers et un
  passage en cours (`systemctl stop factory-dev-cleanup-<code|keys>.service`).
- La vérification du quart d'heure en tire `disk` dans `status.json` (`{ free, at, low, full }`, `free: null` si
  inconnue ; `at`, l'heure de la mesure en ms, seulement avec un chiffre connu). Un relevé illisible, de plus de 30 minutes ou daté du futur compte comme inconnu : `low` et `full`
  gardent leur valeur précédente. Un projet privé qui devrait être sur le serveur passe sur GitHub avec
  `reason: "full"` tant que `full` est vrai (`"offline"` l'emporte). Un seul serveur de dev : un second qui ferait
  le relevé écraserait la même variable.
- Une installation en cours pose dans le dossier des runners un repère `.installing-<dossier du runner>` qui
  contient le projet et le nom du runner, retiré à la fin. À la relance, un repère restant de ce projet désigne le
  runner à moitié installé que la commande retire (jamais un runner en ligne chez GitHub, occupé, installé à la main,
  hors de ce dossier ou d'un autre projet, même si son dossier porte le même nom) ; si le
  runner est en fait en ligne, seul le repère est retiré. Ce ménage, et celui des dossiers laissés par une version
  plus ancienne, passent avant la mesure de la place : la place qu'ils libèrent est comptée. Le relevé de la place
  est installé avant ce contrôle, même quand l'ajout est ensuite refusé (il n'écrit que de petits fichiers de
  l'administrateur, aucun runner). Le nombre de runners à ajouter que ce contrôle compte vient du plan même que
  la commande suit ensuite (`plan_runners` : runners hors ligne sans dossier retirés chez GitHub, numéros libres,
  runners en trop, runners des clés), si bien que le contrôle et l'installation ne peuvent pas compter autrement.
  La place mesurée est celle du disque du dossier des runners du code ; les runners des clés (dans le dossier du
  compte `factory-cles`) sont comptés sur ce même disque. Seuls les runners du code reçoivent un repère : un dossier
  de runner des clés laissé par une installation coupée est retiré par la commande avant de réinstaller ce runner,
  et le repère d'un dossier `…-cles` n'est jamais suivi.
- Presque plein (`full`), les tâches à clés passent aussi sur GitHub : `FACTORY_RUNS_ON_KEYS` est retirée sans
  rien annuler (les runners des clés finissent ce qu'ils tiennent), et `keysFull: true` dans `status.json` dit que
  ces runners sont en ligne mais tenus à l'écart ; s'ils s'éteignent ensuite, ce qui les attendait est annulé puis
  relancé sur GitHub.
- Réservation de la machine (issue #740, ADR 0075, 0049 et 0050) : `agent/scripts/machine-turn.mjs`, livré à chaque projet
  sous `.factory/scripts/machine-turn.mjs`. La machine est tenue par un `flock` sur `/run/lock/factory-machine.lock`
  (le fichier de la factory, distinct de la réservation propre qu'un projet peut avoir) ; l'état est dans le dossier
  `/run/lock/factory-machine.lock.d` : `queue/` (un ticket par passage qui attend) et `holder/` (qui tient la
  machine). Chaque fichier est tenu par son propriétaire vivant : un fichier libre est mort et ignoré. Tout est vidé
  au redémarrage du serveur.
- Voir qui tient la machine et qui attend, sur le serveur : `node .factory/scripts/machine-turn.mjs status` (depuis
  un projet ; dans la factory, `node agent/scripts/machine-turn.mjs status`). Réponse en JSON :
  `{ "holder": { "id", "kind", "label", "since", "pid" } | null, "queue": [ … ] }`, la file dans l'ordre où elle sera servie.
- Ordre choisi par le propriétaire (issue #834, « Pile des contrôles » du panneau) : le panneau écrit
  `turn-order.json` sur la branche `factory-runners` de la factory, `{ "order": [ … ], "at": … }`, la liste des
  passages qui attendent dans l'ordre voulu. Un passage y est nommé par une clé hachée, jamais par un nom : les
  24 premiers caractères du sha256 de `<dépôt en minuscules>|<id du lancement>|<tentative>`. Chaque ticket porte sa
  clé (`pass`). Un passage qui attend lit ce fichier sur l'API de GitHub au plus toutes les 30 s s'il a un jeton
  (suites de branche), toutes les 2 min sinon (contrôles des PR : leur étape ne reçoit aucun jeton), et le garde
  dans le dossier d'état (`order-<uid>.json`, un par compte) pour les autres. Les passages de la liste passent
  d'abord, dans son ordre ; les autres suivent dans l'ordre d'arrivée, donc un nouveau passage se range à la fin.
  L'ordre ne décide que du prochain passage à prendre la machine : celui qui la tient n'est jamais interrompu. Un
  fichier absent ou illisible, ou GitHub en panne : le dernier ordre lu, ou l'ordre d'arrivée.
- Dans `relay.yml`, la tâche des contrôles commence par l'étape `Machine turn (PR #<n>)`
  (`machine-turn.mjs reserve --kind pr`) et finit par `Give the machine back` (`machine-turn.mjs release`, toujours
  jouée). La réservation est confiée à un petit processus détaché qui vit jusqu'à la fin de la tâche (ou au plus la
  durée maximale des contrôles) : le noyau libère la machine quand il s'arrête. Elle pose `FACTORY_MACHINE_RESERVED=1`
  pour toutes les étapes suivantes et les scripts du projet : un script qui voit cette variable ne doit pas prendre
  la machine lui-même. Le panneau lit l'étape `Machine turn` des tâches en cours pour afficher l'attente.
- Sans `flock`, ou sans droit d'écrire dans `/run/lock`, les contrôles tournent sans réservation, avec un
  avertissement. Sur les machines GitHub (`RUNNER_ENVIRONMENT` différent de `self-hosted`) ou case décochée
  (`"reserveMachine": false` dans `factory.config.json`), rien n'est réservé. L'attente n'a pas de limite (issue
  #792) : seul le garde-fou de la tâche (`MACHINE_LINE_MINUTES`, 24 h) l'arrête ; une étape arrêtée pendant l'attente
  rapporte `transient=machine` et le relais relance les contrôles 2 minutes plus tard, sans rouge ni compteur.
- Suite de branche d'un projet (issue #783, ADR 0061) : sur `main`, `preprod`, la branche par défaut ou à heure fixe,
  la tâche qui teste sur le serveur prend son tour avec deux étapes, à recopier telles quelles :

```yaml
jobs:
  tests:
    runs-on: self-hosted
    timeout-minutes: 2880 # l'attente du tour n'a pas de limite ; chaque étape de test garde la sienne
    permissions:
      contents: read
      actions: write # pour annuler ce lancement si un plus récent de la même suite attend
    steps:
      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4
        with:
          persist-credentials: false # le code testé ne trouve aucun jeton dans .git/config
      - name: Machine turn
        id: turn
        env:
          GITHUB_TOKEN: ${{ github.token }}
        # Suite avant mise en ligne (les tests qu'une mise en ligne attend) : --kind deploy au lieu de --kind branch.
        run: node .factory/scripts/machine-turn.mjs reserve --kind branch --label "suite de $GITHUB_REF_NAME"
      - name: Tests
        timeout-minutes: 60
        run: npm test
      - name: Give the machine back
        if: always()
        run: node .factory/scripts/machine-turn.mjs release
```

  - Rangs : tout passe dans l'ordre d'arrivée, quel que soit le genre (`pr`, `branch`, `deploy`) et l'heure (issue
    #792). Aucun n'a de limite d'attente.
  - Lancement remplacé : de deux lancements qui attendent de la même suite (dépôt, fichier du workflow, tâche,
    branche), le plus récent reprend la place de l'ancien, et l'ancien vérifie auprès de GitHub, avec le jeton de sa
    tâche, que le plus récent existe bien dans ce dépôt, puis s'annule lui-même
    (`POST …/actions/runs/$GITHUB_RUN_ID/cancel`) et écrit `superseded=true` ; à lire par la sortie de l'étape
    (`steps.turn.outputs.superseded`), jamais dans le fichier brut, où GitHub garde la dernière valeur. Annulation
    refusée (pas de `actions: write`) ou jamais faite : il reprend sa place et teste plus tard, jamais rouge ni vert
    sans test. Une suite commencée n'est jamais arrêtée : annuler arrête toutes les tâches du lancement, donc un
    lancement dont une tâche a déjà pris son tour (elle teste ou a testé, marque dans `started/` du dossier d'état)
    ne s'annule jamais ; ses tâches qui attendent gardent leur place et testent avant le plus récent. Deux tâches du
    même lancement (une matrice) ne se demandent rien l'une sur l'autre. Pendant qu'une tâche annule son lancement
    (marque dans `cancelling/`, tenue tant qu'elle vit), aucune autre tâche de ce lancement ne prend la machine :
    chacune écrit sa marque puis regarde celle de l'autre, et celle qui voit l'autre recule.
  - Réglages lus dans la tâche : `"reserveMachine": false` dans `factory.config.json` (option `--config`) ou un
    projet public (`repository.private` de `$GITHUB_EVENT_PATH`) : l'étape passe aussitôt sans rien réserver ; sur
    les machines GitHub, rien n'est réservé.
  - Héritage : une fois la machine prise, `FACTORY_MACHINE_RESERVED=1` est posée pour les étapes suivantes. Un projet
    qui a sa propre réservation pour ses suites la garde comme garde-fou de mémoire mais n'y attend plus quand cette
    variable vaut 1.
  - Jeton : le jeton de la tâche (qui peut annuler des lancements) ne va qu'à l'étape `Machine turn`, jamais dans
    l'`env` de la tâche ni dans une étape de test ; le checkout garde `persist-credentials: false`, et le gardien de
    la machine, qui vit pendant les tests, ne reçoit aucune variable de jeton : le code testé n'en trouve aucun.
  - Ce qui ne teste rien : un workflow de mise en ligne, d'aperçu ou de remise à jour d'un environnement de dev reste
    tel quel : il n'attend pas.

## Copie des réglages et reconstruction

Chaque lundi, chaque projet range une copie de ses réglages (étiquettes, variables, noms des secrets, jamais leur
valeur) sur sa propre branche `factory-settings`, jamais fusionnée. Le 1er du mois, la factory vérifie avec cette clé
que chaque copie a moins de deux semaines et suffit pour tout reconstruire, et ouvre une carte qui vous mentionne
seulement s'il manque quelque chose (le détail est dans une carte du projet concerné). Si un réglage a disparu : onglet **Actions** de la factory, « Reconstruction des
réglages », **Run workflow**. Elle ne fait qu'ajouter ce qui manque et écrit dans une carte de chaque projet ce qui reste à refaire à
la main (les secrets, les règles de publication du tableau de bord). La clé ne voit que les projets que vous lui avez
donnés : un projet public qu'elle ne voit pas garde sa copie, mais n'est ni vérifié ni reconstruit par ce bouton.
Sur un projet public, sa branche de copie est publique comme le reste du projet : n'y mettez en variable que ce que
vous accepteriez de voir publié (ce qui est secret va dans un secret). Les règles de publication ne se recréent pas
seules : la clé ne peut pas créer un environnement, la carte dit lesquelles remettre.
