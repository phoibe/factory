# 749 · Serveur de dev : ménage automatique, après un passage à blanc

> Demande [#749](https://github.com/phoibe/factory/issues/749) · 2026-12-10

**En une phrase** : le serveur de dev fait son ménage tout seul, chaque nuit et dès que la place baisse, en ne retirant que ce qui ne sert plus dans une courte liste d'endroits connus, après un premier passage à blanc que vous validez.

Troisième tranche de #745 (la première : surveillance de la place et alerte ; la deuxième : une seule copie du logiciel des runners).

### Ce qui a été décidé (validé dans #745)

- **Une liste fermée d'endroits, et rien d'autre.** Le ménage ne retire que :
  - dans chaque runner au repos : ses fichiers temporaires, les outils qu'il a téléchargés et qui n'ont pas servi depuis 7 jours, et les restes d'un projet qui n'est plus installé sur le serveur ;
  - dans le compte du code et le compte des clés : les versions de navigateurs des tests et les copies de base grype qui n'ont servi à aucun contrôle depuis 30 jours.
- Le dossier de travail d'un projet encore installé n'est jamais vidé.
- Tout ce qui n'est pas dans cette liste n'est jamais touché, où que ce soit sur le serveur. Les caches de backtest de Pulsar Wheel sont ainsi protégés d'office, sans liste d'exceptions à tenir à jour.
- Dans votre propre compte du serveur (celui où tourne la pile de Pulsar Wheel), le ménage ne retire rien : il vous indique seulement la place que les doublons y occupent, et vous décidez.
- Le ménage tourne sans les droits d'administrateur, avec les seuls droits du compte du code et du compte des clés : il ne peut matériellement rien effacer dans votre compte ni dans la pile de Pulsar Wheel.
- Le premier ménage d'un serveur est un passage à blanc : il montre ce qu'il retirerait et la place gagnée, sans rien effacer. Vous dites oui une fois ; ensuite il tourne seul chaque nuit, et aussitôt que la place libre passe sous 15 %.
- Chaque passage laisse la trace de ce qu'il a retiré.

### Parcours

**1. Le passage à blanc**
- Vous relancez une fois la commande d'installation sur le serveur. Elle met le ménage en place et lance aussitôt un passage à blanc.
- Elle affiche la liste de ce qui serait retiré, rangée par endroit, avec la place gagnée pour chacun et le total. Elle indique à part la place occupée par les doublons dans votre propre compte, en précisant que le ménage n'y touchera pas.
- Elle demande : « Activer le ménage automatique ? » Sans « oui », rien n'est effacé et le ménage reste éteint ; vous pouvez relancer plus tard.

**2. Le ménage automatique**
- Une fois activé, il tourne chaque nuit, et aussi dès que la place libre du serveur passe sous 15 %.
- Il ne s'occupe que des runners au repos ; un runner occupé par une tâche est laissé pour le passage suivant.
- Si un projet a de nouveau besoin d'un navigateur ou d'une base retirés, ses tests les retéléchargent tout seuls.

**3. Voir ce qui a été retiré**
- Chaque passage écrit sa trace sur le serveur : la date, ce qui a été retiré, la place gagnée.
- Le panneau indique, à côté de la place libre du serveur de dev, la date du dernier ménage et la place qu'il a gagnée.

### Règles et cas limites

- **Runner occupé** : rien n'est retiré dans un runner qui exécute une tâche, ni dans les navigateurs ou bases dont une tâche en cours se sert.
- **Passage de contrôles en cours sur le serveur** : le ménage de nuit attend qu'il soit fini ; il ne ralentit pas un contrôle.
- **« N'a pas servi »** : se juge sur la dernière utilisation par une tâche, pas sur la date de téléchargement.
- **La version des navigateurs et la base grype en cours d'usage** ne sont jamais retirées, même si aucun contrôle n'a tourné depuis 30 jours : le ménage garde toujours la plus récente de chacune.
- **Restes d'un projet qui n'est plus installé** : un projet est « plus installé » quand il n'a plus aucun runner sur le serveur. Ses restes ne sont retirés que dans les dossiers des runners, jamais ailleurs.
- **Ménage déclenché sous 15 %** : un seul passage par baisse ; il ne tourne pas en boucle si la place ne remonte pas. S'il ne suffit pas, l'alerte de place de la tranche 1 reste affichée.
- **Rien à retirer** : le passage le note dans sa trace et s'arrête.
- **Erreur pendant un passage** (un fichier qui ne se laisse pas retirer) : il continue avec le reste, note l'erreur dans sa trace, et n'insiste pas avec plus de droits.
- **Runners installés à la main (Pulsar Wheel)** : le ménage ne s'occupe de leurs dossiers que dans la même liste fermée ; leur dossier de travail n'est jamais vidé.
- **Éteindre le ménage** : la commande d'installation permet de le désactiver ; plus rien n'est alors retiré.
- **Nouvelle version de la liste** : si une mise à jour de la factory ajoute un endroit à la liste, le ménage refait un passage à blanc et attend de nouveau votre « oui » avant de retirer quoi que ce soit dans ce nouvel endroit.
- Le gain sera plus faible qu'un grand nettoyage : c'est voulu, pour ne prendre aucun risque.

### Hors périmètre

- Tout retrait dans votre propre compte du serveur ou dans la pile de Pulsar Wheel.
- Le vidage des dossiers de travail des projets encore installés.
- Les « dossiers de PR fermées » de la demande d'origine : ils n'existent pas, chaque runner garde un seul dossier de travail par projet.
- Le ménage des images et volumes Docker, des journaux du système, ou de tout autre endroit hors de la liste.
- La copie unique du logiciel des runners (tranche 2) et l'alerte de place (tranche 1).

### Critères d'acceptation

1. Le premier lancement affiche la liste de ce qui serait retiré et la place gagnée, et rien n'a disparu du serveur après coup.
2. Sans votre « oui », le ménage ne tourne jamais tout seul.
3. Après votre « oui », un passage a lieu la nuit suivante et laisse une trace lisible : date, ce qui a été retiré, place gagnée.
4. Une version de navigateur des tests qui n'a pas servi depuis plus de 30 jours dans le compte du code est retirée ; une version utilisée la semaine dernière est toujours là.
5. Après le ménage, un contrôle de chaque projet installé tourne normalement sur le serveur.
6. Les caches de backtest de Pulsar Wheel, sa pile et tout votre compte sont identiques avant et après (même taille, mêmes dates).
7. Le passage à blanc indique la place occupée par les doublons dans votre compte, et rien n'y a été retiré.
8. Un runner occupé par une tâche pendant le ménage termine sa tâche sans erreur.
9. Quand la place libre passe sous 15 %, un ménage se lance sans attendre la nuit, et le panneau montre la date du dernier ménage et la place gagnée.
10. Le ménage, lancé avec ses droits habituels, ne parvient pas à effacer un fichier de votre compte (essai refusé).
