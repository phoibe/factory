# 738 · Sécurité : sur un projet d'organisation, ne faire confiance qu'aux membres qui ont le droit d'écrire

> Demande [#738](https://github.com/phoibe/factory/issues/738) · 2026-12-10

**En une phrase** : sur un projet qui appartient à une organisation, la factory ne fait plus confiance qu'aux personnes qui ont vraiment le droit de modifier le projet, et plus à tous les membres de l'organisation.

### Ce qui se passe aujourd'hui

La factory distingue deux sortes de personnes : celles à qui elle fait confiance (vous, les personnes à qui vous avez donné le droit d'écrire dans le projet, et ses propres robots) et les inconnus. Pour savoir qui est qui, elle se fie à une étiquette que GitHub met sur chaque message : « membre de l'organisation », « invité sur le projet », etc. Or « membre de l'organisation » ne veut pas dire « a le droit d'écrire » : une organisation peut avoir des membres qui ne peuvent que lire le projet. Pareil pour une personne invitée sur le projet avec le seul droit de lire. Ces personnes sont aujourd'hui traitées comme vous : leurs demandes comptent comme des cartes du projet, leurs notes invisibles dirigent la factory, et l'agent lit leurs messages comme ceux de votre équipe.

### Ce qui change

- Pour décider si une personne est de confiance, la factory demande à GitHub quel droit elle a réellement sur le projet. Seuls comptent le droit d'écrire, de maintenir ou d'administrer le projet. Le droit de lire seul, ou de trier les demandes, ne suffit plus.
- Vous restez toujours de confiance, ainsi que les robots de la factory, sans rien demander à GitHub.
- Une personne qui n'a que le droit de lire est désormais traitée comme un inconnu, partout où la factory fait déjà cette différence :
  - sa demande ne compte pas comme une carte du projet et la factory ne la prend pas d'elle-même ;
  - ses notes invisibles sont ignorées ;
  - l'agent ne lit pas ses messages (« message laissé de côté ») et ne voit pas ses demandes dans ses listes ;
  - dans le tableau de bord, ses messages s'affichent comme ceux d'une personne extérieure au projet, et ne sont plus comptés dans les bugs signalés par l'équipe.
- Sur un projet personnel (qui ne dépend pas d'une organisation), rien ne change : une personne invitée y a toujours le droit d'écrire.
- Une nouvelle règle est ajoutée à la liste des pièges connus de la factory, avec un test qui refuse l'ancien comportement (un membre qui ne peut que lire était cru) et accepte le nouveau.

### Règles et cas limites

- **Droits retirés** : si vous retirez à quelqu'un le droit d'écrire, ses anciens messages et ses anciennes demandes cessent de compter dès le passage suivant de la factory (quelques minutes au plus).
- **Droits donnés** : à l'inverse, une personne à qui vous donnez le droit d'écrire devient de confiance au passage suivant, sans autre réglage.
- **GitHub ne répond pas** : si la factory n'arrive pas à savoir qui a le droit d'écrire, elle ne fait confiance à personne d'autre que vous et ses robots pendant ce passage, et redemande au passage suivant. Elle ne fait jamais confiance « par défaut ».
- **Projet privé d'organisation** : la même règle s'applique là où la factory vérifie déjà la confiance. Ce qui n'est vérifié aujourd'hui que sur les projets publics (les notes invisibles dans le texte d'une demande, par exemple) le reste.
- **Rien de ce qui a déjà été fait n'est défait** : une demande déjà prise ou déjà livrée n'est ni fermée ni annulée.

### Hors périmètre

- Les droits que vous donnez à chacun dans GitHub : la factory ne les change pas, elle les lit seulement.
- Les robots branchés (comme celui de votre hébergeur) : ils restent traités comme aujourd'hui.

### Comment vérifier

1. Sur un projet d'organisation public, une personne de l'organisation qui n'a que le droit de lire ouvre une demande : elle n'apparaît pas comme carte du projet et la factory ne la prend pas.
2. Cette même personne écrit un message dans une de vos demandes : l'agent l'indique comme un message laissé de côté, et le tableau de bord l'affiche comme venant d'une personne extérieure.
3. Une personne de l'organisation qui a le droit d'écrire fait la même chose : tout se passe comme aujourd'hui.
4. Sur un projet personnel, une personne invitée fait la même chose : tout se passe comme aujourd'hui.
5. Le résumé de la modification montre le test qui échoue sur l'ancien comportement et passe sur le nouveau, et la nouvelle règle dans la liste des pièges connus.

J'ai précisé au glossaire : un membre de l'organisation ou une personne invitée qui n'a que le droit de lire est un inconnu.
