# 516 · Terminer la conversation quand sa demande est créée

> Demande [#516](https://github.com/phoibe/factory/issues/516) · 2026-11-20
>
> Modifiée par la demande n° [#944](https://github.com/phoibe/factory/issues/944)

**En une phrase** : une conversation avec l'agent se range toute seule dans « Terminées » dès que vous créez une demande à partir de l'une de ses cartes, même si d'autres cartes attendent encore (règle mise à jour par [#655](https://github.com/phoibe/factory/issues/655)).

### Ce que j'ai décidé pour vous
- La conversation reste affichée à l'écran après la création, avec le lien vers la demande sur la carte et la mention « Conversation terminée. Écrivez un message pour la reprendre. » : vous n'êtes pas renvoyé à la liste.
- Un petit message confirme : « Demande créée, conversation rangée dans « Terminées » ».
- Les autres cartes restent telles quelles : elles gardent « Créer cette demande » et « Ignorer », vous pouvez encore les décider plus tard (#655).
- Ignorer une carte ne range jamais la conversation à lui seul, même si une demande avait déjà été créée plus tôt dans cette conversation.
- Si vous ignorez toutes les cartes sans en créer aucune, la conversation reste ouverte (comme aujourd'hui).
- Cela marche dans les deux modes du chat (réponse instantanée et réponse par l'agent).

### Ce qui change
- Quand vous cliquez « Créer cette demande » sur n'importe quelle carte, la conversation passe en « Terminées » (si l'agent est encore en train de répondre, elle s'y range dès qu'il a fini).
- Le bouton « Terminer » reste disponible pour fermer une conversation à la main.
- Si vous écrivez ensuite dans la conversation, elle se rouvre comme aujourd'hui.

### Comment vérifier
1. Dans l'onglet Agent, demandez une feature : une carte apparaît. Cliquez « Créer cette demande » : la demande est créée, la conversation affiche « Conversation terminée » et apparaît dans « Terminées ».
2. Avec une réponse qui propose trois cartes : créez la troisième, la conversation passe en « Terminées » et les deux premières gardent leurs boutons.
3. Ignorez une carte sans rien créer : la conversation reste ouverte.
4. Écrivez un message dans une conversation terminée : elle se rouvre.
