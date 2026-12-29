# 992 · Onglet Agent : un message n'est jamais perdu si vous changez de projet pendant une panne

> Demande [#992](https://github.com/phoibe/factory/issues/992) · 2026-12-29

**En une phrase** : si la discussion en direct est en panne et que vous ouvrez un autre projet juste après avoir envoyé un message, ce message part quand même par le chemin lent, dans le projet où vous l'avez écrit.

### Ce que j'ai décidé pour vous
- Rien ne bouge sur le projet que vous venez d'ouvrir : ni sa conversation, ni ce que vous y écrivez.
- Le message part comme si vous étiez resté : avec ses images et, s'il continuait une conversation, avec le même titre et l'échange qui précède.
- Si le chemin lent échoue lui aussi pendant que vous êtes ailleurs, un court message à l'écran vous dit que votre message n'est pas parti et dans quel projet. Son texte n'est pas gardé, comme aujourd'hui pour un message non envoyé quand on change de projet : il faudra le réécrire.
- Si vous vous déconnectez entre-temps, rien ne part.

### Ce qui change
- Aujourd'hui, le panneau attend jusqu'à 45 secondes avant de conclure que la discussion en direct ne répond pas. Si vous changez de projet pendant cette attente, il abandonne le message sans le dire. Après, il l'envoie jusqu'au bout.
- De retour sur le premier projet, vous retrouvez votre message dans sa liste de conversations, et la réponse y est signalée comme nouvelle quand elle arrive.
- Le message ne part qu'une seule fois, même si vous revenez sur le projet pendant l'envoi.

### Hors périmètre
- Garder le texte d'un message non envoyé après un changement de projet ou un rechargement de la page.
- Les autres échecs de la discussion en direct (connexion perdue de votre côté, jeton refusé, réponse coupée) : ils ne passent pas par le chemin lent, et cela ne change pas.
- Un changement de projet pendant que le panneau cherche encore l'adresse de la discussion, au tout premier message : le message n'est pas encore parti et reste traité comme un brouillon.

### Comment vérifier
Une vraie panne ne se provoque pas à la main : des tests automatiques la simulent et vérifient que :
1. un message envoyé pendant la panne, suivi d'un changement de projet, arrive une seule fois, dans le bon projet, avec ses images et l'échange qui précède ;
2. l'autre projet reste intact à l'écran ;
3. un échec du chemin lent est annoncé avec le nom du projet ;
4. rien ne part après une déconnexion.

**Ajoute** : l'envoi du message même après un changement de projet, et l'annonce d'un échec · **Retire** : l'abandon silencieux · **Durée d'une traversée** : inchangée.
