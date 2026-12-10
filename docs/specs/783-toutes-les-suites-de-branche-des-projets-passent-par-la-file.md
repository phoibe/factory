# 783 · Toutes les suites de branche des projets passent par la file de la machine (nuit 22 h - 7 h, PR d'abord le jour)

> Demande [#783](https://github.com/phoibe/factory/issues/783) · 2026-12-10

**En une phrase** : sur le serveur de dev, toutes les suites de tests que vos projets lancent eux-mêmes sur `main`, sur `preprod` ou à heure fixe attendent leur tour comme les PR (derrière les PR le jour, dans l'ordre d'arrivée la nuit), la factory signale dans « Paramètres » celles qui ne le font pas encore, et vos projets du serveur sont alignés d'eux-mêmes.

### Ce que j'ai décidé pour vous

- Une suite qui a commencé n'est jamais interrompue par une PR qui arrive.
- Une suite qui échoue, plante ou est annulée rend la machine aussitôt.
- Une suite qui attend toute la journée ne finit jamais en échec à cause de l'attente : elle passe dans la nuit qui suit, sans perdre son rang.
- Un projet dont la case « Réserver le serveur de dev pendant les contrôles » est décochée ne fait pas attendre ses suites non plus, et n'a pas d'avertissement.
- Un projet public, ou passé sur les machines GitHub, n'est pas concerné : ni attente, ni avertissement, ni demande.
- Un projet qui ne lance aucune suite sur le serveur ne reçoit pas de demande.
- Les heures de nuit restent celles de « Réglages généraux » (22 h → 7 h), et la ligne du tableau reste la même (« La suite de main attend la machine depuis 2 h 10 : les PR passent d'abord »).
- Ce qui ne teste rien (mise en ligne, aperçu, remise à jour de l'environnement de dev) est désigné une fois pour toutes dans chaque projet, par la demande d'alignement : la factory ne le fait jamais attendre et ne le signale jamais.
- Quand une suite en remplace une plus ancienne qui était devant elle dans la file, elle reprend sa place : envoyer une nouvelle version de `main` ne fait jamais reculer les tests de `main`.
- La suite remplacée par une plus récente apparaît chez GitHub comme **annulée** (grise) : jamais rouge, et jamais verte, pour qu'aucune mise en ligne ne parte sur la version qu'elle n'a pas testée.
- Le bouton « Demander la correction » ouvre exactement la même demande que celle que la factory ouvre à la livraison. Si une telle demande est déjà ouverte dans le projet, le bouton est remplacé par son lien (« Correction demandée : #… »), pour ne jamais en ouvrir deux.
- Ces demandes d'alignement démarrent seules même dans un projet où la « validation de chaque spec » est active : vous l'avez décidé ici une fois pour toutes.

### Le parcours

**1. Un projet lance une suite de tests sur le serveur de dev**

- Une suite de `main`, de `preprod` ou à heure fixe d'un projet branché sur la file prend son tour avant de tester quoi que ce soit.
- Le jour, elle ne prend la machine que si aucune PR ne l'attend. La nuit (22 h → 7 h, heure de Paris), elle passe dans l'ordre d'arrivée, PR et suites confondues.
- Pendant qu'elle attend, le tableau du projet affiche la ligne discrète habituelle au-dessus des colonnes : « La suite de main attend la machine depuis 2 h 10 : les PR passent d'abord ».
- Dès qu'elle a la machine, elle teste d'une traite. À la fin (réussie, en échec, plantée ou annulée), la machine est rendue aussitôt.
- Les mises en ligne, les aperçus et la remise à jour de l'environnement de dev des Pulsars ne font jamais la queue : ils partent aussitôt, comme aujourd'hui. Seule la suite de tests que demande cette remise à jour attend son tour.

**2. Une suite dont dépend une mise en ligne**

- Si un projet ne met son site en ligne qu'une fois sa suite de `main` (ou de `preprod`) au vert, cette suite-là est une « suite avant mise en ligne » : le jour, elle prend son tour au même rang qu'une PR, dans l'ordre d'arrivée avec les PR. Votre mise en ligne n'est donc pas repoussée à la nuit.
- La nuit, rien ne change : ordre d'arrivée.

**3. Deux suites de la même branche attendent**

- Quand deux lancements de la même suite d'un projet, sur la même branche, attendent la machine (comme les deux suites de `main` de Pulsar Wheel lancées à 13 h 35 et 13 h 40 le 10/12), seul le plus récent garde sa place : l'ancien s'arrête sans rien tester et apparaît comme annulé.
- Le plus récent garde le rang de l'ancien s'il était devant : remplacer une suite ne fait jamais reculer la branche dans la file.
- Une suite qui a déjà commencé n'est jamais arrêtée par une plus récente : la nouvelle attend derrière elle.

**4. Dans « Paramètres » d'un projet du serveur**

- Si une tâche du projet lancée par le projet lui-même (sur `main`, `preprod` ou à heure fixe) a pris le serveur de dev sans attendre son tour lors de ses derniers lancements, un avertissement orange apparaît dans la partie « Ce projet », une ligne par tâche, qui la nomme simplement : « Les tests « Tests » de main de ce projet prennent le serveur sans attendre leur tour ».
- Sous l'avertissement, un bouton « Demander la correction » ouvre dans ce projet la demande toute prête (la même que celle du point 5). Une fois ouverte, le bouton laisse la place au lien de la demande.
- L'avertissement ne bloque rien : les PR du projet continuent normalement.
- Il disparaît dès que la tâche, à son lancement suivant, a attendu son tour.
- Ce que le projet a désigné comme ne testant rien (mise en ligne, aperçu, environnement de dev) n'est jamais signalé.

**5. À la livraison de cette demande**

- Dès qu'un projet du serveur reçoit la nouvelle version de la factory, la factory regarde s'il a des suites qui prennent le serveur sans attendre leur tour. Si oui, elle ouvre une seule fois, dans ce projet, la demande toute prête ; sinon, rien.
- Sont concernés aujourd'hui : Pulsar Wheel, Pulsar Novae, Pulsar Magnetar, YoLiveSound et Yoldmewhen (chacun seulement s'il lance des suites sur le serveur).
- Chaque demande dit, en français simple, ce qu'elle change dans ce projet : brancher ses suites de tests sur la file ; désigner, s'il y en a une, la suite dont dépend une mise en ligne ; désigner ce qui ne teste rien ; faire qu'une suite qui attend ne soit jamais arrêtée par sa durée limite. Pour Pulsar Wheel et Pulsar Novae, elle ajoute : leur garde-fou mémoire reste, mais il reprend la réservation de la factory au lieu de faire une seconde file.
- Elle démarre seule : pas de questions, une spec courte publiée pour information, et la construction part sans attendre votre accord. Elle suit ensuite le parcours habituel (contrôles, mise en ligne selon le réglage du projet).
- Une demande ne nomme que son propre projet, jamais vos autres projets.

**6. La marche à suivre pour un nouveau projet**

- L'aide du serveur de dev explique en quelques lignes comment une tâche d'un projet prend son tour comme suite de branche (ou comme suite avant mise en ligne), et comment désigner ce qui ne teste rien. C'est exactement ce qu'applique la demande toute prête.

### Règles et cas limites

- **PR et suite arrivent en même temps, le jour** : la PR d'abord. **La nuit** : ordre d'arrivée.
- **Une suite qui échoue, plante ou est annulée** rend la machine aussitôt ; si sa tâche disparaît brutalement (machine redémarrée), la machine est rendue toute seule, comme pour les PR.
- **Une suite qui attend n'échoue jamais à cause de l'attente** et n'a pas de limite d'attente : si des PR se suivent toute la journée, elle passe dans la nuit qui suit, avec son rang d'arrivée. Une suite qui arrive pendant la nuit et n'est pas passée à 7 h attend de nouveau derrière les PR, puis passe la nuit suivante.
- **Une PR qui arrive pendant qu'une suite teste** attend la fin de la suite : rien n'est interrompu.
- **Suite remplacée** : seulement entre deux lancements de la même suite, du même projet, sur la même branche, qui attendent tous les deux. Une suite de `main` ne remplace jamais une suite de `preprod`, ni une autre suite de `main` qui teste autre chose. Un autre projet du serveur ne peut jamais arrêter vos suites.
- **Suite remplacée qui précédait une mise en ligne** : la mise en ligne de l'ancienne version ne part pas ; celle de la nouvelle part une fois sa suite au vert.
- **Suite avant mise en ligne** : même rang qu'une PR le jour, mais elle ne passe jamais devant une PR arrivée avant elle.
- **Case « Réserver le serveur de dev pendant les contrôles » décochée** : les suites du projet partent aussitôt, sans attendre, et aucun avertissement n'apparaît.
- **Projet public ou sur les machines GitHub**, ou suite qui tourne sur les machines GitHub parce que le serveur est éteint (secours GitHub) : rien n'est réservé, rien n'attend, rien n'est signalé.
- **Sur Pulsar Wheel et Pulsar Novae**, le garde-fou mémoire propre au projet reste en place, mais une suite qui a eu son tour ne refait pas la queue une seconde fois derrière lui.
- **La demande toute prête n'est ouverte qu'une fois par projet** à la livraison. Si GitHub ne répond pas à ce moment-là, la factory réessaie au passage suivant, sans jamais en ouvrir deux. Si vous la fermez, elle n'est pas rouverte ; l'avertissement de « Paramètres » reste, avec son bouton.
- **Seule une demande ouverte par vous, votre équipe ou la factory** compte comme « correction déjà demandée » : une issue ouverte par un inconnu ne fait pas disparaître le bouton.
- **Le nom d'un projet privé** n'apparaît jamais à un endroit visible de tous, ni dans la demande d'un autre projet.
- **Vérifications automatiques ajoutées** : une suite et une PR arrivent en même temps le jour → la PR d'abord ; la nuit → ordre d'arrivée ; une suite qui échoue rend la machine ; une suite avant mise en ligne passe au rang des PR le jour ; de deux lancements de la même suite qui attendent, seul le plus récent teste, et l'ancien n'est jamais vu comme réussi ; une attente de plus de 6 heures ne fait jamais échouer une suite ; un autre projet ne peut pas arrêter une suite.

### Hors périmètre

- Faire attendre les mises en ligne, les aperçus ou la remise à jour de l'environnement de dev.
- Bloquer les PR d'un projet dont les suites ne sont pas encore branchées : c'est un avertissement, jamais un blocage.
- Les tests qu'un projet lancerait lui-même sur ses PR, en dehors des contrôles de la factory.
- Interrompre une suite en cours pour laisser passer une PR.
- Deux passages en même temps sur le serveur, ou un serveur plus gros (écartés le 09/12).
- Changer les heures de nuit ou la ligne du tableau.

### Critères d'acceptation

La factory elle-même tourne sur les machines GitHub : les points 1 à 3 se vérifient sur l'aperçu du tableau et dans le résumé de la PR, les suivants une fois la nouvelle version en service.

1. Sur l'aperçu, dans « Paramètres » de Pulsar Wheel (dont la suite de `main` prend encore le serveur sans attendre), l'avertissement orange nomme la tâche et la branche, avec le bouton « Demander la correction ». Dans « Paramètres » de la factory, aucun avertissement.
2. Sur téléphone, de 320 à 390 px de large, l'avertissement et son bouton se lisent en entier, sans défilement de côté.
3. Le résumé de la PR montre au vert les vérifications automatiques de la liste ci-dessus.
4. Une fois la version en service, chacun de vos projets du serveur qui lance des suites a reçu une seule demande d'alignement, qui ne nomme que lui, et qui démarre seule sans questions ni attente de votre accord. Un projet sans suite sur le serveur n'en a reçu aucune.
5. Une fois Pulsar Wheel aligné : deux nouvelles versions de `main` à quelques minutes d'écart, en journée, pendant qu'une PR attend ses contrôles. La PR passe d'abord ; la plus ancienne des deux suites apparaît annulée (grise), la plus récente teste ensuite ; pendant l'attente, le tableau de Pulsar Wheel affiche « La suite de main attend la machine depuis … : les PR passent d'abord ».
6. Après ce lancement, l'avertissement de « Paramètres » de Pulsar Wheel a disparu.
7. La remise à jour de l'environnement de dev des Pulsars et les mises en ligne de vos projets partent toujours aussitôt, sans attendre la machine.
