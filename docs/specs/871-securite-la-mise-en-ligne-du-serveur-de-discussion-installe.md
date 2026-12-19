# 871 · Sécurité : la mise en ligne du serveur de discussion installe ses outils sans ses secrets

> Demande [#871](https://github.com/phoibe/factory/issues/871) · 2026-12-19

**En une phrase** : quand le panneau est mis en ligne, l'outil qui installe le serveur de discussion est d'abord installé seul, dans des versions figées et vérifiées, sans qu'aucune clé ne soit à sa portée ; les clés n'arrivent qu'ensuite, au moment de la mise en ligne.

### Décisions
- La liste des versions figées couvre l'outil et tout ce qu'il installe avec lui, chacun avec son empreinte : une version modifiée en cours de route est refusée et l'installation échoue.
- Si l'installation échoue, le panneau est quand même mis en ligne ; seule la discussion rapide manque, comme aujourd'hui quand le service est en panne.
- La règle rejoint les « Pièges connus », avec un test qui échoue avant la correction et passe après.
- Rien n'est ajouté au glossaire ni aux décisions.

### Ce qui change
- L'installation de l'outil se fait dans une étape à part, qui ne reçoit aucune clé (clé Claude, clés du service, clé de réveil, clé du serveur).
- Les versions installées sont toutes figées et vérifiées par leur empreinte.
- La mise en ligne elle-même reste comme aujourd'hui.

### Comment vérifier
- Rien à regarder pour vous : la discussion rapide du panneau continue de répondre après la prochaine mise en ligne.
