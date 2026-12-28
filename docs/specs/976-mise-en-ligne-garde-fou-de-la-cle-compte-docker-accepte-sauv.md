# 976 · Mise en ligne : garde-fou de la clé, compte Docker accepté, sauvegarde et empreinte

> Demande [#976](https://github.com/phoibe/factory/issues/976) · 2026-12-28

**En une phrase** : sur le serveur de production, la clé de mise en ligne d'un projet ne pourra plus que livrer ce projet, à travers un garde-fou, et un compte qui a accès à Docker sera alors accepté.

### Ce que j'ai décidé pour vous
- **Contrôle du compte** : derrière le garde-fou, la clé du projet ne peut plus poser de question au serveur. Le contrôle « pas administrateur » se fera donc avec votre propre accès, juste avant d'ajouter la clé, après votre « oui ».
- **Ce que chaque projet décrit en plus** : son dépôt de production et le fichier qui dit la version en service. Le garde-fou n'autorise que ces deux-là. S'ils manquent, rien n'est ajouté et le script dit « pas encore prêt ».
- **Garde-fou déjà présent** : il est retrouvé d'après les accès du compte de production, puis le projet est ajouté à sa liste. Si le script ne reconnaît pas sa forme, il n'y touche pas : il vous montre quoi ajouter et dit « pas encore prêt ».
- **Clé déjà posée avec l'ancien accès libre** : relancer la commande la remplace par la ligne avec garde-fou. Elle n'est jamais gardée en double.
- **Ce que le garde-fou refuse au projet** : si la préparation propre au projet demande davantage (créer son dépôt de production, par exemple), elle vous donne la commande à coller au lieu de la lancer avec sa clé.
- **Anciennes clés** : leur retrait du serveur de production ne peut plus passer par la clé du projet. Il se fait avec votre accès, toujours après l'essai réussi et votre « oui ».
- **Serveur que votre ordinateur ne connaît pas encore** : le script vous donne la commande à lancer sur le serveur lui-même pour lire son empreinte, et n'ajoute rien tant qu'elle ne correspond pas.
- **Projets déjà prévenus** : ceux qui se mettent en ligne sur un serveur reçoivent une nouvelle demande avec la consigne corrigée.
- J'ai ajouté au glossaire : « Garde-fou de mise en ligne » ; décision notée : la clé passe par un garde-fou, et Docker n'est accepté qu'à cette condition.

### Ce qui change
1. **Garde-fou** : la clé permet seulement d'envoyer et de lire le code du projet, et de lire la version en service. Tout le reste est refusé, y compris ouvrir une session. S'il n'y a pas encore de garde-fou sur le serveur, la préparation en installe un.
2. **Docker** : un compte de production qui a accès à Docker est accepté derrière le garde-fou, et l'écran vous le dit avant que la clé soit ajoutée. Sans garde-fou, il est refusé. L'administrateur (`root`, `sudo`) et les autres groupes d'administration restent toujours refusés.
3. **Empreinte** : elle est lue sur le serveur de production lui-même, puis comparée à celle qui a répondu à distance. Une différence arrête tout.
4. **Sauvegarde** : avant de modifier un fichier du serveur de production, une copie datée est faite à côté. Si la copie échoue, rien n'est modifié. La même règle est demandée à la préparation propre à chaque projet.
5. **Arrêt d'urgence** : la demande envoyée aux projets précise qu'il doit agir sur le compte de mise en ligne, celui qui déploie vraiment.

### Comment vérifier
- Compte avec Docker : accepté derrière le garde-fou, refusé sans.
- Compte `root`, `sudo` ou d'un autre groupe d'administration : refusé, rien n'est ajouté.
- Avec la clé du projet, ouvrir une session, lancer une autre commande ou viser le dépôt d'un autre projet : refusé.
- Envoyer le code du projet et lire sa version en service : accepté.
- Empreinte différente de celle lue sur le serveur : tout s'arrête, rien n'est ajouté.
- Après une modification, la copie datée contient l'ancien contenu. Relancer la commande n'ajoute rien en double.
- Mes tests utiliseront de faux serveurs : le premier vrai essai se fera avec vous, sur un de vos projets.

Ajoute : le garde-fou de la clé de mise en ligne, et la description du dépôt et de la version en service dans les réglages du projet · Retire : la session libre donnée à cette clé · Durée d'une traversée : inchangée.
