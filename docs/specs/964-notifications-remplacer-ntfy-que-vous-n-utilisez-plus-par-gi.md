# 964 · Notifications : remplacer ntfy, que vous n'utilisez plus, par GitHub

> Demande [#964](https://github.com/phoibe/factory/issues/964) · 2026-12-28
>
> Modifiée par la demande n° [#980](https://github.com/phoibe/factory/issues/980)

**En une phrase** : quand la factory a besoin de vous, son robot vous mentionne sur GitHub, le plus souvent directement sur la carte qui vous attend, et ntfy disparaît.

### Ce que j'ai décidé pour vous
- Une seule notification par attente, sans rappel. Si l'envoi échoue, la factory réessaie au passage suivant.
- Rien quand la carte attend seulement la fusion d'une autre demande, ni quand une spec part sans validation. Pendant une pause due à la limite du forfait : une seule notification pour toute la pause, comme aujourd'hui.
- Le message est écrit par le robot de la factory, jamais avec votre compte : GitHub ne prévient normalement personne de ses propres messages.
- Une carte ouverte pour un problème (serveur de dev, copie des réglages) se ferme seule quand il est réglé, et ne prend la place d'aucune demande. Le retour à la normale ferme la carte au lieu d'envoyer une notification de plus.
- Aucun écran du tableau de bord ne change : pas de maquette.
- J'ai ajouté au glossaire « Notification » et noté votre décision : les notifications passent par GitHub, sur la carte, et ntfy disparaît.

### Ce qui change
1. **Une carte vous attend** : un court message du robot vous mentionne sur la carte et dit quoi faire. Cela vaut pour des questions de l'agent (c'est nouveau), une spec à valider, des captures à valider, une recette prête et une carte bloquée. Le tableau de bord ne montre pas ce message.
2. **Une carte est coincée** : même message, une seule fois, avec la raison et depuis quand.
3. **Ce qui ne concerne pas une carte** ouvre une carte qui vous mentionne :
   - dans la factory : serveur de dev presque plein ou déconnecté, clé d'accès des runners en panne ou bientôt expirée, projets à sécuriser ou devenus publics, vérification de la copie des réglages et résultat d'une reconstruction ;
   - dans le projet lui-même : sa mise à jour qui ne passe pas depuis un jour.
4. **Aucun nom de projet dans la factory, qui est publique** : ses cartes disent combien de projets sont concernés et quoi faire, jamais lesquels. Le détail est écrit dans chaque projet concerné si la clé de la factory y a droit ; sinon, la carte le dit.
5. **ntfy disparaît** : l'envoi, le réglage et la question posée à l'ajout d'un projet. À la fin, je vous dirai quelle ancienne clé supprimer, et où. Tant que vous ne l'avez pas fait, elle ne sert plus à rien et ne gêne pas.

### Comment vérifier
- Après la mise en ligne, la prochaine demande qui vous pose des questions ou attend votre recette reçoit un message du robot avec votre nom, et GitHub vous prévient.
- Des tests :
  - une notification par attente, même si la factory repasse plusieurs fois ou si un envoi échoue une fois ;
  - aucune notification dans les cas où rien n'est attendu de vous ;
  - une carte de problème n'est ouverte qu'une fois, puis se ferme seule ;
  - aucun nom d'un autre projet dans une carte de la factory ;
  - plus aucun envoi vers ntfy, et l'ajout d'un projet ne pose plus la question.

### Limites
- GitHub choisit l'e-mail ou le téléphone selon [vos réglages](https://github.com/settings/notifications), que je ne peux pas voir. Pour le téléphone, il faut l'application GitHub, avec les notifications activées pour les mentions.
- Si le réveil régulier s'arrête, certaines notifications attendent le passage suivant de la factory.

Ajoute : les messages du robot sur les cartes et l'ouverture de cartes pour le reste · Retire : ntfy, son réglage et sa question à l'installation · Durée d'une traversée : inchangée, mais vous répondez plus tôt.
