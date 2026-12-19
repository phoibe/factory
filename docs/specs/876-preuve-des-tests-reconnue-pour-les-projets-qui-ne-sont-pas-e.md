# 876 · Preuve des tests reconnue pour les projets qui ne sont pas en JavaScript

> Demande [#876](https://github.com/phoibe/factory/issues/876) · 2026-12-19

**En une phrase** : sur un projet qui n'est pas en JavaScript ou en Python, ou fait de plusieurs parties, quand l'agent lance ses tests, la factory le reconnaît et ne refuse plus sa PR faute de « preuve des tests ».

### Ce que j'ai décidé pour vous
- Pas de nouveau réglage à remplir : la factory reconnaît d'elle-même les façons courantes de lancer les tests de chaque langage (Rust, Go, Java, .NET, Ruby, PHP, Elixir, Swift, Deno…) et les commandes de tests qu'un projet se donne lui-même (« make test », « just test », un script de tests du projet).
- Un projet en plusieurs parties compte aussi : les tests lancés dans un sous-dossier, ou pour une seule partie, valent preuve.
- Rien ne change pour les projets en JavaScript et en Python : ce qui était reconnu l'est toujours.
- Une commande qui ne fait que parler de tests (afficher un fichier, chercher un mot) ne compte toujours pas comme un lancement.

### Ce qui change
- Le carnet de l'agent note comme « tests lancés » ces nouvelles commandes, avec leur résultat (réussi ou en échec), comme aujourd'hui pour JavaScript et Python.
- Le verrou n'oppose plus de refus à tort sur ces projets.

### Comment vérifier
- Rien ne change à l'écran. Les essais automatiques de la factory couvrent chaque langage : une commande de tests de chaque sorte est reconnue, et une commande qui ne fait que les citer ne l'est pas.
