# 959 · Le réveil régulier ne tourne plus depuis le 24/12

> Demande [#959](https://github.com/phoibe/factory/issues/959) · 2026-12-28

**En une phrase** : le réveil régulier part de GitHub au lieu de Modal, et la factory vous dit quand il s'arrête, sur le tableau de bord et par GitHub, sans ntfy.

### Ce que j'ai décidé pour vous
- **La notification passe par GitHub**, puisque vous n'utilisez plus ntfy : la factory ouvre une carte qui vous mentionne, et GitHub vous prévient par e-mail ou sur son application, selon vos réglages. Aucun nouveau service.
- **Sa limite** : le tableau de bord dit l'arrêt dès 30 minutes, mais la notification ne part que lorsque GitHub fait passer la factory. Ces derniers jours, son horloge ne passait que toutes les 2 à 7 heures. Sans autre activité dans la factory, vous serez donc prévenu avec quelques heures de retard, pas dans la demi-heure.
- Une seule notification par arrêt. La carte se ferme seule quand le réveil est reparti, et elle ne prend la place d'aucune demande.
- La cause exacte de l'arrêt reste non confirmée : je n'ai pas accès à votre compte Modal. Le nouveau réveil n'en dépend plus.
- Petite retouche d'écran, dans le style des bandeaux existants : pas de maquette à valider.
- J'ai mis à jour le glossaire (« Réveil régulier », « Réveil arrêté ») et noté vos deux décisions : réveil depuis GitHub, pas de ntfy pour cette alerte.

### Ce qui change
1. **Le réveil** : toutes les 5 minutes environ, chaque réveil fait passer le gardien sur vos projets, puis programme le suivant. Un projet qui échoue n'arrête pas la chaîne, et il n'y a jamais deux chaînes à la fois.
2. **S'il s'arrête** : le prochain événement du projet factory (message, étiquette) ou l'horloge de GitHub le relance. Un événement dans un autre projet ne le relance pas.
3. **Tableau de bord** : après 30 minutes sans réveil, un bandeau orange apparaît quel que soit le projet ouvert, avec l'heure du dernier réveil et un bouton « Relancer ». Il disparaît quand le réveil est reparti. La ligne des « Réglages généraux » qui accuse la clé est retirée.
4. **Notification** : celle décrite plus haut, avec l'heure du dernier réveil.
5. **Ce qui disparaît** : le réveil sur Modal, la clé de réveil et son guide. Une fois la demande livrée, vous pourrez supprimer la clé « factory réveil » dans GitHub ; je vous donnerai le lien.

### Comment vérifier
- Après la mise en ligne, « Réveil régulier » tourne de nouveau dans l'onglet Actions de la factory, environ toutes les 5 minutes, pendant au moins une heure.
- Un test : un réveil dont un projet échoue programme quand même le suivant.
- Un test : après plus de 30 minutes sans réveil, le passage suivant de la factory relance la chaîne et envoie une seule notification, même si plusieurs passages se suivent.
- Un test : le bandeau apparaît après 30 minutes, pas avant, et pas quand GitHub ne répond pas ; « Relancer » fait repartir le réveil.

### Hors de cette demande
- La discussion en direct reste sur Modal : pour elle, regardez l'usage et la facturation sur [modal.com](https://modal.com).
- Les autres notifications de la factory partent encore par ntfy, donc vous ne les recevez plus. J'ai ouvert #964 dans « Idées à trier » pour les passer aussi par GitHub : cliquez sur « Garder » si vous la voulez.

Ajoute : la relance de la chaîne, le bandeau et la notification d'arrêt · Retire : le réveil sur Modal, la clé de réveil et son guide · Durée d'une traversée : plus courte quand une carte est coincée, inchangée sinon.
