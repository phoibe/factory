# 859 · Mise en production : ne pas rejouer les tests déjà verts sur la même version

> Demande [#859](https://github.com/phoibe/factory/issues/859) · 2026-12-17

**En une phrase** : quand la factory a déjà une suite complète verte sur la version exacte qu'elle met en production, la commande de déploiement du projet ne rejoue plus ses tests, et la carte dit pourquoi les tests ont été rejoués ou non.

### Ce que j'ai décidé pour vous

- Le projet que vous citez passe en premier ; les autres projets concernés reçoivent ensuite une demande « Se conformer au contrat », ouverte par la factory.
- L'inventaire des projets qui rejouent leurs tests au déploiement, et la vérification qu'il n'y a pas d'autre cause de lenteur, sont faits pendant la construction et écrits dans la PR.
- Le raccourci réutilise ce que la factory sait déjà (la suite complète verte qu'elle note dans le projet), sans nouveau mécanisme d'enregistrement.

### Ce qui change

- Au clic sur « Mise en production », la factory transmet à la commande de déploiement du projet une information du type « suite complète verte sur la version abc1234 ».
- Le script de déploiement ne saute ses tests que si les quatre conditions sont réunies : même version exacte, dossier propre, suite complète verte (ni partielle, ni d'une autre version), code déployé identique au code testé. Sinon, il les rejoue comme aujourd'hui.
- Lancé à la main sur un ordinateur, sans cette information, le script rejoue toujours ses tests.
- Pas de date limite : une suite verte reste valable pour la même version, même lancée la veille.
- Sur la carte de mise en production et dans le journal du déploiement :
  - raccourci utilisé : « Tests déjà verts sur cette version (abc1234), non rejoués » ;
  - sinon, la raison : « dernière suite verte sur une autre version », « aucune suite verte » ou « la dernière suite était rouge » (et « dossier modifié » quand c'est le cas).

### Comment vérifier

- Mettre en production une version dont la suite complète est déjà verte : la carte affiche « Tests déjà verts sur cette version, non rejoués », et la mise en production dure environ 20 min de moins.
- Mettre en production une version différente de la dernière suite verte : les tests sont rejoués et la carte en donne la raison.
- Tests automatiques : « raccourci utilisé », et « raccourci refusé » pour une autre version, un dossier modifié, et l'absence de suite verte.
