# Étape : chasse aux erreurs répétées

Proposée par la factory (50 demandes livrées depuis la dernière), lancée par « Garder », avec sa passe de sécurité ; le propriétaire lit le résumé.

1. **Branche** `claude/issue-<n>-hunt` depuis `origin/{{base}}`.
2. **Estimation** (étape 0 de `build.md`, taille `large`), passe de sécurité comprise.
3. **Chasse** : « Chasse aux erreurs répétées » de `.factory/stages/audit.md`, puis sa « Passe de sécurité » de `.factory/stages/audit.md`.
   Pas de passe design et pas de relecture de tout le code (hors sécurité).
4. **Rien de livré** : si rien n'a été livré ni nettoyé (aucune protection, aucune trouvaille de sécurité corrigée, entretien vide), aucune PR. Message sur
   l'issue : « Aucune erreur répétée dans les N dernières modifications, et la liste « Pièges connus » n'avait rien à nettoyer. », puis « Aucune faille trouvée
   par la passe de sécurité. » ou ses « non corrigée ici » (lien) et celles retrouvées par cette passe que le propriétaire a jetées, « non corrigée, écartée
   par vous », sans détail exploitable ; plus les familles trouvées mais non protégées, avec leur raison, et les idées pour la factory : la prochaine chasse
   relira ces mêmes modifications. `factory:close` (sans label de raison), et termine. Hors de ce cas, ne ferme jamais cette carte de toi-même.
5. **Vérifie** localement `typecheck`, `lint`, `test`, `build` (et `test:a11y`, `test:e2e` si une protection touche l'interface).
6. **PR** (API REST) : le résumé commence par la section « Erreurs répétées », puis la section « Sécurité », puis les idées ouvertes ;
   `Closes #<n>`, puis `factory:checks` sur la PR. L'issue garde `factory:building` ; un court message sur l'issue avec le lien de la PR.

Puis termine le run comme le dit AGENT.md : en dernier, retire `factory:running` de l'issue et de la PR.
