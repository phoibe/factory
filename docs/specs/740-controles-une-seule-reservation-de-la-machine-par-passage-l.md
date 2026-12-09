# 740 · Contrôles : une seule réservation de la machine par passage, l'attente n'est jamais un échec

> Demande [#740](https://github.com/phoibe/factory/issues/740) · 2026-12-09

**En une phrase** : sur le serveur de dev, les contrôles d'une PR réservent la machine une seule fois et vont au bout d'une traite, un seul passage à la fois pour tous vos projets, et attendre son tour n'est plus jamais un échec.

### Ce que j'ai décidé pour vous

- Rien à régler pour en profiter : dès qu'un projet tourne sur le serveur de dev, ses contrôles réservent la machine.
- Dans Paramètres › Contrôles automatiques, une case « Réserver le serveur de dev pendant les contrôles », cochée d'office, permet de l'enlever pour un projet. Elle n'apparaît pas pour un projet qui tourne sur les machines GitHub.
- Les heures de nuit se règlent dans les Réglages généraux (« Nuit des suites de branche : de 22 h à 7 h », heure de Paris), les mêmes pour tous les projets.
- Entre PR qui attendent, tous projets confondus, la première arrivée passe. Aucun projet n'est prioritaire.
- Seuls les contrôles réservent la machine. Les petites tâches (prise en compte de vos réponses, rapports, vérification des aperçus et de la mise en ligne) ne réservent rien et n'attendent pas.
- La carte qui attend reste à sa place et affiche « En attente de la machine », avec qui la tient quand on le sait (« PR #629 de Pulsar Wheel », « suite de main de Pulsar Novae »). Quand les contrôles démarrent, elle affiche « Contrôles automatiques en cours » et son temps repart de zéro.
- Une suite de branche qui attend se voit sur le tableau du projet concerné : une ligne discrète au-dessus des colonnes (« La suite de main attend la machine depuis 2 h 10 : les PR passent d'abord »).
- Le nom d'un projet privé qui tient la machine n'est jamais écrit à un endroit visible de tous : seul votre tableau le montre.
- Si un passage s'arrête brutalement (machine redémarrée, tâche annulée), la machine est rendue toute seule : personne ne reste bloqué derrière un passage mort.

### Le parcours

**1. Une PR lance ses contrôles sur le serveur de dev**

- Si la machine est libre, le passage la réserve avant sa première étape, puis enchaîne toutes ses étapes (Types, Tests, Accessibilité…) sans la rendre entre deux. Si un contrôle est rouge, sa relance se fait dans la foulée, machine toujours réservée. La machine est rendue à la fin du passage.
- Si la machine est prise, la carte affiche « En attente de la machine », avec qui la tient. Aucun contrôle n'est rouge, aucun agent n'est lancé. Dès que la machine se libère et que c'est son tour, les contrôles démarrent.
- Les projets qui réservaient eux-mêmes la machine à chaque étape (Pulsar Wheel, Pulsar Novae) reçoivent la réservation de la factory et ne la reprennent plus.

**2. Une attente qui dure**

- Au-delà d'une heure, la carte le dit clairement : « Attend la machine depuis 1 h 10, tenue par la PR #629 de Pulsar Wheel ». Elle continue d'attendre.
- Au bout de 6 heures, la factory arrête ce passage et le relance plus tard d'elle-même, comme pour une panne passagère : aucun contrôle rouge, aucune tentative comptée, aucun agent lancé pour « corriger ».

**3. Une suite de branche (`main`, `preprod`) lancée par un projet**

- La factory fournit aux projets du serveur une commande « attendre son tour ». Le jour, une suite de branche qui l'appelle ne prend la machine que si aucune PR ne l'attend. La nuit (22 h à 7 h, heure de Paris), elle prend simplement son tour dans l'ordre d'arrivée.
- Un jour chargé, elle peut donc attendre jusqu'à 22 h. Le tableau du projet le montre.

**4. Les réglages**

- Paramètres › Contrôles automatiques du projet : la case « Réserver le serveur de dev pendant les contrôles ».
- Réglages généraux : les heures de nuit.

### Règles et cas limites

- **Un seul passage à la fois sur tout le serveur.** Une PR de YoLiveSound attend donc derrière une PR de Wheel, même si ses propres contrôles sont courts. Si cela vous gêne à l'usage, on pourra passer à deux.
- **L'attente ne compte nulle part** : ni dans la « Durée maximale des contrôles », ni dans le temps affiché sur la carte une fois les contrôles démarrés, ni comme une tentative de correction.
- **La durée maximale** reste comptée comme aujourd'hui, séparément pour le premier passage et pour la relance des rouges. La machine reste réservée entre les deux.
- **Sur les machines GitHub, rien n'est réservé** : projet public (la factory, factory-template), projet réglé sur « machines GitHub », ou serveur éteint avec GitHub en secours. Chaque passage y a sa propre machine.
- **Le serveur s'éteint pendant qu'une PR attend** : elle repart sur les machines GitHub, comme aujourd'hui.
- **Vous envoyez une nouvelle version d'une PR pendant ses contrôles** : le passage en cours s'arrête, rend la machine, et le nouveau reprend son tour au bout de la file.
- **Case décochée pour un projet** : ses contrôles tournent comme aujourd'hui, sans réserver ni attendre.
- **Tant qu'un projet n'a pas branché ses suites de branche sur la commande « attendre son tour »**, sa suite de `main` peut encore prendre la machine avant une PR qui attend, mais plus jamais au milieu d'un passage.
- **Vérifications automatiques ajoutées** : un passage à plusieurs étapes ne réserve la machine qu'une fois ; une attente longue ne rend jamais un contrôle rouge ; un projet sur les machines GitHub ne réserve rien.

### Hors périmètre

- Passer les Pulsars sur les machines GitHub ou agrandir le serveur (écartés le 09/12).
- Deux passages en même temps sur le serveur.
- Donner la machine d'office à une suite de branche après un certain temps d'attente.
- Le branchement lui-même dans vos autres projets : cela se change chez eux. À la fin de la construction, je vous donne le texte prêt à l'emploi d'une petite demande par projet concerné (Pulsar Wheel et Pulsar Novae à coup sûr ; Magnetar, YoLiveSound et Yoldmewhen seulement si j'y trouve la même chose).

### Critères d'acceptation

La factory elle-même tourne sur les machines GitHub : ces points se vérifient sur l'aperçu du tableau, puis sur un projet du serveur une fois la nouvelle version de la factory en service.

1. Sur l'aperçu, dans les Paramètres d'un projet privé qui tourne sur le serveur (Pulsar Wheel), la case « Réserver le serveur de dev pendant les contrôles » apparaît, cochée. Dans les Paramètres de la factory, elle n'apparaît pas.
2. Sur l'aperçu, les Réglages généraux affichent les heures de nuit, 22 h à 7 h, modifiables et enregistrées.
3. Le résumé de la PR montre les trois vérifications automatiques au vert (une seule réservation par passage ; une attente longue ne donne jamais de rouge ; rien de réservé sur les machines GitHub).
4. Une fois la version en service : deux PR lancées presque en même temps sur deux projets du serveur. La seconde affiche « En attente de la machine » avec le nom de la première, puis « Contrôles automatiques en cours » avec un temps qui repart de zéro. Aucun contrôle rouge, aucun agent lancé pendant l'attente.
5. Sur Pulsar Wheel, plus aucune étape rouge sur « attente dépassée », et aucune autre suite ne se glisse entre deux étapes d'une PR.
6. Le message de fin de construction contient le texte des petites demandes à ouvrir dans Pulsar Wheel et Pulsar Novae.
