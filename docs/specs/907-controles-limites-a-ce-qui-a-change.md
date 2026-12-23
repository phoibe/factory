# 907 · Contrôles limités à ce qui a changé

> Demande [#907](https://github.com/phoibe/factory/issues/907) · 2026-12-23

**En une phrase** : sur un projet « sur accord », une modification qui ne change que du texte rédigé ne passe sur sa carte que les tests, et la suite complète reste obligatoire avant la mise en production.

### Ce que j'ai décidé pour vous
- Dans le doute (liste des fichiers changés illisible, ou un seul fichier hors des documents), tous les contrôles tournent.
- Le réglage de la factory du projet n'est jamais du « texte ».
- La carte dit en une ligne « Contrôles allégés : seulement du texte a changé ».
- Aucun nouveau réglage dans le panneau.

### Ce qui change
- **Texte seulement** : une modification qui ne touche que des documents rédigés (consignes, fiches, specs, décisions, journal des changements) et leurs images. Sur un projet **sur accord**, sa carte passe seulement les **tests** : ni types, ni construction, ni accessibilité, ni parcours dans le navigateur.
- **Tout le reste** (code, mots affichés à l'écran compris, réglage de la factory) : les contrôles d'aujourd'hui, inchangés.
- **Projets automatiques** (la factory elle-même comprise) : rien ne change, chaque carte garde tous ses contrôles.
- **Suite complète** : toujours lancée avant chaque mise en production d'un projet sur accord, comme aujourd'hui.
- **Retiré en échange** : les documents « Glossaire et décisions » perdent leur chemin à part (fusionnés sans aucun contrôle) ; ils suivent la règle « texte seulement ».

### Comment vérifier
- Sur un projet sur accord, une carte qui ne change qu'un document montre « Contrôles allégés : seulement du texte a changé » et seulement les tests.
- Sur le même projet, une carte qui change aussi un fichier de code passe tous les contrôles, sans cette ligne.
- Sur un projet automatique, une carte qui ne change qu'un document passe tous les contrôles.
- Une mise à jour « Glossaire et décisions » passe les tests avant d'être fusionnée.
- Le gain se lit ensuite dans la mesure du temps par étape (n° 903).
