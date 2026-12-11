# 712 · Sécurité : une trouvaille devient une règle, et une passe de sécurité accompagne chaque chasse

> Demande [#712](https://github.com/phoibe/factory/issues/712) · 2026-12-09

**En une phrase** : tout ce qu'une revue de sécurité trouve devient une règle permanente dès la première fois, et tout le projet est relu sous l'angle sécurité à chaque chasse aux erreurs répétées et à chaque review générale.

### Ce qui a été décidé avec vous
- Une trouvaille de sécurité entre dans les « Pièges connus » dès le premier cas, sans attendre qu'elle revienne une deuxième fois, avec une protection prouvée sur ce cas.
- Une passe de sécurité sur tout le projet accompagne chaque chasse automatique (toutes les 50 demandes livrées).
- Votre ajout : la même chose se fait lors d'une review générale. Ce que sa relecture trouve en sécurité devient aussi une règle dès la première fois.
- La revue de sécurité à chaque demande reste réservée aux demandes sensibles (connexion, comptes, argent, données personnelles).

### Parcours
1. **Demande sensible** : comme aujourd'hui, la revue de sécurité relit la modification et ce qu'elle trouve est corrigé. Nouveau : chaque trouvaille reçoit aussi une règle dans les « Pièges connus », avec sa protection, et le résumé de la modification le dit sur sa ligne « Sécurité ».
2. **Chasse aux erreurs répétées** : en plus de son travail habituel, elle relit tout le projet sous le seul angle sécurité. Ce qu'elle trouve est corrigé, protégé et ajouté aux « Pièges connus ».
3. **Review générale** : sa relecture de tout le code regarde déjà la sécurité ; désormais ses trouvailles de sécurité deviennent elles aussi des règles, de la même façon.
4. **Résumé** : dans la chasse comme dans la review générale, une partie « Sécurité » liste chaque trouvaille en une phrase simple, la correction et la protection posée. Rien trouvé : une seule phrase.

### Règles et cas limites
- La protection d'une trouvaille de sécurité suit les mêmes règles que les autres : la plus solide possible (de préférence un contrôle automatique ou un test), prouvée sur le cas trouvé.
- Les trouvailles de sécurité ne comptent pas dans la limite de 5 erreurs protégées par chasse : aucune n'est reportée à plus tard.
- Une trouvaille trop grosse pour être corrigée sur place devient une demande à part, signalée clairement dans le résumé ; elle n'est jamais passée sous silence.
- Le résumé ne donne jamais le détail qui permettrait d'exploiter une faille pas encore corrigée.
- Aucun test ni contrôle existant n'est affaibli.

### Hors périmètre
- Une revue de sécurité sur chaque demande, même non sensible.
- Un outil ou un service de sécurité extérieur.

### Comment vérifier
- La prochaine chasse aux erreurs répétées contient une partie « Sécurité » dans son résumé.
- La prochaine review générale aussi.
- Quand une trouvaille est signalée, la liste « Pièges connus » du projet contient sa règle, avec ce qui la fait respecter.
- Une petite demande non sensible ne reçoit toujours pas de revue de sécurité.
