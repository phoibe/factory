# 792 · Simplification 3/5 : le moteur

> Demande [#792](https://github.com/phoibe/factory/issues/792) · 2026-12-11
>
> Modifiée par la demande n° [#959](https://github.com/phoibe/factory/issues/959)
>
> Modifiée par la demande n° [#964](https://github.com/phoibe/factory/issues/964)
>
> Modifiée par la demande n° [#991](https://github.com/phoibe/factory/issues/991)

**En une phrase** : la factory se réveille d'une seule façon, ne garde que trois réparations automatiques, signale en rouge (avec une seule notification) toute carte coincée, fait passer les contrôles sur la machine dans l'ordre d'arrivée sans horaires, et garde deux runners par projet privé.

La page « Comment marche la factory » et la description de la demande font foi.

### Décisions
- Le battement gardé est celui de 5 minutes qui atteint le plus sûrement tous les projets (le « Réveil régulier »).
- Le rejeu d'une étape après un appel GitHub raté reste en place : ce n'est pas une réparation.
- Toutes les règles de sécurité des « Pièges connus » restent telles quelles.
- Les étapes 4 et 5 (nettoyage des scripts propres aux projets, plafond de taille, filtrage des idées, chasse aux erreurs) ne sont pas touchées.

### Ce qui change
1. **Réveil** : seulement les événements GitHub et un battement toutes les 5 minutes pour tous les projets ; les deux autres réveils disparaissent.
2. **Réparations** : il n'en reste que trois (relancer un agent figé, refaire une fusion ratée, relâcher un verrou périmé) ; la PR liste chacune de celles retirées.
3. **Carte bloquée** : une carte qui ne vous attend pas et qui n'a pas bougé depuis 60 minutes reçoit la réparation qui convient. Si rien ne bouge 15 minutes après, elle passe en rouge sur le panneau avec « bloquée depuis … » et la raison en une phrase, et vous recevez une seule notification pour elle. Une carte qui vous attend n'est jamais bloquée.
4. **Machine de dev** : un seul passage de contrôles à la fois, dans l'ordre d'arrivée ; plus de priorité de jour, de fenêtre de nuit, de réglage « nuit » ni d'attente maximale. Attendre n'est jamais un échec.
5. **Runners** : deux par projet privé (un pour le code, un pour les clés) ; les restes des runners « légers » partent, et la PR donne la commande unique à lancer sur la machine.
6. **Étiquettes** : celles qui ne servent plus partent (et seront retirées des projets à la prochaine mise à jour) ; la PR donne le nombre avant/après.
7. **Notifications** : un seul canal, ntfy.
8. Une carte laissée par l'ancien moteur, dans n'importe quel état, repart seule.

### Comment vérifier
- Les tests de la factory sont verts, y compris ceux qui font échouer GitHub une fois à chaque étape ; les tests des mécanismes retirés partent avec eux.
- La PR donne : lignes ajoutées et retirées, réglages, étiquettes, réparations et workflows retirés, et l'effet attendu sur la durée.
- Sur le panneau : plus d'attente de la machine liée à l'heure, et toute carte coincée apparaît en rouge avec sa raison.
