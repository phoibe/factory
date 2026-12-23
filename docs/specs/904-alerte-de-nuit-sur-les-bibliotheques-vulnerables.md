# 904 · Alerte de nuit sur les bibliothèques vulnérables

> Demande [#904](https://github.com/phoibe/factory/issues/904) · 2026-12-23

**En une phrase** : chaque nuit, la factory vérifie les bibliothèques de tous les projets suivis grâce aux alertes gratuites de GitHub, et ouvre une seule demande « Sécurité : … » par projet touché par une faille élevée ou critique, sans plus jamais bloquer une carte en cours.

### Décisions
- La demande ouverte arrive dans « Idées à trier », son titre commence par « Sécurité : », et elle ne démarre qu'au bouton « Garder ».
- Une seule demande par projet, qui regroupe toutes ses failles ; tant qu'elle attend, elle est complétée au lieu d'en ouvrir une autre.
- Une demande que vous avez jetée n'est pas rouverte pour la même faille ; une faille nouvelle, si.
- Seules comptent les bibliothèques réellement livrées dans l'appli, pas les outils qui servent seulement à la construire.
- La vérification tourne une fois par nuit, pour tous les projets suivis, sans prendre la place d'une carte ni rien bloquer.
- Si GitHub ne répond pas cette nuit-là, rien n'est ouvert ni fermé : la nuit suivante reprend.

### Ce qui change
- Les contrôles d'une modification ne cherchent plus les bibliothèques vulnérables : une faille publiée un matin ne fait plus passer au rouge les cartes en cours, et les contrôles vont un peu plus vite.
- Les alertes de GitHub sur les bibliothèques vulnérables sont activées sur chaque projet suivi (gratuit, sans compte ni service en plus), quel que soit son langage : la factory les allume si sa clé le peut, sinon le propriétaire les allume une fois pour tous ses projets (la clé ne reçoit pas le droit d'écriture « Administration », qui lui permettrait de supprimer un projet).
- Chaque nuit, la factory lit ces alertes et, pour une faille élevée ou critique, ouvre (ou complète) la demande « Sécurité : … » du projet, qui dit quelles bibliothèques sont touchées et quelle version les corrige.

### Comment vérifier
- Une modification dont une bibliothèque a une faille connue passe ses contrôles au vert.
- Sur un projet qui a une faille élevée dans une bibliothèque livrée, une demande « Sécurité : … » apparaît dans « Idées à trier » le lendemain matin ; une seule, même avec plusieurs failles.
- Une faille seulement faible ou moyenne, ou dans un outil de construction, n'ouvre rien.
- Après avoir jeté la demande, la nuit suivante ne la rouvre pas pour la même faille.
