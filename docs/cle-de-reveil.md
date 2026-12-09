# La clé de réveil

La factory se réveille d'elle-même toutes les 5 minutes pour relancer une étape restée figée. Ce réveil part du serveur
de discussion (Modal) et a besoin d'une petite clé GitHub à part, qui ne sert qu'à ça. Comptez cinq minutes.

1. Ouvrez <https://github.com/settings/personal-access-tokens/new>. **Token name** : `factory réveil`. **Expiration** : 1 an.
2. « Repository access » : choisissez « Only select repositories » et cochez **seulement** `factory`.
3. « Repository permissions » : **Actions : Read and write**. Rien d'autre (« Metadata » se coche toute seule).
4. Cliquez sur « Generate token » et copiez la clé.
5. Ouvrez la page des secrets du dépôt `factory` (Settings → Secrets and variables → Actions), cliquez sur
   « New repository secret », nommez-le `FACTORY_WAKE_TOKEN` et collez la clé.
6. Onglet Actions → « Panneau » → « Run workflow ». Cinq minutes plus tard, « Réveil régulier » apparaît dans la liste,
   puis toutes les 5 minutes.
7. Pour que le réveil atteigne un projet, ce projet doit être coché dans la clé `factory runners`
   ([le serveur de dev](serveur-de-dev.md)) ; sinon il garde ses deux autres réveils.

**Ce que la clé peut faire, et ce qu'elle ne peut pas faire.** Elle ne sert qu'à lancer et relancer les tâches de la
factory elle-même et à lire leur historique (onglet Actions du dépôt `factory`). Elle ne peut ni lire ni modifier le
code, les demandes ou les secrets, ni toucher à un autre de vos projets. Elle est rangée à part, dans le serveur de discussion, et l'agent avec
qui vous discutez ne la voit jamais. Pour la retirer : ouvrez <https://github.com/settings/personal-access-tokens>,
cliquez sur `factory réveil` puis « Revoke » ; le réveil régulier s'arrête, et la factory garde ses deux autres réveils.
Pour l'arrêter aussi côté serveur, supprimez le secret `FACTORY_WAKE_TOKEN` et relancez « Panneau ».
