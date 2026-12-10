# Critique design — Réglages généraux (Modèles) et Consommation (#788)

Deux évaluations indépendantes (A : revue design ; B : détecteur + navigateur, 320 à 1280 px, clair et sombre).

**Score : 28/40** (visibilité 3, langage 2, contrôle 3, cohérence 3, prévention 3, reconnaissance 3, flexibilité 3, minimalisme 2, erreurs 3, aide 3).

## Points forts
- Deux rôles qui se lisent pareil dans les réglages et dans la consommation (Réfléchir / Exécuter, Petites / Grosses).
- Aucun défilement de côté de la page de 320 à 390 px ; axe-core : 0 violation ; ordre de focus logique.

## À corriger
1. [P1] Paragraphe explicatif sous les deux rôles (`.models-note`) : contraire à la règle « Textes à l'écran », lignes trop longues (≈ 94 caractères). Retirer, et retirer l'exigence de DESIGN.md.
2. [P1] Consommation sur téléphone 320–360 px : la colonne « Total » est cachée sous le fondu (première colonne trop large : 10,5em). Réduire la première colonne, vérifier « 12 $ » lisible à 320 px, ajouter 320 et 360 px au parcours.
3. [P2] Noms des tâches peu clairs : « questions et fiche (avant ce changement) », « review générale » sous les deux rôles, « chasse », « UI ».
4. [P2] Aides des rôles longues et jargonneuses (3 lignes sur téléphone) : une ligne courte.
5. [P2] Lignes de détail invisibles en sombre (`--surface-2` ≈ 1,06:1 contre le fond).
6. [P3] « 0 % » de semaine Fable sur une ligne qui n'a jamais utilisé Fable : case vide ou « — ».
7. [P3] Carte dans une carte (`.usage-quality .usage-empty`).

Questions skipped: run autonome de la factory

## Recritique (une évaluation, après corrections)
**Score : 32/40.** Les deux P1 sont réglés (paragraphe retiré ; « Total » lisible de 320 à 390 px). Aucune régression (pas de défilement de côté, aucun texte coupé, axe : 0 violation). Reste corrigé ensuite : libellé trop long « relecture générale, améliorations de l'interface et recherche d'erreurs répétées » → « relecture générale et retouches ».
