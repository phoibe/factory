# 689 · Cartes « Terminé » moins hautes

> Demande [#689](https://github.com/phoibe/factory/issues/689) · 2026-12-02

**En une phrase** : la carte « Mise en production » repliée devient plus compacte (quatre lignes au lieu de cinq, sans vide inutile), et toutes les cartes « Terminé » prennent cette nouvelle hauteur commune, environ un quart plus basse qu'aujourd'hui.

### Ce que j'ai décidé pour vous
- Rien n'est retiré ni rapetissé : mêmes textes, même taille de lettres, mêmes couleurs. Seuls une ligne et du vide disparaissent.
- Les lignes de la carte « Mise en production » sont espacées régulièrement, comme celles des autres cartes : plus de grand blanc autour de « N modifications » et de « Voir le site en ligne ».
- La version reste en gris, à droite de « N modifications », séparée par un point : « ▸ 9 modifications · Version 0.19.0 ». Seul « 9 modifications » se souligne au survol ; la ligne entière déplie la liste.
- Si la version est trop longue pour tenir sur cette ligne (carte étroite), elle passe à la ligne au lieu d'être coupée.
- Une mise en production sans numéro de version affiche seulement « ▸ 9 modifications » ; une mise en production sans liste de modifications garde « Version 0.19.0 » seule sur sa ligne.
- Le lien « Voir la correction » des cartes rouges est resserré de la même façon que « Voir le site en ligne ».
- « N modifications » et « Voir le site en ligne » restent faciles à toucher au doigt sur téléphone, sans risque de toucher l'un à la place de l'autre.
- La hauteur commune reste réservée même quand aucune carte « Mise en production » n'est affichée.
- Une carte rouge avec une longue explication peut dépasser : toutes les cartes prennent alors sa hauteur, comme aujourd'hui.
- Rien d'autre ne change : titre coupé après deux lignes avec « … », carte dépliée qui grandit seule, même règle sur téléphone, carte d'une mise en production en cours, autres sections du tableau.

### Ce qui change
- Carte « Mise en production » en ligne, repliée : quatre lignes au lieu de cinq (titre ; « En ligne ✅ » et l'heure ; « ▸ N modifications · Version X » ; « Voir le site en ligne »).
- Toutes les cartes « Terminé » ont toujours la même hauteur, mais c'est maintenant celle de cette carte plus compacte : environ un quart de moins qu'aujourd'hui. Une fonctionnalité terminée a donc nettement moins de vide en bas.
- Carte dépliée : la ligne « ▾ N modifications · Version X » reste en place, la liste s'ouvre dessous, puis « Voir le site en ligne ».

### Comment vérifier
1. Ouvrez le tableau d'un projet qui a une mise en production réussie : dans « Terminé », sa carte montre quatre lignes, avec la version sur la même ligne que « N modifications ».
2. Les lignes de cette carte sont espacées régulièrement, sans grand blanc, et le bas de la carte n'est pas collé au dernier lien : l'ensemble reste agréable à l'œil.
3. Toutes les cartes « Terminé » ont la même hauteur, d'une rangée à l'autre, et elles sont visiblement moins hautes qu'avant.
4. Cliquez sur « N modifications » : seule cette carte grandit, la version reste sur sa ligne ; cliquez à nouveau, elle reprend sa taille.
5. Sur téléphone : même chose, et « N modifications » comme « Voir le site en ligne » se touchent facilement au doigt, chacun sans déclencher l'autre.
