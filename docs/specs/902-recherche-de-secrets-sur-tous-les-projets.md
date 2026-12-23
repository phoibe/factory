# 902 · Recherche de secrets sur tous les projets

> Demande [#902](https://github.com/phoibe/factory/issues/902) · 2026-12-23

**En une phrase** : chaque demande de chaque projet passe une recherche de secrets sur les lignes qu'elle ajoute ; un secret trouvé la bloque avec une explication simple.

### Ce que j'ai décidé pour vous
- La recherche tourne aussi sur les projets sensibles, en plus de leur analyse complète, qui ne change pas.
- Le message ne montre jamais le secret lui-même : seulement le fichier et la ligne.
- C'est un contrôle comme les autres : il s'éteint dans les réglages.
- Elle est faite par la factory elle-même, pour tous les projets d'un coup, sans rien changer dans les projets ni installer d'outil extérieur.

### Ce qui change
- Avec les « Contrôles rapides » de chaque demande, la factory regarde seulement les lignes que la demande ajoute (quelques secondes) : clés, mots de passe, jetons laissés dans le code.
- **Rien trouvé** : rien ne change pour vous.
- **Un secret trouvé** : la demande est bloquée. Le message dit le fichier et la ligne, puis :
  - projet public : « changez cette clé ou ce mot de passe » (il a été visible, le retirer du code ne suffit pas) ;
  - projet privé : « retirez-la du code ».
- **Fausse alerte** (un faux secret d'exemple dans un test ou une documentation) : l'agent marque la ligne « pas un secret » et écrit pourquoi dans le résumé de la demande, que vous voyez avant la fusion. Un vrai secret, lui, est retiré du code.

### Comment vérifier
- Une demande ordinaire passe ses contrôles comme avant, sans attente visible de plus.
- Une demande qui ajoute une fausse clé (dans un essai) est bloquée, avec le fichier et la ligne, sans la clé elle-même, et le bon conseil selon que le projet est public ou privé.
- Une ligne marquée « pas un secret » laisse passer la demande, et le résumé en donne la raison.
- Le contrôle éteint dans les réglages ne tourne plus.
