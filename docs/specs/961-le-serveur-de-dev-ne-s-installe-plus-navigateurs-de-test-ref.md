# 961 · Le serveur de dev ne s'installe plus : navigateurs de test refusés sur Ubuntu 26.04

> Demande [#961](https://github.com/phoibe/factory/issues/961) · 2026-12-28

**En une phrase** : la commande d'installation du serveur de dev installe à nouveau les trois navigateurs de test sur Ubuntu 26.04, et un souci avec ces navigateurs n'empêche plus jamais l'installation des runners.

### Ce que j'ai décidé pour vous

- **Une version plus récente de l'outil de test, plutôt qu'un repli.** J'ai regardé dans la dernière version stable de Playwright (1.66.1) : elle prévoit Ubuntu 26.04 pour Chromium, WebKit et Firefox. La commande passe à cette version.
- **Votre serveur se rattrape seul.** Comme l'étape y est marquée « faite » à la main, la commande n'en tiendra plus compte : elle refera l'étape à la prochaine relance, puis effacera l'ancien marqueur une fois l'étape réussie.
- **Un seul arrêt reste possible à cette étape** : s'il manque un outil sans lequel les runners ne peuvent pas marcher (Git ou Node.js, par exemple). La commande dit alors lequel.

### Ce qui change

1. Sur Ubuntu 26.04, la commande installe Chromium, WebKit et Firefox, avec ce dont ils ont besoin sur le serveur.
2. Si l'installation des navigateurs échoue, la commande l'affiche clairement, dit que les runners s'installent quand même et que l'étape sera retentée à la prochaine relance, puis continue. Elle n'annonce pas que les navigateurs sont installés et ne marque pas l'étape comme faite.
3. Une fois l'étape réussie, les relances suivantes ne la refont pas, comme aujourd'hui.

**Hors de cette demande** : chaque projet joue ses tests avec sa propre version de Playwright. Un projet resté sur une version trop ancienne pour Ubuntu 26.04 (la 1.56.1, par exemple) devra la mettre à jour pour jouer sa « Suite complète » sur ce serveur.

### Comment vérifier

- Relancez la commande d'installation sur votre serveur, sans toucher au marqueur : les trois navigateurs s'installent, puis les runners.
- Relancez-la une seconde fois : elle dit que les logiciels sont déjà installés.
- Les tests automatiques simulent un échec des navigateurs et vérifient que les runners sont installés, que le message s'affiche et que l'étape est retentée ensuite. L'essai sur un vrai Ubuntu 26.04 ne peut se faire que sur votre serveur.

**Ajoute** : rien de nouveau, seulement un échec qui ne bloque plus · **Retire** : l'arrêt de toute l'installation et le contournement à la main · **Durée d'une traversée** : aucun effet.
