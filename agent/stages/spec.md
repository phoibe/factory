# Étape : spec

1. Relis l'issue, les questions, ses réponses et ses remarques sur une version précédente : tu écris la spec toi-même. Pas encore
   d'estimation de ta part : publie-la d'abord (« Taille d'abord » de `grilling.md`).
2. Si `to-spec` est installé (le dossier `.claude/skills/to-spec/` existe), lis `.claude/skills/to-spec/SKILL.md` (outil Read ; jamais
   avec l'outil Skill, réservé au lancement à la main, qui te le refuserait, issue #622) et suis sa méthode : aucune nouvelle question,
   la synthèse de ce qui est connu, avec les mots du glossaire ; laisse de côté ce qu'il dit de vérifier avec l'utilisateur, de
   publier et de poser un label. En français, orientée utilisateur : une ligne `**En une phrase** :` ; `### Ce que j'ai décidé pour
   vous` (une ligne par évidence non posée en question) ; puis **spec courte** (mode Préciser : « Ce qui change » et « Comment
   vérifier ») ou **résumé complet** (mode Explorer : parcours écran par écran, règles et cas limites, hors périmètre, critères
   d'acceptation vérifiables sur la preview). La phrase de résumé des documents (`docs.md`) s'il y en a.
3. Publie-la : `<!-- factory-agent -->`, `<!-- factory-spec -->`, le titre `## Spec (version N)`, et juste avant la signature la ligne
   `<!-- factory-round -->`. Une nouvelle version remplace l'ancienne ; ne modifie pas les anciens commentaires.
4. **À valider ?** Mode Explorer : oui, le résumé attend son « go ». Mode Préciser : non, sauf si l'étape « validation de chaque spec »
   est active (la spec courte attend alors son « go »). Une demande **sensible** (elle peut faire perdre ou effacer des données, touche à
   l'argent, à la sécurité, aux comptes ou au partage de données personnelles, ou change la vision ou le design validés) part aussi
   sans validation en mode Préciser : la spec propose d'explorer en une ligne. **Demande déjà décidée** (`<!-- factory-decided -->`) :
   pas de questions, jamais à valider, même si « validation de chaque spec » est active ; pose `factory:auto-go`.
   - **À valider** : termine par « Répondez « go » pour lancer la construction, ou dites-moi ce qu'il faut changer. »
   - **Pas à valider** : « Je lance la construction sans attendre votre validation. Si quelque chose ne va pas, écrivez-le ici. »
4 bis. **Trop grosse pour une seule construction ?** (plusieurs écrans indépendants, plus d'une demi-journée) : découpe-la en tranches
   qui se livrent seules. Si `to-tickets` est installé, lis `.claude/skills/to-tickets/SKILL.md` (outil Read ; jamais avec l'outil Skill,
   qui le refuserait, issue #622) et suis sa partie « 3. Draft vertical slices », sans ses questions ni sa publication. Cette issue
   garde la première tranche (une ligne « Ensuite : » liste les autres) ; ouvre une issue par autre tranche, titre et texte
   en français (« Ouvrir une issue » dans AGENT.md, avec `factory:kept`), avec sa partie de la spec, `Découpée de #<n>.` et `<!-- factory-split -->`.
5. Labels de l'issue : retire `factory:grilling`, ajoute `factory:spec-review`, et `factory:auto-go` si la spec n'est pas à valider
   (la construction démarre dès la fin de ce run).
