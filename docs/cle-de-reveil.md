# La clé de réveil

La factory se réveille d'elle-même toutes les 5 minutes : c'est son seul réveil régulier, en plus des événements de
GitHub (un message, une étiquette). Il fait passer le gardien sur chaque projet : il libère une place, relâche un verrou
périmé et repère une carte coincée. Ce réveil part du serveur de discussion (Modal) et a besoin d'une petite clé GitHub
à part, qui ne sert qu'à ça. Comptez cinq minutes.

1. Ouvrez <https://github.com/settings/personal-access-tokens/new>. **Token name** : `factory réveil`. **Expiration** : 1 an.
2. « Repository access » : choisissez « Only select repositories » et cochez **seulement** `factory`.
3. « Repository permissions » : **Actions : Read and write**. Rien d'autre (« Metadata » se coche toute seule).
4. Cliquez sur « Generate token » et copiez la clé.
5. Ouvrez la page des secrets du dépôt `factory` (Settings → Secrets and variables → Actions), cliquez sur
   « New repository secret », nommez-le `FACTORY_WAKE_TOKEN` et collez la clé.
6. Onglet Actions → « Panneau » → « Run workflow ». Cinq minutes plus tard, « Réveil régulier » apparaît dans la liste,
   puis toutes les 5 minutes.
7. Pour que le réveil atteigne un projet, ce projet doit être coché dans la clé `factory runners`
   ([le serveur de dev](serveur-de-dev.md)) ; sinon il n'avance plus qu'à ses propres événements GitHub.

**Ce que la clé peut faire, et ce qu'elle ne peut pas faire.** Elle agit seulement sur l'onglet Actions du dépôt
`factory` : lancer, relancer, arrêter ou effacer les tâches de la factory, et lire leur historique, c'est-à-dire leurs
journaux et les fichiers qu'elles gardent (parmi eux, des copies du travail en cours des agents). Elle ne peut pas
modifier le code ni les demandes, ne voit pas les secrets et ne touche à aucun autre de vos projets. Elle est rangée à part, dans le serveur de discussion, et l'agent avec
qui vous discutez ne la voit jamais. Pour la retirer : ouvrez <https://github.com/settings/personal-access-tokens>,
cliquez sur `factory réveil` puis « Revoke » ; le réveil régulier s'arrête, et vos projets n'avancent plus qu'à leurs
événements GitHub.
Pour l'arrêter aussi côté serveur, supprimez le secret `FACTORY_WAKE_TOKEN` et relancez « Panneau ».
