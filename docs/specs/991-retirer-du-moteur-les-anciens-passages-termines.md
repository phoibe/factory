# 991 · Retirer du moteur les anciens passages terminés

> Demande [#991](https://github.com/phoibe/factory/issues/991) · 2026-12-29

**En une phrase** : la factory vérifie une fois, sur chaque projet suivi, que trois anciens passages sont bien terminés, puis retire le code qui ne servait qu'à eux.

### Décisions

- Rien ne change à l'écran ni dans votre usage.
- La vérification passe avant le retrait et ne fait que lire. C'est la factory qui la fait, avec la clé qu'elle utilise déjà pour les contrôler. Aucun nouvel accès n'est demandé.
- Le résultat ne donne que des nombres, jamais un nom de projet, car la factory est publique.
- Un projet que la factory n'a pas pu lire compte comme « pas vérifié », jamais comme « terminé ».
- La vérification est provisoire : elle est retirée avec le reste.
- L'ancienne branche « production », que certains hébergeurs publient peut-être encore, n'est pas concernée : elle reste.

### Ce qui change

1. **Vérification**, sur chaque projet suivi, factory comprise :
   - l'ancienne branche d'essai (« preprod ») n'existe plus, et aucune modification ouverte ne la vise ;
   - le projet ne se réveille plus par son ancien réveil planifié, seulement par le réveil régulier de la factory ;
   - aucune demande ouverte n'attend une réponse à des questions ou à une spec notées à l'ancienne façon.
2. **Retrait**, passage par passage, seulement si la vérification est bonne partout :
   - le rapatriement de l'ancienne branche d'essai, et sa recherche à chaque réveil ;
   - le traitement à part de l'ancien réveil des projets ;
   - la reconnaissance de l'ancienne façon de noter les questions ;
   - les tests qui ne vérifiaient que cela. Les autres tests restent.
3. **Si un passage n'est pas terminé quelque part**, son code reste en place et la demande dit lequel et ce qu'il faut faire. Les deux autres peuvent partir.

### Comment vérifier

- Le résultat de la vérification est écrit sur la demande avant le retrait : nombre de projets lus, non lus, et restes trouvés pour chaque passage.
- Après le retrait, un réveil ne demande plus l'ancienne branche d'essai à GitHub (vérifié par un test automatique), soit près de 290 appels en moins par jour et par projet.
- Tous les tests de la factory sont verts.
- La modification donne le nombre de lignes avant et après. La baisse attendue est d'environ 70 lignes, sans réglage ni étiquette en plus. La durée d'une traversée ne change pas.

### Résultat (29/12/2026)

8 projets vus par la clé, tous suivis. L'ancienne branche d'essai et l'ancien réveil sont terminés partout : leur code est retiré. L'ancienne façon de noter les questions n'a pas pu être vérifiée sur 6 projets : son code reste (`ROUND_RE` de `scripts/lib/labels.mjs`, `ROUND` de `agent/scripts/release.mjs`).
