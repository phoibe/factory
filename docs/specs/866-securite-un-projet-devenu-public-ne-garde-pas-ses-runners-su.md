# 866 · Sécurité : un projet devenu public ne garde pas ses runners sur le serveur de dev

> Demande [#866](https://github.com/phoibe/factory/issues/866) · 2026-12-19
>
> Modifiée par la demande n° [#964](https://github.com/phoibe/factory/issues/964)

**En une phrase** : dès que le contrôle du serveur de dev voit qu'un projet n'est plus privé, la factory retire ses runners du serveur, arrête ce qui y tourne encore pour ce projet et le relance sur les machines GitHub, puis vous prévient une fois.

### Ce que j'ai décidé pour vous
- Si le projet redevient privé, rien ne se réinscrit tout seul : le tableau vous dit de relancer la commande d'installation sur le serveur, comme aujourd'hui.
- La règle rejoint les « Pièges connus », avec un test qui échoue avant la correction et passe après.

### Ce qui change
- **Projet devenu public** : au contrôle suivant (chaque quart d'heure), ses runners (runner du code et runner des clés) sont retirés du serveur de dev, en plus de ses réglages.
- **Tâches en cours** : celles de ce projet qui attendent ou tournent encore sur le serveur sont annulées puis relancées sur les machines GitHub.
- **Alerte** : une seule alerte sur votre téléphone par projet : « Projet devenu public : ses runners ont été retirés du serveur de dev ».
- **Si le retrait échoue** (clé d'accès des runners qui ne couvre plus ce projet, ou refus de GitHub) : le tableau affiche « Projet public avec des runners encore inscrits sur le serveur de dev : retirez-les », avec la marche à suivre, et la factory réessaie à chaque contrôle.

### Comment vérifier
- Un projet privé avec ses runners qui passe public : au contrôle suivant, plus aucun runner de ce projet sur le serveur, ses tâches repartent sur les machines GitHub, une alerte arrive.
- Le même cas quand GitHub refuse le retrait : l'avertissement apparaît sur le tableau, et disparaît une fois les runners retirés.
- Un projet qui redevient privé : aucun runner ne revient seul, le tableau propose la commande d'installation.
