# 944 · Rouvrir une conversation terminée et voir pourquoi elle a été fermée

> Demande [#944](https://github.com/phoibe/factory/issues/944) · 2026-12-27

**En une phrase** : une conversation terminée dit pourquoi elle l'est et se rouvre d'un clic, et seuls votre clic sur « Terminer » ou la création d'une demande depuis une de ses cartes peuvent la terminer.

### Ce que j'ai décidé pour vous
- La raison s'affiche en bas de la conversation terminée ; la liste des conversations ne change pas.
- Les conversations déjà terminées n'ont pas de raison enregistrée : si une demande a été créée depuis une de leurs cartes, l'écran dit « Terminée : demande créée » ; sinon il dit seulement « Conversation terminée », sans deviner.
- Écrire un message dans une conversation terminée la rouvre toujours, comme aujourd'hui, là où l'on peut écrire.
- « Rouvrir » vous laisse dans la conversation et ne relance pas l'agent.
- « Annuler » n'apparaît qu'après votre clic sur « Terminer ». Quand c'est une demande créée qui termine la conversation, elle garde simplement le bouton « Rouvrir ».
- C'est une retouche d'un écran existant : pas de maquette à valider.

### Ce qui change
- **Bouton « Rouvrir »** : dans une conversation terminée, il prend la place de « Terminer ». La conversation revient parmi celles qui sont ouvertes, sans message à écrire.
- **Elle reste ouverte** : une demande créée avant la réouverture ne la referme pas. Seuls une nouvelle demande créée depuis une de ses cartes ou un nouveau clic sur « Terminer » la terminent.
- **Chemin lent** : « Rouvrir » marche aussi pour ces conversations. Quand le chat en direct est actif, on ne peut toujours pas y écrire : l'écran propose, comme aujourd'hui, d'en démarrer une nouvelle.
- **Raison affichée** : « Terminée : demande créée » ou « Terminée par vous », la même sur tous vos appareils.
- **« Annuler »** : après un clic sur « Terminer », le petit message le propose pendant quelques secondes ; il rouvre la conversation que vous venez de terminer, même si vous en regardez une autre.
- **Si l'enregistrement échoue**, l'écran le dit et la conversation garde son état.
- **Garantie** : un test vérifie que rien d'autre ne termine une conversation (ni une réponse de l'agent, ni une carte ignorée, ni un changement de projet).

### Comment vérifier
1. Dans l'onglet « Agent », cliquez « Terminer » : le petit message propose « Annuler ». Cliquez dessus : la conversation revient parmi celles qui sont ouvertes.
2. Terminez-la de nouveau, puis ouvrez-la dans « Terminées » : elle dit « Terminée par vous » et montre « Rouvrir ».
3. Cliquez « Rouvrir » : elle quitte « Terminées » et n'y revient pas après un rechargement de la page.
4. Créez une demande depuis une carte : la conversation dit « Terminée : demande créée ». Rouvrez-la : elle ne se referme pas toute seule.
5. Ouvrez une ancienne conversation terminée passée par le chemin lent : « Rouvrir » y marche aussi.
