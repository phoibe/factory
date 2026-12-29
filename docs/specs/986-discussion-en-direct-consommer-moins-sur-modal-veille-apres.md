# 986 · Discussion en direct : consommer moins sur Modal (veille après 2 min, pas de réveil à l'ouverture)

> Demande [#986](https://github.com/phoibe/factory/issues/986) · 2026-12-29

**En une phrase** : le serveur de discussion ne reste allumé que lorsque vous discutez vraiment, pour tenir dans le crédit gratuit de Modal.

### Ce que j'ai décidé pour vous

- Rien ne change à l'écran : ni bouton, ni réglage, ni nouveau message.
- La vérification faite après chaque mise en ligne du tableau de bord continue d'appeler le serveur : c'est elle qui signale une discussion en panne. Elle l'allume donc encore environ 2 minutes à chaque fois.
- La fiche technique annonce 30 $ gratuits par mois chez Modal. Je la corrige avec ce que vous constatez sur votre compte : 1 $.

### Ce qui change

- Le serveur s'endort 2 minutes après la dernière réponse, au lieu de 10.
- Ouvrir l'onglet « Agent », ou y revenir, ne démarre plus le serveur. Il démarre seulement quand vous envoyez un message.
- En contrepartie, un message envoyé alors que le serveur dort attend 10 à 20 secondes de plus. Si le serveur ne répond pas au bout de 45 secondes, le message repart tout seul par le chemin lent, comme aujourd'hui.
- Les textes qui parlent de 10 minutes sont mis à jour.

### Comment vérifier

1. Ouvrir l'onglet « Agent » sans rien envoyer : aucun appel ne part vers le serveur de discussion (vérifié par un test automatique).
2. Envoyer un message : la réponse arrive en direct, même si le serveur dormait.
3. Dans les jours qui suivent, sur votre compte Modal : la consommation baisse nettement à usage égal.

La limite de décembre reste atteinte jusqu'à la remise à zéro du 31 : d'ici là, la discussion en direct ne répond pas et les messages passent par le chemin lent.
