Method: dual-agent (A: design review · B: detector + browser evidence)

# Critique — review générale #865 (tous les écrans du panneau)

Questions skipped: run autonome de la factory.

## Score
| # | Heuristique | Note | Point clé |
|---|---|---|---|
| 1 | État du système | 3 | « Enregistrer » de Paramètres semble actif quand tout est enregistré |
| 2 | Langage du monde réel | 3 | quelques mots techniques au premier niveau (« Stack technique », « tokens ») |
| 3 | Contrôle | 3 | le menu « Plus » sortait de l'écran sur téléphone (corrigé) |
| 4 | Cohérence | 3 | la Pile n'avait pas les « · » du tableau (corrigé) |
| 5 | Prévention des erreurs | 3 | — |
| 6 | Reconnaissance | 3 | carte de spec : seul le titre ouvre la spec |
| 7 | Souplesse | 2 | peu de raccourcis (choix accepté) |
| 8 | Esthétique et sobriété | 2 | l'en-tête du projet prend environ 460 px sur ordinateur |
| 9 | Retour d'erreur | 3 | — |
| 10 | Aide | n/a | exclue par la règle des textes à l'écran |
| **Total** | | **25/36** | |

## Détecteur (évaluation B)
15 constats distincts, tous expliqués : polices Geist (choix de DESIGN.md), points « en train d'écrire » (convention, coupés en mouvement réduit), barre hachurée des jauges (état prévu), bordure des citations du chat, deux tailles hors échelle (12 px des jauges, prévu ; .9375rem des boutons du haut), « couleurs » qui sont des numéros de demande dans des commentaires, image de la visionneuse sans adresse (jamais affichée ainsi). Aucun défilement de côté ni texte coupé de 320 à 390 px, en clair et en sombre.

## Corrigé dans cette review
- Menu « Plus » sur téléphone : il tient dans l'écran (il défile à l'intérieur), « Se déconnecter » n'est plus coupé par le bas.
- Paramètres à 320 px : « » » de « Mise en production » ne commence plus une ligne.
- Réglages généraux : la flèche ↗ de « Créer la clé de réveil » reste avec son mot.
- Pile des contrôles : les informations d'une ligne sont séparées par « · », comme sur le tableau.
- Le contrôle des largeurs de téléphone repère maintenant un groupe de mots cassé (nombre et unité, « : » en début de ligne).

## Points restants
- Onglet Agent sur ordinateur 1280×800 : la conversation n'a qu'environ 180 px sous l'en-tête (P1, déjà tenté en #829 puis retiré).
- Durées coupées entre nombre et unité sur une carte « Plus long que prévu » à 320 px (« 1 h / 17 ») : la correction touche une vingtaine de tests de texte, laissée pour une demande à part.
- À 320 px, « Nouvelle fonctionnalité » et « Plus » passent sur deux lignes.
- L'alerte du serveur de dev sur un autre projet s'affiche en haut de chaque projet.
- Carte de spec sans bouton discret « Voir la spec ».
- « Enregistrer » de Paramètres actif quand tout est enregistré ; virgule large des montants en police à chasse fixe ; titre « Ce projet » plus petit que les autres pages.
