# Chaque projet garde sa copie des réglages chez lui, sans liste centrale

La factory est publique et ne doit jamais nommer un projet suivi : décidé avec le propriétaire (#905), la copie des réglages de chaque projet est rangée dans ce projet, à part de son code et jamais fusionnée, et la factory ne tient aucune liste centrale des projets ni de leurs copies. Pour rester légère, la copie se fait pendant le passage du lundi qui touche déjà chaque projet, et la vérification de reconstruction pendant la mise à jour du 1er du mois : aucun nouveau passage automatique, rien ne touche aux livraisons.

Choix faits en connaissance de cause :

- Les secrets ne sont jamais copiés, seulement leur nom et l'endroit où les recréer ; la reconstruction ne les touche jamais.
- La reconstruction se lance à la main depuis GitHub, sans nouveau bouton dans le tableau de bord, et n'ajoute que ce qui manque.
