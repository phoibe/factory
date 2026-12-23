# 651 · Deux jauges de quota toujours visibles (hebdo général et Fable)

> Demande [#651](https://github.com/phoibe/factory/issues/651) · 2026-11-30
>
> Modifiée par la demande n° [#924](https://github.com/phoibe/factory/issues/924)

**En une phrase** : deux petites jauges, « Tous moteurs » et « Fable », restent visibles dans la barre du haut du tableau de bord, avec les vrais pourcentages de votre semaine de forfait et leur remise à zéro, que la factory demande elle-même à Claude tant qu'un tableau de bord est ouvert.

### Ce que j'ai décidé pour vous

- Chaque jauge montre le pourcentage donné par Claude, arrondi à l'unité et sans « ≈ », avec le jour et l'heure de remise à zéro annoncés par Claude (« Tous moteurs ▰▰▰▱▱ 43 % · lun. 9 h »). Vous n'avez rien à saisir pour les jauges.
- Avant le tout premier relevé, les jauges sont vides et disent « relevé en cours… ».
- Quand le relevé affiché a plus de 15 minutes, son âge apparaît à côté, en gris (« il y a 2 h »).
- Une fois passée l'heure de remise à zéro annoncée, la jauge affiche 0 % en attendant le relevé suivant.
- Si Claude ne donne plus les chiffres (clé expirée, changement chez Anthropic), la jauge garde le dernier chiffre connu, en gris, avec son âge ; un toucher ouvre la page « Consommation », qui dit en une phrase ce qui se passe et quoi faire.
- Au-delà de 100 %, la barre reste pleine et le chiffre réel s'affiche (« 104 % »).
- Pour un lecteur d'écran, chaque jauge se lit en entier : « Tous moteurs : 43 %, remise à zéro lundi à 9 h ».
- Le document de design est mis à jour avec ces jauges.

### Ce que vous verrez

**En ouvrant le tableau de bord (ordinateur)**
1. Une fois connecté, sur tous les écrans, la barre du haut montre à droite du logo « Factory » deux jauges côte à côte : « Tous moteurs » puis « Fable ». Chacune a son nom, une petite barre fine qui se remplit, le pourcentage et la remise à zéro : « Tous moteurs ▰▰▰▱▱ 43 % · lun. 9 h » et « Fable ▰▱▱▱▱ 12 % · jeu. 18 h ». Les boutons de droite de la barre (« Outils Mac », « Réglages généraux », « Se déconnecter »…) ne bougent pas.
2. Si le dernier relevé a moins de 10 minutes, ce sont ses chiffres, et rien n'est redemandé à Claude.
3. Sinon, vous voyez d'abord le relevé précédent, avec son âge en gris s'il a plus de 15 minutes, et la factory en demande un nouveau à Claude : les chiffres frais arrivent une à deux minutes plus tard et l'âge disparaît.
4. La toute première fois (aucun relevé encore), les deux jauges sont vides et disent « relevé en cours… » jusqu'à l'arrivée des chiffres.

**Pendant que le tableau de bord reste ouvert**
5. Toutes les 10 minutes, et quand vous revenez sur l'onglet, la factory redemande les chiffres si le dernier relevé a plus de 10 minutes. La jauge change donc par paliers, pas en continu.

**Sur téléphone**
6. Les deux jauges sont dans la barre du haut, à côté du logo « Factory », avec le même contenu en plus serré. Rien d'autre ne change en haut de l'écran : le nom du projet, « Nouvelle fonctionnalité » et « Plus » restent à leur place.

**En touchant une jauge**
7. Un toucher (ou un clic) sur l'une des deux jauges ouvre la page « Consommation », comme le lien « Voir la consommation » des Réglages généraux.
8. Quand les jauges ne se mettent plus à jour, cette page dit en une phrase, juste sous son titre, ce qui se passe et quoi faire. Par exemple :
   - « Les jauges du haut ne se mettent plus à jour : Claude a refusé la clé d'abonnement de la factory (dernier relevé il y a 3 h). Renouvelez-la : la marche à suivre est dans la page de présentation de la factory. »
   - « Les jauges du haut ne se mettent plus à jour : Claude n'a pas donné les pourcentages au dernier relevé (il y a 3 h). Rien à faire de votre côté : la factory réessaie toute seule. »
   Le reste de la page ne change pas.

### Règles

- **D'où viennent les chiffres** : de Claude lui-même. À chaque relevé, la factory pose à Claude une toute petite question, avec le moteur le plus léger, sur une machine GitHub, et note les deux pourcentages et les deux remises à zéro qui arrivent avec la réponse. Elle se sert de la clé de votre abonnement Claude qu'elle a déjà pour la discussion en direct : pas de nouvelle clé, pas de compte, rien à payer, et la clé ne sort pas de l'endroit protégé où elle est rangée.
- **Ce que coûte un relevé** : environ une minute de machine GitHub (gratuite, la factory est un projet public) et une part infime de votre forfait.
- **Quand** : seulement quand un tableau de bord est ouvert, sur ordinateur ou sur téléphone. Jamais plus d'un relevé toutes les 10 minutes, même avec plusieurs écrans ouverts en même temps ; ils montrent alors tous les mêmes chiffres. Tableau de bord fermé, rien n'est relevé et rien n'est consommé.
- **Couleur** : la barre est grise et discrète en temps normal, orange à partir de 80 %, rouge à partir de 100 %. Aucune notification, aucun message en plus. Au-delà de 100 %, la barre reste pleine et le chiffre réel s'affiche. Un relevé périmé (Claude ne répond plus) est entièrement en gris, quel que soit son chiffre.
- **Remise à zéro** : chaque jauge suit celle que Claude annonce pour elle (celle de Fable peut tomber à un autre moment). Une fois l'heure passée, la jauge affiche 0 % jusqu'au relevé suivant, qui donne la nouvelle date.
- **Indépendance** : les jauges du haut ne dépendent de rien de ce qui est saisi sur la page « Consommation » (relevés à la main, étalonnage, remise à zéro). Les relevés automatiques sont gardés au même endroit que vos relevés actuels, mais n'apparaissent pas dans le bloc « Mon forfait » et ne servent pas à l'étalonnage.
- **Où** : les jauges sont dans la barre du haut, donc partout où elle s'affiche, y compris les Réglages généraux, la page « Consommation » et l'onglet « Agent » en plein écran sur ordinateur. Sur téléphone, une conversation ouverte de l'onglet « Agent » occupe tout l'écran, sans barre du haut : les jauges reviennent dès qu'on en sort. Pas de jauges sur la page de connexion.
- **Point à vérifier en premier** : je n'ai pas pu faire de vrai relevé d'ici, car la clé n'est lisible que par les machines GitHub. Le premier essai se fait au tout début de la construction : si Claude ne renvoie pas le pourcentage Fable pour votre compte, je m'arrête et je vous le dis avant d'aller plus loin.

### Hors périmètre

- La page « Consommation » : son bloc « Mon forfait », les relevés à la main, l'étalonnage et la part de chaque type de tâche restent tels quels (seule la phrase d'explication du point 8 s'ajoute quand les jauges ne se mettent plus à jour).
- Toute estimation du pourcentage à partir de vos relevés ou de la consommation de la factory : les chiffres viennent uniquement de Claude.
- La limite sur 5 heures que Claude compte aussi : seules les deux jauges de la semaine sont affichées.
- Les alertes : ni notification, ni message, ni pause de la factory à l'approche de 100 % (la pause quand Claude refuse un moteur existe déjà et ne change pas).
- L'historique des relevés automatiques, un graphique de la semaine, et des relevés quand aucun tableau de bord n'est ouvert.

### Comment vérifier

1. Ouvrez l'aperçu du tableau de bord sur ordinateur : les deux jauges sont à droite du logo « Factory », avec leur nom, leur barre, leur pourcentage et leur remise à zéro. Une à deux minutes plus tard au plus, les chiffres sont ceux de la page d'utilisation de votre forfait sur claude.ai (arrondis à l'unité), avec les mêmes jours et heures de remise à zéro.
2. Passez sur les Réglages généraux, la page « Consommation » et l'onglet « Agent » en plein écran : les jauges sont toujours là.
3. Ouvrez-le sur téléphone : les deux jauges tiennent dans la barre du haut, à côté du logo, sans que la page déborde sur le côté ni que les boutons du haut changent.
4. Touchez une jauge : la page « Consommation » s'ouvre, identique à aujourd'hui.
5. Ouvrez le tableau de bord sur ordinateur et sur téléphone en même temps : les deux montrent les mêmes chiffres.
6. Fermez le tableau de bord, revenez plus de 15 minutes après : l'âge du relevé apparaît en gris (« il y a 20 min »), puis disparaît quand les chiffres frais arrivent.
7. Sur les captures de la construction : une jauge à 85 % est orange, une jauge à 104 % est rouge avec la barre pleine, une jauge « relevé en cours… » est vide, et une jauge périmée est grise avec son âge.

