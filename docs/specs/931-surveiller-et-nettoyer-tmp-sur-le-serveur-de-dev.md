# 931 · Surveiller et nettoyer /tmp sur le serveur de dev

> Demande [#931](https://github.com/phoibe/factory/issues/931) · 2026-12-25

**En une phrase** : le serveur de dev surveille aussi `/tmp`, y fait le ménage des vieux restes de tests des runners, et chaque passage de contrôles range ses fichiers temporaires dans un dossier à lui, effacé à la fin.

### Ce que j'ai décidé pour vous
- Un `/tmp` rempli par autre chose que les runners (vos propres programmes, par exemple) donne l'alerte, mais le ménage n'y touche jamais.
- Si le serveur n'a pas de `/tmp` séparé (même disque que les runners), le relevé n'envoie qu'un chiffre et dit « disque ».
- Tant que vous n'avez pas accepté la nouvelle liste, le ménage continue sur l'ancienne, et `/tmp` n'est que surveillé.
- 24 h dans tous les cas, même quand `/tmp` est presque plein (votre réponse à la question 2).
- Le dossier temporaire de chaque passage de contrôles est fait dans cette même demande (votre réponse à la question 1).

### Ce qui change
1. **Le relevé de place** regarde le disque des runners et `/tmp`, et envoie le plus bas des deux, dans la même variable qu'aujourd'hui : même alerte sous 15 %, même bandeau, même passage en secours GitHub sous 5 %. Le message dit lequel est bas (« /tmp » ou « disque »).
2. **Le ménage automatique** (la nuit, et dès que la place passe sous 15 %) enlève aussi, dans `/tmp`, les restes de tests qui appartiennent au compte du code ou au compte des clés, qui datent de plus de 24 h et qu'aucun programme n'a ouverts. La liste est fermée : `playwright_*`, `playwright-artifacts-*`, `pytest-of-*/pytest-*`, `pip-*`, `tmp*`. Rien d'autre dans `/tmp` n'est touché.
3. **Nouvel accord** : cette liste a un nouveau numéro de version. À la prochaine relance de la commande d'installation sur le serveur, le passage à blanc montre ces nouveaux endroits marqués « (nouveau) », avec la place qu'ils libéreraient, et vous demande « oui » comme la première fois.
4. **Chaque passage de contrôles** lancé sur le serveur écrit ses fichiers temporaires dans un dossier à lui, sur le disque des runners (plus dans `/tmp`), effacé à la fin du passage, réussi ou non. Cela vaut pour tous les projets du serveur.
5. Le guide du serveur de dev dit tout cela.

Ajoute : `/tmp` au relevé et au ménage, qui existent déjà, et un dossier temporaire par passage. Retire : aucun mécanisme. Durée d'une traversée : inchangée, sauf des suites qui n'échouent plus pour rien.

### Comment vérifier
- Après la mise à jour, relancez la commande d'installation sur le serveur : le passage à blanc liste les restes de `/tmp` marqués « (nouveau) » et la place gagnée ; répondez « oui ».
- Le lendemain, `/tmp` est redescendu, et le tableau de bord montre la place libre la plus basse des deux.
- Si `/tmp` repasse sous 15 %, l'alerte dit « /tmp ».
