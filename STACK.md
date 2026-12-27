# Stack technique

## Interface
- **Panneau** — la page web où vous suivez vos projets, sur ordinateur et téléphone
- **HTML, CSS et JavaScript** — langages du panneau, exécutés par le navigateur ; **aucun framework**
- **Hébergement : GitHub Pages** — publie le panneau à chaque mise en ligne

## Moteur / serveur
- **Node.js 22** — fait tourner le moteur de la factory (file d'attente, lancement de l'agent, contrôles, mise en ligne) ; **aucun framework**
- **Hébergement : GitHub Actions** — lance le moteur à chaque nouveauté dans vos projets (message, étape qui change, livraison) et toutes les quelques minutes
- **Serveur de dev : runners GitHub Actions auto-hébergés** — votre machine, derrière Tailscale : les tâches de vos projets privés y tournent (4 runners par projet, 2 pour le code et 2 pour les clés, plus 1 runner de mise en ligne sous un compte à part pour un projet qui a une commande « Déployer », installés par une seule commande, voir le guide « serveur de dev ») quand elle est connectée, sinon sur les machines GitHub en secours (vérifié toutes les 15 minutes)
- **Claude Code 2.1** — l'agent qui pose les questions, rédige les fiches et construit ; il est lancé par les routines Claude Code dans le cloud, ou par GitHub Actions en secours

## Autres services
- **Discussion en direct** — l'onglet « Agent » du panneau
- **Python 3.12** — langage du petit serveur de discussion
- **FastAPI 0.115** — framework qui reçoit vos messages et renvoie la réponse au fil de l'eau
- **Hébergement : Modal** — fait tourner ce serveur seulement quand vous discutez ; il s'endort après 10 minutes sans message
- **Réveil régulier (Modal)** — toutes les 5 minutes, une petite tâche à part réveille la factory, qui passe le gardien sur vos projets ; elle a sa propre clé, qui ne sert qu'à lancer les tâches de la factory
- **Alertes téléphone : ntfy** — vous prévient quand une demande attend votre réponse

## Données
- **Pas de base de données classique** : tout est stocké dans GitHub.
- **Demandes GitHub et leurs étiquettes** — vos demandes, leurs échanges et l'étape où elles en sont
- **Branches dédiées** — les conversations de la discussion, les images collées, les captures avant/après et l'état du serveur de dev, et le dernier relevé automatique des jauges du haut
- **Navigateur** — votre jeton GitHub est gardé dans le navigateur du panneau et ne le quitte jamais ; la discussion en direct transmet à son serveur seulement un second jeton, limité à la lecture, sans qu'il soit conservé

## Bibliothèques
### Pour faire tourner le logiciel
- **httpx 0.28** — permet au serveur de discussion de lire GitHub
- **Modal 1.6** — met en ligne le serveur de discussion ; il est installé avec toutes ses briques dans des versions figées et vérifiées, avant que les clés arrivent
- **QR Code Generator** (copie intégrée au panneau, version non indiquée) — dessine le code à scanner pour ouvrir le panneau sur votre téléphone
- **Geist** (police, copie intégrée au panneau, version non indiquée) — les caractères du panneau
- **TweetNaCl 1.0** (copie intégrée au panneau, version 1.0.3) — chiffre la clé de la discussion avant de la ranger dans les secrets de GitHub
- Le moteur et le panneau n'utilisent aucune autre bibliothèque : seulement ce que Node.js et le navigateur fournissent.
### Pour la fabrication et les tests
- **Playwright 1.56** — pilote un vrai navigateur pour rejouer les parcours du panneau et prendre les captures
- **axe-core 4.10** — vérifie l'accessibilité de base du panneau
- Les tests du moteur utilisent ceux intégrés à Node.js et à Python, sans bibliothèque.

## Services nécessaires
- **GitHub** — garde le code, les demandes et les données, fait tourner le moteur et publie le panneau. Gratuit, compte nécessaire. Le dépôt factory est public : GitHub Actions y est illimité, et GitHub Pages accepte un site de 1 Go et environ 100 Go de trafic par mois.
- **Claude (abonnement)** — fait travailler l'agent et répond dans la discussion. Payant, compte nécessaire. Le nombre de lancements de l'agent par jour dépend de votre abonnement. Il donne aussi les pourcentages des deux jauges du haut : une toute petite question lui est posée depuis une machine GitHub, au plus une fois toutes les 10 minutes et seulement quand un tableau de bord est ouvert.
- **Modal** — héberge le serveur de discussion en direct et le réveil régulier (quelques secondes de machine toutes les 5 minutes). Gratuit, compte nécessaire. Gratuit jusqu'à 30 $ d'usage par mois. Une mise en ligne peut y réussir alors que plus rien n'y tourne (vu fin décembre 2026) : « Panneau » appelle donc vraiment le serveur, et devient rouge s'il ne répond pas.
- **ntfy** — envoie les alertes sur votre téléphone. Gratuit, sans compte. Le service public limite le nombre de messages par jour (limite à vérifier), très au-dessus de l'usage de la factory.

## Mise en production
- **Automatique** — chaque merge sur la branche principale publie le panneau sur GitHub Pages (`.github/workflows/pages.yml`), tous ses fichiers marqués du numéro de cette publication ; vos projets reçoivent la nouvelle version quand la version stable avance
- **Retour arrière** : la factory annule d'elle-même une livraison qui casse le site en ligne
