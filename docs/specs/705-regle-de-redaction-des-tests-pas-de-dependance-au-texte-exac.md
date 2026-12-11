# 705 · Règle de rédaction des tests : pas de dépendance au texte exact ni à la vitesse

> Demande [#705](https://github.com/phoibe/factory/issues/705) · 2026-12-09

**En une phrase** : les agents qui écrivent ou corrigent des tests, dans tous les projets, reçoivent une règle claire : un test ne doit dépendre ni de la formulation exacte d'un message, ni de la vitesse de la machine.

### Ce qui change

- **Pas de dépendance au texte exact.** Un test vérifie ce qui compte vraiment : l'action a été refusée, l'état final est le bon, l'alerte est bien partie. Il ne compare pas un message mot pour mot. Exception : quand le texte lui-même est ce que la demande fixe (un libellé que vous avez choisi), le test peut le vérifier.
- **Pas de dépendance à la vitesse.** Un test n'attend pas une durée fixe en espérant que la machine aura fini. Il attend que la chose attendue arrive, avec une limite large pour ne pas échouer sur une machine plus lente.
- La règle est donnée aux agents à trois moments : quand ils construisent une demande, quand ils corrigent un bug, et quand ils réparent des contrôles automatiques en échec.
- Quand un contrôle échoue seulement parce qu'un test attendait une ancienne phrase ou un délai trop court, l'agent réécrit ce test selon la règle, au lieu de simplement recopier la nouvelle phrase ou d'allonger un peu le délai. Il ne désactive toujours aucun test.
- La règle vaut pour les tests écrits à partir de maintenant. Les tests existants des projets ne sont pas repris un par un : ils sont corrigés quand ils posent problème.

### Comment vérifier

- Rien à essayer à l'écran : cette demande ne change que les consignes données aux agents.
- Après la livraison, la règle arrive dans chaque projet à la prochaine mise à jour de ses consignes par la factory.
- Sur les prochaines demandes, un changement de formulation d'un message ne doit plus faire échouer un test de livraison, comme c'est arrivé sur Pulsar Wheel.
