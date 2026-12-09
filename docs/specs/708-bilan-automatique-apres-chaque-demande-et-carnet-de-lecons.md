# 708 · Bilan automatique après chaque demande et carnet de leçons

> Demande [#708](https://github.com/phoibe/factory/issues/708) · 2026-12-09

La chasse aux erreurs répétées et la passe de sécurité se font aussi à chaque review générale, pas seulement quand elles se lancent seules.

**En une phrase** : chaque demande livrée laisse une courte note de ce qui a coincé, et toutes les 50 demandes livrées une « Chasse aux erreurs répétées » se lance toute seule sur le projet pour transformer les erreurs qui reviennent en protections et nettoyer la liste « Pièges connus ».

Cette demande est découpée en trois tranches, comme convenu. Cette fiche décrit la première.
Ensuite : deux demandes à part, que j'ouvre en même temps que cette fiche : « Mesures « Qualité » sur la page « Consommation » », puis « Sécurité : une trouvaille devient une règle, et une passe de sécurité accompagne chaque chasse » (une trouvaille devient une règle dès la première fois, et une passe de sécurité accompagne chaque chasse et chaque review générale).

### Ce que j'ai décidé pour vous
- Les mots déjà en place sont gardés : « chasse aux erreurs répétées », « Pièges connus », « protection ». Le « carnet de leçons » est la liste « Pièges connus », et le « bilan » s'appelle « note de fin de demande ».
- Seules les features et les bugs livrés comptent dans les 50 ; une review générale, une amélioration UI ou une chasse ne comptent pas.
- Le compte repart de zéro après chaque chasse, y compris celle faite par une review générale.
- Un projet qui n'a encore jamais eu de chasse et qui a déjà 50 demandes livrées reçoit sa première chasse dès qu'une place est libre. C'est le cas de la factory elle-même.
- Pour les demandes livrées avant l'arrivée des notes, la chasse relit l'historique comme aujourd'hui ; ensuite elle lit les notes.
- La note de fin de demande ne vous envoie aucun message de plus.
- Une chasse qui ne trouve rien et n'a rien à nettoyer ne vous propose aucune modification : elle le dit en une phrase et sa carte se termine.
- La méthode « retro » n'est pas installée, et rien ne touche aux demandes #705 et #706.

### Parcours
1. **Fin d'une demande** : quand une feature ou un bug est livré, l'agent garde avec la demande une « note de fin de demande » de quelques lignes : le nombre d'allers-retours avec le relecteur et ce qu'il a fait corriger, les contrôles restés rouges, vos remarques sur les captures ou en recette. Rien à faire de votre côté.
2. **Tableau** : après 50 demandes livrées sur un projet, une carte « Chasse aux erreurs répétées » apparaît toute seule sur son tableau. Elle prend une place libre comme une autre demande et démarre directement, sans questions ni fiche à valider.
3. **Travail de l'agent** : il compare les notes de fin de demande (et l'historique pour les demandes plus anciennes), regroupe les erreurs revenues au moins deux fois, et pose pour chacune une protection prouvée sur un vrai cas passé, de préférence un contrôle automatique. Puis il nettoie la liste « Pièges connus ».
4. **Résumé** : vous recevez une modification avec, en tête, la partie « Erreurs répétées » : chaque erreur protégée (avec les demandes où elle est apparue et la protection posée), celles reportées à la prochaine chasse, et tout ce que le nettoyage a retiré, remis ou réuni. Vous la lisez avant qu'elle soit intégrée, comme d'habitude.
5. **Idées pour la factory** : si une erreur vient des consignes ou des outils de la factory, une idée apparaît dans « Idées à trier » du tableau de la factory, avec les cas en lien. Vous la gardez ou la jetez d'un clic.
6. **Review générale** : le bouton « Review générale » reste et continue de faire la chasse, avec les mêmes règles : elle lit les notes, nettoie la liste et fait remonter les idées à la factory.

### Règles et cas limites
- La note est écrite pour une feature et pour un bug corrigé, pas pour une demande abandonnée.
- La note ne crée aucune règle à elle seule : une règle demande toujours une erreur revenue au moins deux fois.
- La chasse protège au plus 5 erreurs à la fois ; les autres sont listées et reprises à la chasse suivante.
- Elle ne fait ni passe design ni relecture de tout le code : cela reste le rôle de la review générale.
- Elle ne se lance pas si une review générale ou une autre chasse est déjà en cours sur le projet, ni quand la factory est en pause pour le forfait ; elle part dès que c'est possible.
- Nettoyage, sans question préalable : les règles dont l'erreur ne peut plus arriver sont retirées, les protections perdues sont remises, les règles qui se contredisent ou font doublon sont réunies. Tout cela est dans une modification à part, listée dans le résumé, que vous pouvez refuser.
- Aucun test ni contrôle existant n'est affaibli pour poser une règle.
- Une idée pour la factory n'est jamais lancée d'office, n'est pas créée deux fois pour la même erreur, ni pour une idée que vous avez déjà refusée.
- Sur la factory elle-même, une erreur venue de ses propres consignes est corrigée directement par la chasse, sans passer par une idée.

### Hors périmètre
- Les mesures dans le temps (tranche 2) et la sécurité (tranche 3).
- La fiabilité des tests (#705 et #706).
- Un réglage pour changer le nombre de 50.

### Comment vérifier
- Après la livraison de la prochaine feature ou du prochain bug, la demande garde une « note de fin de demande » qui dit ce qui a coincé (ou que rien n'a coincé), et vous ne recevez aucun message de plus.
- Sur le tableau de la factory, une carte « Chasse aux erreurs répétées » apparaît d'elle-même peu après la livraison de cette tranche (la factory a déjà plus de 50 demandes livrées et aucune chasse), et démarre sans question.
- Sa modification commence par une partie « Erreurs répétées » en français simple, et la factory a ensuite une liste « Pièges connus ».
- Pendant qu'une review générale tourne sur un projet, aucune chasse ne s'y lance.
- Une review générale lancée avec le bouton contient toujours la partie « Erreurs répétées », nettoyage compris.
