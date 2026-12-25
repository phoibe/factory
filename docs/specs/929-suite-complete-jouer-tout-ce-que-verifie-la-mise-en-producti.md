# 929 · Suite complète : jouer tout ce que vérifie la mise en production, navigateurs compris

> Demande [#929](https://github.com/phoibe/factory/issues/929) · 2026-12-24

**En une phrase** : la suite complète d'un projet (celle qui tourne après chaque fusion) joue tout ce que son contrôle de mise en production exige, sur les trois navigateurs (Chromium, WebKit/Safari, Firefox), pour qu'une mise en production ne découvre plus un test qui n'avait jamais tourné.

### Ce que j'ai décidé pour vous

- Les contrôles de chaque PR ne changent pas : les deux navigateurs de plus ne tournent que dans la suite complète, comme vous l'avez choisi.
- La suite complète ne joue WebKit et Firefox que si un fichier d'interface a changé depuis le dernier passage où ils ont été joués au vert ; sinon Chromium seul. Les fichiers d'interface sont ceux que la fiche du projet liste (partie « Fichiers d'interface ») ; sans cette liste, les trois navigateurs tournent toujours.
- Les navigateurs sont installés une seule fois sur le serveur de dev, dans une place partagée par tous ses projets (jamais une copie par projet), pour ne pas remplir le disque.
- Un serveur déjà installé les reçoit au prochain passage de son script d'installation ; le message de la PR vous dit s'il faut le relancer, et comment.
- Sur les machines de GitHub (projets publics), la suite complète installe elle-même ce qui lui manque.
- Ce qui ne peut vraiment pas tourner sur la machine des contrôles (par exemple ce qui demande les identifiants de production) reste possible, mais seulement s'il est écrit dans la fiche du projet ; la carte de « Mise en production » le rappelle. Un navigateur n'est plus jamais une raison valable.
- La vérification de conformité au contrat signale un projet dont la suite complète saute une partie de son contrôle de mise en production sans qu'elle soit écrite dans sa fiche.
- Les demandes ouvertes ailleurs pour le même sujet sont réduites ou fermées en faveur de celle-ci.

### Ce qui change

- Le serveur de dev a les trois navigateurs pour les contrôles.
- Une suite complète ne saute plus un navigateur « parce que la machine ne l'a pas ».
- Une mise en production ne rejoue que ce que la suite complète a déjà joué.
- Durée : rien de plus sur les PR ; la suite complète d'un projet qui teste plusieurs navigateurs prend quelques minutes de plus. La PR donne la mesure (place prise sur le disque, minutes ajoutées).

### Comment vérifier

1. Après la fusion, relancez le script d'installation du serveur de dev si la PR le demande : il annonce l'installation des navigateurs, une seule fois.
2. Sur un projet qui teste plusieurs navigateurs, la suite complète suivante passe sur Chromium, WebKit et Firefox, sans navigateur sauté.
3. Sa mise en production suivante ne bloque plus sur un test que la suite complète n'avait pas joué.
