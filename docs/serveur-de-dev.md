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

Un « runner », c'est un petit programme qui attend sur votre serveur et exécute les tâches du projet. Chaque projet
privé en a **2** sur le serveur, pour qu'une tâche n'attende pas la fin d'une autre.

## 1. Créer la clé d'accès des runners (une seule fois)

1. Ouvrez <https://github.com/settings/personal-access-tokens/new>.
2. **Token name** : `factory runners`. **Expiration** : 1 an (la factory vous prévient une semaine avant la fin).
3. **Repository access** : « Only select repositories », puis cochez vos projets privés (pensez à ajouter les
   nouveaux plus tard ; un projet que la clé ne voit pas reste simplement sur les machines GitHub).
4. **Repository permissions** :
   - **Administration** : Read-only (voir si les runners du serveur sont connectés) ;
   - **Variables** : Read and write (noter dans chaque projet « serveur » ou « GitHub ») ;
   - **Actions** : Read and write (relancer sur GitHub les tâches coincées sur le serveur éteint) ;
   - **Contents** : Read-only (lire le réglage de chaque projet) ;
   - « Metadata » est cochée d'office.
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

Les outils Mac « Nouveau projet » et « Adopter un projet » vous donnent cette commande déjà remplie à la fin, pour
un projet privé : il suffit de la coller.

Si vous ne mettez pas de nom de projet, la commande vous montre la liste de vos projets privés de la factory et vous
choisissez par numéro.

### Ce que fait la commande

1. **La première fois seulement**, la commande vous demande de vous connecter à GitHub : elle affiche un code.
   Appuyez sur Entrée, ouvrez https://github.com/login/device sur votre Mac ou votre téléphone, tapez le code,
   validez. Ensuite elle installe les logiciels
   dont les tâches ont besoin, y compris ceux des contrôles qui ouvrent un navigateur. Cela prend quelques minutes.
2. Elle regarde les runners que le projet a déjà, et **ajoute seulement ce qui manque** pour arriver à 2.
3. Elle fait démarrer les runners tout seuls à chaque redémarrage du serveur. Les nouveaux runners tournent sous
   un compte à part du serveur, qui n'a pas accès à votre connexion GitHub.
4. Elle affiche « C'est prêt » avec le lien pour vérifier.

### Vérifier que ça marche

Ouvrez la page des runners du projet (remplacez `mon-appli`) :
`https://github.com/phoibe/mon-appli/settings/actions/runners`

Vous devez y voir 2 runners avec un point vert et le mot **« Idle »** : ils sont connectés et attendent du travail.
Quand une tâche tourne, ils affichent « Active ».

Au plus tard 15 minutes après, le panneau (onglet « Paramètres », section « Machine des tâches ») affiche
« Serveur de dev : en ligne » pour ce projet.

## Ce qui se passe ensuite

- Toutes les 15 minutes, la factory demande à GitHub si les runners de chaque projet privé sont connectés (votre
  serveur, derrière Tailscale, n'a rien à ouvrir).
- Serveur éteint ou déconnecté : le projet passe sur les machines GitHub, les tâches coincées sur le serveur sont
  annulées puis relancées sur GitHub, et vous recevez une notification. Il revient sur le serveur, avec une
  notification, dès qu'il est de nouveau connecté : rien ne reste bloqué.
- Serveur allumé mais occupé : les tâches attendent leur tour sur le serveur.
- Sans clé, clé expirée ou refusée : tout reste sur les machines GitHub, et le panneau affiche « clé d'accès
  manquante ». Une clé qui expire alors qu'un projet est sur le serveur ne peut plus le remettre sur GitHub : d'où
  l'alerte une semaine avant l'expiration.

## Un runner léger, quand les étapes attendent

Quand plusieurs demandes passent leurs contrôles en même temps, les deux runners sont pris par les suites de tests
(20 minutes et plus chacune). Les petites étapes de la factory (prendre en compte votre réponse, publier le rapport,
mettre en ligne) ne durent que quelques secondes, mais attendent derrière. Deux runners légers s'en chargent :

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/phoibe/factory/stable/scripts/dev-server.sh) mon-appli --leger
```

Ils ne prennent jamais de suite de tests et ne consomment presque rien. Deux, pour qu'une petite étape qui attend
(un aperçu, son tour) ne bloque jamais les autres. Relancer la commande ajoute ce qui manque. La factory y envoie
les petites étapes dans le quart d'heure qui suit, et les renvoie vers les runners de tests s'ils s'arrêtent.

## Un passage de contrôles à la fois

Les suites de tests de deux projets qui tournent ensemble sur le serveur se ralentissent et peuvent échouer sans
raison. La factory réserve donc la machine : le passage de contrôles d'une modification (de la première étape
jusqu'à la relance des rouges comprise) garde le serveur pour lui seul du début à la fin, et un seul passage la
tient à la fois, tous projets confondus. Les autres attendent leur tour, dans l'ordre d'arrivée.

- **Ce que montre la carte.** Tant que son passage attend, la carte d'une modification affiche « En attente de la
  machine », avec, quand le panneau le sait, qui la tient (« En attente de la machine, tenue par la PR #629 de Pulsar
  Wheel »). Au-delà d'une heure, elle le dit : « Attend la machine depuis 1 h 10, tenue par la PR #629 de Pulsar
  Wheel ». Dès que le passage commence, elle affiche « Contrôles automatiques en cours », et son temps repart de zéro.
- **Attendre n'est jamais un échec.** Une modification qui attend la machine n'a pas de contrôle rouge, ne part pas
  en correction, et ce temps ne compte pas dans la « Durée maximale des contrôles ». Si l'attente dépasse 6 heures,
  le passage est arrêté puis relancé tout seul quelques minutes plus tard, sans rien vous demander.
- **Les suites de branche.** Les tests qu'un projet lance lui-même sur `main` ou `preprod` passent, le jour, après les
  modifications qui attendent. Une ligne discrète au-dessus des colonnes le dit : « La suite de main attend la machine
  depuis 2 h 10 : les PR passent d'abord ».
- **La nuit.** De 22 h à 7 h (heure de Paris), une suite de branche prend la machine à son tour, dans l'ordre
  d'arrivée, sans laisser passer les modifications. La plage se règle dans « Réglages généraux », section « Nuit des
  suites de branche », la même pour tous les projets.
- **La case à décocher.** Dans « Paramètres », section « Contrôles automatiques », la case « Réserver le serveur de
  dev pendant les contrôles » est cochée par défaut. Décochée, ce projet ne réserve plus rien et n'attend plus
  personne : ses contrôles partent aussitôt, quitte à tourner en même temps que d'autres.
- Sur les machines GitHub, rien n'est réservé : chaque tâche y a sa propre machine.

## Questions fréquentes

**Le projet avait déjà un runner sur le serveur.** Il est gardé tel quel et réutilisé. La commande lui ajoute
seulement l'étiquette de la factory et le démarrage automatique, puis installe ce qui manque pour arriver à 2
(un seul runner de plus s'il y en avait un).

**Le serveur avait déjà ses runners, sous un compte à part et protégés par un pare-feu (comme pour Pulsar Wheel).**
La commande les garde tels quels : leur démarrage automatique, écrit à la main, n'est pas réécrit. Elle leur ajoute
seulement l'étiquette de la factory, et installe sur le serveur ce que les contrôles de la factory demandent. Les
nouveaux runners rejoignent ce même compte à part, pour rester derrière les mêmes protections, au lieu d'en créer un
second. Un compte qui aurait accès à l'administrateur ou à Docker n'est jamais repris.

**Un runner qui n'est pas sur ce serveur (un ancien, ou sur une autre machine) ?** La commande le laisse tel quel chez
GitHub, mais ne le compte pas : elle installe 2 runners sur le serveur. Vous pouvez le supprimer depuis la page des runners.

**Les runners sont numérotés 2 et 3, ou un runner « hors ligne » de ce serveur traîne dans la liste ?** C'est la trace
d'une installation interrompue. Relancez la commande : elle retire chez GitHub le runner hors ligne qui n'a plus de
dossier sur le serveur, puis remet les runners sous les numéros 1 et 2 (le nouveau est ajouté avant que l'ancien parte).
Un runner occupé par une tâche n'est pas touché : relancez simplement la commande un peu plus tard.

**Je ne sais plus si je l'ai déjà lancée.** Relancez-la sans crainte : elle ne change rien si tout est déjà en place,
et le dit (« Rien à ajouter »).

**Un projet public ?** La commande refuse : un projet public n'a jamais de runner sur le serveur. Ses tâches
tournent sur les machines GitHub, gratuites pour lui, et votre serveur n'exécute ainsi jamais le travail proposé par
un inconnu.

**Tailscale est coupé ?** Les runners continuent de travailler tant que le serveur a accès à Internet.

**Un message d'erreur en rouge ?** Il dit en français ce qui manque. Corrigez ce qu'il demande, puis relancez la
même commande.

## Pour la technique

- Le choix est la variable `FACTORY_RUNS_ON` de chaque projet (les étiquettes des runners, en JSON, par défaut
  `["self-hosted"]`), lue par chaque `runs-on` des workflows de la factory. Sans variable : machines GitHub.
- Le réglage général et l'état du dernier contrôle sont sur la branche `factory-runners` de la factory
  (`settings.json`, `status.json`). Les projets y sont désignés par une empreinte, jamais par leur nom.
- Les étiquettes demandées aux runners se changent dans `settings.json` (`"labels": ["self-hosted", "…"]`). La
  commande d'installation donne à chaque runner l'étiquette `factory-dev`.
- Les runners légers (`--leger`, deux) sont enregistrés sans les étiquettes par défaut, avec la seule étiquette
  `factory-leger` : aucun travail qui demande `self-hosted` ne peut y tomber. Tant qu'un est en ligne, la
  vérification du quart d'heure pose la variable `FACTORY_RUNS_ON_LIGHT` (`["factory-leger"]`), lue d'abord par les
  tâches courtes de `relay.yml` (decide, relaunch-soon, release, report, preview-wait, preview, production-step, production). Hors
  ligne, la variable est retirée et ses tâches en attente sont annulées puis relancées ailleurs.
- Réservation de la machine (issue #740, ADR 0048 à 0050) : `agent/scripts/machine-turn.mjs`, livré à chaque projet
  sous `.factory/scripts/machine-turn.mjs`. La machine est tenue par un `flock` sur `/run/lock/factory-machine.lock`
  (le fichier de la factory, distinct de `/run/lock/pulsar-suites.lock` des Pulsars) ; l'état est dans le dossier
  `/run/lock/factory-machine.lock.d` : `queue/` (un ticket par passage qui attend) et `holder/` (qui tient la
  machine). Chaque fichier est tenu par son propriétaire vivant : un fichier libre est mort et ignoré. Tout est vidé
  au redémarrage du serveur.
- Voir qui tient la machine et qui attend, sur le serveur : `node .factory/scripts/machine-turn.mjs status` (depuis
  un projet ; dans la factory, `node agent/scripts/machine-turn.mjs status`). Réponse en JSON :
  `{ "holder": { "id", "kind", "label", "since", "pid" } | null, "queue": [ … ] }`, la file dans l'ordre d'arrivée.
- Dans `relay.yml`, la tâche des contrôles commence par l'étape `Machine turn (PR #<n>)`
  (`machine-turn.mjs reserve --kind pr`) et finit par `Give the machine back` (`machine-turn.mjs release`, toujours
  jouée). La réservation est confiée à un petit processus détaché qui vit jusqu'à la fin de la tâche (ou au plus la
  durée maximale des contrôles) : le noyau libère la machine quand il s'arrête. Elle pose `FACTORY_MACHINE_RESERVED=1`
  pour toutes les étapes suivantes et les scripts du projet : un script qui voit cette variable ne doit pas prendre
  la machine lui-même. Le panneau lit l'étape `Machine turn` des tâches en cours pour afficher l'attente.
- Sans `flock`, ou sans droit d'écrire dans `/run/lock`, les contrôles tournent sans réservation, avec un
  avertissement. Sur les machines GitHub (`RUNNER_ENVIRONMENT` différent de `self-hosted`) ou case décochée
  (`"reserveMachine": false` dans `factory.config.json`), rien n'est réservé. Après 6 h d'attente, l'étape échoue
  avec `gaveup=true` ; la tâche rapporte `transient=machine` et le relais relance les contrôles 2 minutes plus tard,
  sans rouge ni compteur.
- La nuit est le champ `night` de `settings.json` (`{ "from": 22, "to": 7 }`, heures de Paris) ;
  `FACTORY_MACHINE_NIGHT` (par exemple `22-7`) le remplace pour un essai.
- Suite de branche d'un projet (`main`, `preprod`) : pour prendre son tour, sa tâche ajoute deux étapes. En premier,
  une étape nommée exactement `Machine turn` qui lance
  `node .factory/scripts/machine-turn.mjs reserve --kind branch --label "suite de <branche> de <projet>"` ; en
  dernier, une étape toujours jouée (`if: always()`) qui lance `node .factory/scripts/machine-turn.mjs release`. Le
  jour, elle passe après les modifications qui attendent ; la nuit, à son tour. Tant que Pulsar Wheel et Pulsar Novae
  n'ont pas fait ce branchement (et ne sautent pas leur propre réservation quand `FACTORY_MACHINE_RESERVED=1`), leur
  suite de `main` peut encore se glisser entre deux étapes d'un passage, comme avant.
