# 678 · Une seule relecture finale, un nouveau tour seulement sur problème prouvé

> Demande [#678](https://github.com/phoibe/factory/issues/678) · 2026-12-02

**En une phrase** : chaque demande n'a plus qu'une seule relecture complète de son code ; après une correction, une relecture ne repart que si un problème a été prouvé (ou s'il y a un risque de sécurité ou de perte de données), et elle ne relit alors que les corrections.

### Ce que j'ai décidé pour vous

- La nouvelle règle vaut pour les quatre relectures qui ont des tours : avant la livraison d'une demande, avant celle d'une correction de bug, au rattrapage des étapes sautées, et sur les corrections d'une review générale.
- Un changement qui touche à un sujet sensible (connexion, codes, comptes, données personnelles, argent, partage, suppression de données) ou aux ordres de bourse garde exactement le parcours d'aujourd'hui.
- Le moteur et l'effort réglés pour le rôle « Revue » ne bougent pas.
- La case « Revues allégées » garde son effet sur l'effort (effort moyen au plus quand elle est cochée). Seul le petit texte sous la case change : il ne parlera plus de relectures limitées aux corrections, puisqu'elles le seront dans tous les cas. Il dira : « Relecture finale d'une petite demande et relectures après correction à l'effort moyen au plus. »
- Risque accepté : un défaut du code de départ que la première relecture a manqué ne sera plus rattrapé par les relectures suivantes. Il reste les tests, les contrôles automatiques et la review générale.
- Cette décision remplace celle de la demande #628 (« revues allégées éteintes, les trois tours restent complets »).

### Comment se passe une relecture après ce changement

1. **La relecture finale.** Quand le code d'une demande est écrit, un relecteur neuf relit tout le changement, comme aujourd'hui. C'est la seule relecture complète de la demande.
2. **Ce qu'elle rend.** Comme aujourd'hui, deux listes : les problèmes bloquants et les simples remarques.
3. **Les corrections.** Les problèmes bloquants sont vérifiés puis corrigés, et les tests du projet sont relancés. Les simples remarques faciles sont corrigées au passage, comme aujourd'hui.
4. **Une nouvelle relecture, ou pas.**
   - Si la relecture avait **prouvé** un problème (une commande ou un test qui le montre), ou expliqué précisément un **risque de sécurité ou de perte de données** : un relecteur neuf repart, et il ne relit que les corrections et le code qu'elles touchent.
   - Sinon : pas de nouvelle relecture. La demande continue vers les contrôles automatiques et la suite.
5. **Si la relecture courte trouve encore un problème.** Même règle : correction, tests, puis une autre relecture courte seulement si le problème était prouvé ou s'il s'agit d'un risque de sécurité ou de perte de données. Trois nouvelles relectures au plus ; au-delà, la demande vous est remontée comme aujourd'hui.

### Règles et cas limites

- **Écart avec la fiche** (un critère oublié) ou **règle écrite non respectée**, constatés à la lecture : toujours corrigés, puis vérifiés par les tests, mais sans nouvelle relecture (votre réponse à la question 1).
- **Risque de sécurité ou de perte de données** expliqué précisément : toujours corrigé, avec une nouvelle relecture courte, comme pour un problème prouvé (question 1).
- **Trois nouvelles relectures au plus**, puis remontée vers vous (question 2).
- **Remarque non prouvée** : elle ne rend aucune correction obligatoire et ne lance aucune relecture. C'était déjà le cas, cela ne change pas.
- **Plusieurs problèmes dans la même relecture**, dont un seul prouvé : tous sont corrigés, puis une seule relecture courte repart et relit toutes les corrections de ce passage.
- **Un problème annoncé comme prouvé mais qui ne se reproduit pas** quand on relance sa preuve : rien n'est corrigé pour lui, il devient une simple remarque et ne lance aucune relecture, comme aujourd'hui.
- **Case « Revues allégées » cochée ou décochée** : les relectures après correction sont courtes dans les deux cas. La case ne change plus que l'effort.
- **Sujets sensibles et ordres de bourse** : rien ne change pour eux. Vérification de portée, revue de sécurité, et relectures après correction comme maintenant (les trois cas constatés à la lecture relancent toujours une relecture, et elle n'est courte que si la case est cochée).

### Hors périmètre

- Le moteur et l'effort du rôle « Revue », et tous les autres réglages.
- La première lecture de tout le code d'une review générale, et la revue de sécurité des demandes sensibles.
- Les relectures légères qui n'ont pas de tours (correction après recette, retouche des captures, amélioration d'un écran, relecture de chaque tâche d'un grand plan).
- Le nombre maximal de nouvelles relectures (il reste à 3).
- Les autres causes du ralentissement vues dans le fil « Comprendre le ralentissement de la factory ».

### Critères d'acceptation

- Dans les réglages généraux, le texte sous la case « Revues allégées » est le nouveau, et il ne parle plus de relectures limitées aux corrections.
- Cocher ou décocher la case ne change rien d'autre qu'avant sur l'écran : les modes et les réglages par rôle restent comme vous les avez laissés.
- Sur les prochaines demandes ordinaires, la ligne des relectures après correction de la page « Consommation » pèse nettement moins qu'entre le 28/11 et le 02/12 (10 demandes sur 13 en avaient alors au moins une, 6 en avaient deux ou trois, chacune relisant tout le changement).
- Sur une demande dont la relecture n'a trouvé qu'un critère oublié ou une règle non respectée, le résumé de la modification montre le problème et sa correction, sans nouvelle relecture derrière.
- Sur une demande qui touche à un sujet sensible ou aux ordres de bourse, le résumé montre toujours la vérification de portée et la revue de sécurité, comme aujourd'hui.
- Les tests de la factory vérifient que les consignes données aux agents disent bien la nouvelle règle, et qu'elles gardent l'ancienne pour les sujets sensibles et les ordres de bourse.

J'ai précisé au glossaire : « Tour de relecture » et « Revues allégées » ; décisions notées : après correction, la relecture est toujours courte et ne repart que sur un problème prouvé (elle remplace en partie les décisions prises dans #604 et #628).
