# Étape : chasse aux erreurs répétées

La factory a ouvert cette carte d'elle-même : le projet a livré 50 demandes depuis la dernière chasse. Pas une
feature : tu cherches les erreurs que les agents refont, tu poses pour chacune une protection prouvée et tu nettoies
la liste « Pièges connus ». La chasse vient avec sa passe de sécurité : une relecture de tout le projet sous le seul
angle de la sécurité. Pas de questions, pas de spec à valider : le propriétaire lit le résumé avant de fusionner.

1. **Branche** `claude/issue-<n>-hunt` depuis `{{base}}` (à jour : `origin/{{base}}`).
2. **Estimation de durée** : après avoir listé les notes et l'historique à lire (point 1 de la chasse), publie sur
   l'issue une estimation au même format que l'étape 0 de `build.md` (taille `medium`, ou `large` s'il y a beaucoup de
   modifications sans note à lire, marqueur `factory-estimate`). Compte aussi la passe de sécurité. Si tu dépasses le haut de ta fourchette, publie une
   nouvelle estimation pour ce qu'il reste.
3. **Chasse** : suis toute la partie « Chasse aux erreurs répétées » de `.factory/stages/audit.md` (points 1 à 9,
   entretien de la liste et idées pour la factory compris), sur cette branche. Puis suis la partie
   « Passe de sécurité » de `.factory/stages/audit.md` (points 1 à 6), sur la même branche. Pas de passe design et pas de
   relecture de tout le code : la revue de code générale est le rôle de la review générale (la passe de sécurité lit
   bien tout le code, mais sous le seul angle de la sécurité).
4. **Rien de livré** : si rien n'a été livré ni nettoyé (aucune protection livrée, aucune trouvaille de sécurité corrigée,
   et l'entretien ne retire, ne remet ni ne fusionne rien), il n'y a rien à fusionner : ne pousse rien et n'ouvre aucune PR. Écris sur l'issue un message
   court : une phrase claire (« Aucune erreur répétée dans les N dernières modifications, et la liste « Pièges connus »
   n'avait rien à nettoyer. »), puis la phrase de la passe de sécurité (« Aucune faille trouvée par la passe de
   sécurité. »), ou ses trouvailles « non corrigée ici » avec le lien de leur demande et celles retrouvées par cette passe que le
   propriétaire a jetées, « non corrigée, écartée par vous », avec le lien de la demande fermée (sans détail exploitable, point 6 de la passe), plus, s'il y en a, les familles trouvées mais non protégées, avec leur raison, et les
   idées ouvertes dans la factory. Sans PR, la chasse précédente ne change pas : la prochaine chasse relira ces mêmes
   modifications et retrouvera ces familles. Ajoute à l'issue `factory:close` (sans label de raison) : ce n'est ni un
   doublon ni une demande obsolète, et termine. En dehors de ce cas, ne ferme jamais cette carte de toi-même.
5. **Vérifie** localement (`typecheck`, `lint`, `test`, `build`, et `test:a11y`, `test:e2e` si une protection touche
   l'interface), puis `node .factory/scripts/journal-check.mjs` : il doit dire que rien ne manque.
6. **PR** (API REST, voir AGENT.md) : le résumé en français pour le propriétaire commence par la section « Erreurs
   répétées » (point 9 de la chasse), puis la section « Sécurité » (point 6 de la passe de sécurité), puis les idées
   ouvertes. Puis `Closes #<n>`, puis les détails techniques en
   anglais. Pas de spec à ranger, pas de captures. Mets ensuite `factory:checks` sur la PR.
7. L'issue garde `factory:building`. Poste sur l'issue un court message avec le lien de la PR.

Puis termine le run comme le dit AGENT.md : en dernier, retire `factory:running` de l'issue et de la PR (issue #674 : un run qui l'oublie laisse la carte « Un agent travaille » alors qu'elle attend le propriétaire).
