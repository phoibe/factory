# 731 · Une mise à jour de branche peut perdre des changements de preprod sans le dire

> Demande [#731](https://github.com/phoibe/factory/issues/731) · 2026-12-09

Je pense que c'est une demande moyenne : entre 15 et 30 min de construction.

**En une phrase** : Quand l'agent met une modification à jour avec la version commune du projet (`preprod`, ou `main` selon le projet), un contrôle automatique refuse l'envoi si cette mise à jour a été mal faite ou a fait disparaître des changements des autres demandes.


### Le problème aujourd'hui

Avant d'envoyer son travail, l'agent doit y intégrer ce que les autres demandes ont livré entre-temps. Les consignes lui disent de le faire, mais rien ne vérifie le résultat. Sur Pulsar Wheel, trois fois, des changements déjà livrés ont disparu pendant cette étape (quatre fichiers, un import, des termes du glossaire) et ont dû être remis à la main dans une correction suivante.

### Ce qui change

1. **Un contrôle à chaque envoi.** Chaque fois que l'agent envoie son travail pendant un run de la factory (construction, correction, mise à jour de la branche…), le contrôle regarde la mise à jour qu'il vient de faire. Il vaut pour tous les projets, quelle que soit leur version commune (`preprod` ou `main`).
2. **Une vraie mise à jour, pas une imitation.** Si l'agent annonce une mise à jour mais que son travail ne contient pas réellement la version commune (le cas des quatre fichiers perdus), l'envoi est refusé, et l'agent doit refaire la mise à jour correctement.
3. **Rien de ce que la demande ne touchait ne doit changer.** Un fichier que la demande n'a pas modifié doit sortir de la mise à jour exactement comme il est dans la version commune. Sinon l'envoi est refusé, avec la liste des fichiers concernés.
4. **Fichiers modifiés des deux côtés.** Quand la demande et la version commune ont modifié le même fichier, le contrôle cherche les lignes apportées par la version commune qui ont disparu. S'il en trouve, l'envoi est refusé avec la liste de ces lignes : l'agent les remet, ou, si la demande exige vraiment de les retirer, il réessaie en le disant dans son résumé.
5. **Les consignes de l'agent le disent aussi.** La règle « toujours à jour avant d'envoyer » et l'étape de mise à jour de la branche demandent maintenant de relire le résultat de la mise à jour avant l'envoi, et annoncent ce contrôle.

### Règles et cas limites

- Le refus est adressé à l'agent, pas à vous : dans le cas normal, il corrige seul et vous ne voyez rien.
- Comme les autres verrous de la factory, celui-ci ne peut jamais coincer un run : après 3 refus dans le même run, il laisse passer. Ce cas apparaît alors dans le résumé de la modification, pour que la relecture le voie.
- Si l'agent ne sait pas quel côté garder (doute sur le comportement voulu), rien ne change : il vous l'explique en une phrase et la demande passe en « bloquée », comme aujourd'hui.
- Un envoi sans mise à jour (rien de nouveau dans la version commune) n'est jamais refusé par ce contrôle.
- Si le contrôle lui-même tombe en panne, il laisse passer : il ne doit jamais casser un run.
- Les fichiers que la factory reconstruit elle-même après une mise à jour (le sommaire des specs) ne sont pas comptés comme des pertes.

### Hors périmètre

- Retrouver et réparer les pertes déjà arrivées sur Pulsar Wheel (elles ont été corrigées à la main).
- Changer la façon dont la factory fusionne une modification validée.
- Tout changement du tableau de bord.

### Critères d'acceptation

- Une mise à jour imitée (annoncée, mais qui ne contient pas la version commune) est refusée à l'envoi : un test automatique le prouve.
- Une mise à jour qui défait un fichier que la demande ne touchait pas est refusée, et le refus nomme ce fichier : un test automatique le prouve.
- Une mise à jour qui fait disparaître une ligne apportée par la version commune dans un fichier modifié des deux côtés est refusée, et le refus cite la ligne : un test automatique le prouve.
- Une mise à jour correcte, avec ou sans conflit, passe sans refus : un test automatique le prouve.
- Après 3 refus dans un même run, l'envoi passe : un test automatique le prouve.
- Ce que vous pourrez constater vous-même : sur les prochaines demandes de Pulsar Wheel, plus de correction du type « remet ce que la fusion avait perdu ».
