# 755 · Sécurité : les failles trouvées par la chasse attendent dans « Idées à trier » au lieu de se lancer seules

> Demande [#755](https://github.com/phoibe/factory/issues/755) · 2026-12-09

**En une phrase** : une faille trop grosse pour être corrigée pendant la chasse ne se lance plus toute seule : elle attend dans « Idées à trier », où vous la gardez ou la jetez d'un clic.

### Ce que j'ai décidé pour vous

- Le titre de ces trouvailles commence toujours par « Sécurité : », pour les reconnaître d'un coup d'œil dans « Idées à trier ».
- Une trouvaille qui attend encore dans « Idées à trier » à la chasse suivante n'est pas ouverte une deuxième fois : le résumé renvoie à celle qui attend.
- La règle vaut pour tous les projets, et aussi pour la passe de sécurité d'une review générale.
- Les demandes déjà lancées (#733 à #738 ici, et celles des autres projets) continuent leur parcours : rien n'est arrêté ni remis à trier.
- Je note ce changement dans les décisions de la factory.

### Ce qui change

- **Une trouvaille nouvelle** s'ouvre comme une idée ordinaire de l'agent : elle arrive dans « Idées à trier » et rien ne se construit tant que vous ne l'avez pas gardée. Elle s'ouvre toujours, même si elle ressemble à une idée ordinaire que vous avez déjà refusée.
- **Une trouvaille que vous avez jetée** n'est pas rouverte aux chasses suivantes, même si la faille est toujours là. Le résumé de la chasse la cite en une ligne, « non corrigée, écartée par vous », avec le lien de la demande fermée : vous pouvez la rouvrir depuis ce lien si vous changez d'avis.
- **Une trouvaille qui attend sans être triée** ne déclenche ni alerte ni rappel, et n'apparaît pas dans « À vous ». Tant que vous ne l'avez ni gardée ni jetée, la faille reste ouverte : c'est le prix de ce choix. Elle reste visible par son titre et par le résumé de la chasse.
- **Ce qui ne change pas** : le résumé de la chasse cite toujours chaque trouvaille « non corrigée ici » avec son lien, jamais passée sous silence ; aucun détail qui permettrait d'exploiter la faille n'est écrit, ni dans la demande, ni dans le résumé ; les failles corrigées sur place pendant la chasse le sont comme avant ; une trouvaille que vous gardez suit le parcours habituel et sa correction ajoute sa règle aux pièges connus ; la carte « Chasse aux erreurs répétées » continue de s'ouvrir et de se lancer seule.

### Comment vérifier

- À la prochaine chasse (ici ou sur un autre projet) qui trouve une faille trop grosse : une carte « Sécurité : … » apparaît dans « Idées à trier », aucun agent ne se lance dessus, et le résumé de la chasse la cite « non corrigée ici » avec son lien.
- Vous la gardez d'un clic : elle part en construction comme n'importe quelle demande.
- Vous la jetez d'un clic : à la chasse suivante, aucune nouvelle carte pour la même faille, et le résumé la cite « non corrigée, écartée par vous » avec le lien.
- Vous ne la triez pas : à la chasse suivante, pas de deuxième carte, le résumé renvoie à celle qui attend.
- #733 à #738 sont toujours en cours, comme avant.
