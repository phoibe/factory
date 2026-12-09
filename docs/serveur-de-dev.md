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
sont de deux familles :

- celles qui font tourner le **code du projet** (ses contrôles, ses tests) ;
- celles qui utilisent **vos clés** (prendre en compte votre réponse, publier le rapport, mettre en ligne) et ne
  font jamais tourner le code du projet.

Les deux familles ne se mélangent jamais : chacune a ses runners, sous son propre compte du serveur. Le **compte du
code** fait tourner le code des projets ; le **compte des clés** fait les tâches qui utilisent vos clés, et le compte
du code ne peut pas entrer chez lui. Ainsi, un code de projet qui se comporterait mal ne peut jamais lire vos clés.

Chaque projet privé a donc **4 runners** sur le serveur : 2 pour le code et 2 pour les clés, pour qu'une tâche
n'attende pas la fin d'une autre.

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
2. Elle prépare les deux comptes du serveur : le compte du code et le compte des clés. Aucun des deux n'a accès à
   votre connexion GitHub.
3. Elle regarde les runners que le projet a déjà, et **ajoute seulement ce qui manque** pour arriver à 4 : 2 pour
   le code, sous le compte du code, et 2 pour les clés, sous le compte des clés.
4. Elle fait démarrer les runners tout seuls à chaque redémarrage du serveur.
5. Elle vérifie elle-même que le compte du code ne peut pas entrer chez le compte des clés, et l'écrit :
   « Séparation vérifiée ». Si ce n'est pas le cas, elle s'arrête et dit pourquoi.
6. Elle affiche « C'est prêt » avec le lien pour vérifier.

### Vérifier que ça marche

Ouvrez la page des runners du projet (remplacez `mon-appli`) :
`https://github.com/phoibe/mon-appli/settings/actions/runners`

Vous devez y voir 4 runners avec un point vert et le mot **« Idle »** : ils sont connectés et attendent du travail.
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
- Serveur allumé mais occupé : les tâches attendent leur tour sur le serveur.
- L'agent de secours (un projet réglé pour travailler dans GitHub) tourne toujours sur les machines GitHub, jamais
  sur votre serveur.
- Sans clé, clé expirée ou refusée : tout reste sur les machines GitHub, et le panneau affiche « clé d'accès
  manquante ». Une clé qui expire alors qu'un projet est sur le serveur ne peut plus le remettre sur GitHub : d'où
  l'alerte une semaine avant l'expiration.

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
seulement l'étiquette de la factory et le démarrage automatique, puis installe ce qui manque pour arriver à 4
(2 pour le code, 2 pour les clés).

**Le serveur avait déjà ses runners, sous un compte à part et protégés par un pare-feu (comme pour Pulsar Wheel).**
La commande les garde tels quels : leur démarrage automatique, écrit à la main, n'est pas réécrit. Elle leur ajoute
seulement l'étiquette de la factory, et installe sur le serveur ce que les contrôles de la factory demandent. Ce
compte protégé reste le compte du code : les runners du code qui manquent le rejoignent, derrière les mêmes
protections. Seul le compte des clés est ajouté, avec ses 2 runners. Un compte qui aurait accès à l'administrateur ou
à Docker n'est jamais repris, ni pour le code ni pour les clés : la commande s'arrête et le dit.

**Un runner qui n'est pas sur ce serveur (un ancien, ou sur une autre machine) ?** La commande le laisse tel quel chez
GitHub, mais ne le compte pas : elle installe 4 runners sur le serveur. Vous pouvez le supprimer depuis la page des runners.

**Les runners sont numérotés 2 et 3, ou un runner « hors ligne » de ce serveur traîne dans la liste ?** C'est la trace
d'une installation interrompue. Relancez la commande : elle retire chez GitHub le runner hors ligne qui n'a plus de
dossier sur le serveur, puis remet les runners sous leurs numéros 1 et 2 (le nouveau est ajouté avant que l'ancien parte).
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
  commande d'installation donne à chaque runner du code l'étiquette `factory-dev`.
- Les tâches du code lisent `FACTORY_RUNS_ON`. Les tâches à clés lisent `FACTORY_RUNS_ON_KEYS` (`["factory-cles"]`) :
  decide, relaunch-soon, release, report, preview-wait, preview, production-step, production (`relay.yml`) et sync
  (`sync.yml`). Sans cette variable, elles tournent sur les machines GitHub, jamais sur un runner du code.
- Les runners des clés tournent sous le compte `factory-cles` et sont enregistrés sans les étiquettes par défaut,
  avec la seule étiquette `factory-cles` : aucun travail qui demande `self-hosted` ou `factory-dev` ne peut y tomber,
  et la vérification du quart d'heure ne les compte jamais parmi les runners du code. Elle pose
  `FACTORY_RUNS_ON_KEYS` tant qu'un runner des clés est en ligne, et la retire sinon.
- Un projet qui a des runners du code mais aucun runner des clés porte `toSecure: true` dans `status.json` : c'est
  ce qui fait afficher l'avertissement « À sécuriser » dans le panneau.
- La règle (une tâche à clés ne tourne jamais sur un runner du code, une tâche du code ne porte jamais de clé) est
  dans « Pièges connus » de `CLAUDE.md`, et tenue par le test `test/job-families.test.mjs`.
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
