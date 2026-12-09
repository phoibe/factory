# 722 · Carte : montrer l'attente d'une autre demande et ne compter que le vrai temps de construction

> Demande [#722](https://github.com/phoibe/factory/issues/722) · 2026-12-09

**En une phrase** : sur le tableau, une carte qui attend une autre demande le dit clairement (« En attente de la n° 622 », avec le lien), et le « depuis … » de toutes les cartes compte depuis que la carte est dans sa situation actuelle, sans jamais mélanger attente et travail.

### Ce que j'ai décidé pour vous

- Pendant l'attente, la carte affiche « En attente de la n° 622 · titre de la demande », avec le numéro cliquable vers cette demande.
- S'il y en a plusieurs : « En attente des n° 622 et 630 » (« n° 622, 630 et 641 » à partir de trois), chaque numéro cliquable, sans les titres.
- La carte reste dans « En file d'attente », avec « Construction à venir » et « Repart seule dès sa fusion », comme aujourd'hui.
- Le temps des contrôles automatiques reste compté comme du travail : ce sont des machines qui tournent, pas une attente.
- La ligne d'estimation en bas de la carte ne change pas : elle ne comptait déjà que le travail de l'agent.

### Ce qui change sur le tableau

**1. Une carte qui attend une autre demande**

- Elle est dans « En file d'attente », comme aujourd'hui.
- Sa ligne d'état dit « En attente de la n° 622 · titre de la demande » au lieu de « Attend #622 · titre de la demande ». Un clic sur le numéro ouvre la demande attendue dans un nouvel onglet.
- En haut de la carte, « depuis … » dit depuis combien de temps elle attend (par exemple « depuis 2 h 18 »).
- Dessous, « Étape 3/6 · Construction à venir », puis « Repart seule dès sa fusion » (« dès leur fusion » s'il y en a plusieurs).
- Quand une des demandes attendues est fusionnée, elle disparaît de la ligne. Quand toutes le sont, la carte affiche « Reprise imminente » jusqu'à ce que l'agent reparte, comme aujourd'hui.

**2. Une carte où un agent travaille**

- « depuis … » compte à partir du moment où l'agent a repris le travail, et non plus depuis l'entrée dans l'étape.
- Exemple de la n° 623 : attente de 11 h 14 à 13 h 32, reprise à 13 h 33. À 14 h 23, la carte affiche « depuis 50 min · Étape 3/6 · Construction », et non plus « depuis 3 h 08 ».
- Une fois repartie, la carte ne rappelle plus combien de temps elle a attendu.

**3. Une carte dans « À vous de jouer »**

- « depuis … » compte à partir du moment où l'agent vous a rendu la main (sa dernière question, sa spec, ses captures…), et non plus depuis l'entrée dans l'étape.
- Exemple : après trois allers-retours de questions sur cinq heures, si l'agent vous a répondu il y a 10 min, la carte affiche « depuis 10 min ».

### Règles

- « depuis … » veut toujours dire la même chose : depuis que la carte est dans sa situation actuelle.
- **Le compteur repart de zéro à chaque reprise.** Si l'agent avait déjà travaillé 20 min avant de se mettre en attente, la carte affiche « depuis 1 min » juste après la reprise, pas « 21 min ». Les morceaux de travail ne sont pas additionnés.
- **La règle vaut après toutes les attentes** : attente d'une autre demande, votre réponse à une question de l'agent, file d'attente, pause due à la limite du forfait, lancement raté puis retenté.
- **Elle vaut à toutes les étapes** : Questions, Spec, Construction, corrections après vos remarques, et les suivantes.
- Une carte qui attend (file d'attente, attente d'une autre demande, pause du forfait, « À vous de jouer ») compte depuis le début de cette attente.
- Une carte aux contrôles automatiques compte depuis le début des contrôles.
- Une carte dont l'agent n'a pas encore démarré (« Prise en charge imminente ») compte depuis qu'elle attend ce démarrage.
- La carte « Prise en compte en cours… » ne change pas : elle dit toujours « envoyé il y a … ».
- Si l'une des demandes attendues est abandonnée, rien ne change par rapport à aujourd'hui : la factory vous prévient et la carte attend votre décision.
- Les messages de l'agent qui annoncent une telle attente reprennent la même formulation (« En attente de la n° … »).

### Hors périmètre

- Pas de rappel du temps d'attente passé (« a attendu 2 h 18 ») après la reprise.
- Pas de cumul du temps de travail sur plusieurs reprises.
- Pas de changement de la ligne d'estimation en bas de la carte, ni du calcul des durées habituelles.
- Pas de changement de colonne, de couleur ou de mise en page des cartes : seuls le texte de la ligne d'attente, son lien et le « depuis … » changent.
- Les cartes « Terminé », « Mise en production » et « Idées à trier » ne sont pas concernées.

### Comment vérifier

1. **Attente d'une autre demande.** Sur un projet où une demande attend la fusion d'une autre : sa carte est dans « En file d'attente » et affiche « En attente de la n° X · titre », avec « Construction à venir » et « Repart seule dès sa fusion ». Le mot « Construction » seul n'apparaît pas.
2. **Lien.** Cliquez sur le numéro : la demande attendue s'ouvre dans un nouvel onglet.
3. **Reprise.** Quand la demande attendue est fusionnée et que l'agent repart, la carte passe dans « Les agents travaillent » et son « depuis … » repart de zéro (« depuis 1 min », puis il monte). Il reste cohérent avec l'estimation du bas de la carte.
4. **Après votre réponse.** Répondez à une carte de questions restée longtemps dans « À vous de jouer » : quand l'agent reprend, la carte affiche quelques minutes, pas le temps total passé à l'étape.
5. **À vous de jouer.** Quand l'agent vous repose une question ou publie sa spec, la carte dans « À vous de jouer » affiche « depuis » quelques minutes, même si la demande est à cette étape depuis des heures.
6. **File d'attente.** Une carte qui sort de la file d'attente affiche « depuis » le temps écoulé depuis le démarrage de l'agent, pas depuis l'entrée dans la file.
7. **Plusieurs demandes attendues.** La carte affiche « En attente des n° 622 et 630 », chaque numéro cliquable.
