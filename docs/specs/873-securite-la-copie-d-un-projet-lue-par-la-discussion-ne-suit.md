# 873 · Sécurité : la copie d'un projet lue par la discussion ne suit pas ses liens

> Demande [#873](https://github.com/phoibe/factory/issues/873) · 2026-12-19

**En une phrase** : la copie d'un projet que lit la discussion garde ses liens comme de simples petits fichiers texte, pour que l'agent de la discussion ne puisse jamais lire autre chose que ce projet en les suivant.

### Ce que j'ai décidé pour vous
- Un lien posé dans le projet reste visible dans la copie, mais comme un fichier qui contient seulement l'endroit vers lequel il pointait : l'agent peut dire « ce lien pointe vers… » sans jamais ouvrir sa cible.
- Les copies déjà présentes sur le serveur, faites avant la correction, sont refaites une fois pour perdre leurs anciens liens.
- La règle rejoint les « Pièges connus », tenue par un test qui échoue avant la correction et passe après.

### Ce qui change
- Rien à l'écran ni dans votre usage de la discussion : les réponses restent les mêmes pour un projet normal.
- Un projet qui contient un lien vers un autre projet ou vers un fichier du serveur ne permet plus à la discussion de le lire.

### Comment vérifier
- Un test crée un projet qui contient un lien vers un fichier extérieur, le fait copier par le serveur de discussion, et vérifie que la copie n'a aucun lien et que le fichier extérieur n'y est pas lisible.
