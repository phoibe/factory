# 968 · Mise en production : relancer une version préparée mais jamais mise en ligne

> Demande [#968](https://github.com/phoibe/factory/issues/968) · 2026-12-28

**En une phrase** : une version préparée mais jamais mise en ligne peut être relancée avec son numéro, et un numéro impossible est refusé dès le clic, avant tout test.

### Ce que j'ai décidé pour vous
- **Votre préférence est retenue** : on reprend la version existante, au lieu de seulement la refuser plus tôt.
- **« Jamais mise en ligne »** veut dire : aucune mise en production de ce numéro n'a été annoncée en ligne par la factory. Une version partie en ligne puis retirée parce que le site ne marchait plus n'en fait pas partie : il lui faut un nouveau numéro.
- **Le projet a changé depuis la préparation** (une réparation fusionnée, par exemple) : l'ancien numéro est refusé, car il désigne l'ancien code. Le tag n'est jamais déplacé.
- **Dans ce cas, le numéro suivant est toujours accepté**, même si « Non publié » est vide : c'est ce qui vous bloquait. Le CHANGELOG indique alors que cette version reprend la précédente, préparée mais jamais mise en ligne.
- **Tests déjà verts non rejoués** : si la suite complète était verte juste avant la préparation et que seul le CHANGELOG a changé depuis, la reprise part tout de suite. C'est la règle déjà suivie pour vos commandes de déploiement.
- **Pas de maquette** : la fenêtre « Mise en production » garde sa forme, seuls ses textes changent.
- Rien à ajouter au glossaire ni aux décisions.

### Ce qui change
1. **Fenêtre « Mise en production »** : si la dernière version n'a jamais été mise en ligne et peut être reprise, la fenêtre le dit et donne son numéro en exemple. Sinon, l'exemple reste le numéro suivant.
2. **Numéro refusé dès le clic** : si la version est déjà en ligne, ou si son tag désigne un autre code que celui du projet aujourd'hui, la fenêtre dit pourquoi et quel numéro prendre. Rien n'est envoyé.
3. **Côté factory** : les mêmes règles sont vérifiées avant la suite complète, puis juste avant la mise en ligne au cas où le projet aurait bougé entre-temps. Le refus « le tag existe déjà » après 6 minutes de tests disparaît.
4. **Reprise** : le tag et la section du CHANGELOG existants sont gardés tels quels, et la mise en ligne repart normalement. La carte dit que la version est reprise.
5. **Messages après un échec** : ils ne demandent plus toujours un nouveau numéro. Ils disent : le même si rien n'a changé depuis, sinon le suivant.
6. **GitHub ne répond pas** : une lecture ratée n'est jamais prise pour « ce tag n'existe pas ». La fenêtre vous laisse envoyer, et la factory revérifie avant de lancer les tests.

### Comment vérifier
- Mise en ligne échouée, rien changé depuis, même numéro : la version part, sans deuxième tag ni deuxième section dans le CHANGELOG.
- Même situation, mais une modification a été fusionnée depuis : l'ancien numéro est refusé dans la fenêtre, le suivant est accepté, même avec « Non publié » vide.
- Numéro d'une version déjà en ligne : refusé dans la fenêtre, aucun test lancé.
- Demande arrivée à la factory avec un numéro impossible : refusée avant la suite complète.
- Version neuve : rien ne change.

### Hors de cette demande
- Réparer la cause de l'échec de la mise en ligne : la demande urgente ouverte à ce moment-là s'en charge déjà.

Ajoute : la reprise d'une version préparée et le contrôle du numéro dès le clic · Retire : le refus tardif après la suite complète · Durée d'une traversée : inchangée ; environ 6 min de tests évitées par relance de mise en production.
