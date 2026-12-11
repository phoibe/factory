# La factory relève elle-même les jauges du forfait, avec la clé d'abonnement qu'elle a déjà, seulement quand un tableau de bord est ouvert

Décidé avec le propriétaire (#651), en revenant en partie sur 0026 : pour alimenter les jauges du haut, la factory pose de temps en temps à Claude une toute petite question, avec le moteur le plus léger, sur une machine GitHub, et note les deux pourcentages et les remises à zéro que Claude renvoie avec chaque réponse. Elle se sert de la clé d'abonnement Claude qu'elle garde déjà pour la discussion en direct : la raison du refus de 0026 (confier une clé du compte à la factory) ne tient plus, et la clé ne quitte pas l'endroit où elle est rangée.

Limite acceptée : ce n'est pas un service promis par Anthropic, mais une information que Claude donne à son propre outil ; elle peut changer sans prévenir, et les jauges gardent alors leur dernier chiffre connu, en gris, avec son âge. Si, au premier essai, Claude ne renvoie pas le pourcentage Fable pour ce compte, la construction s'arrête et le propriétaire est prévenu.

Quand relever : seulement quand un tableau de bord est ouvert (à l'ouverture, toutes les 10 minutes, au retour sur l'onglet), et jamais plus d'un relevé toutes les 10 minutes, quel que soit le nombre d'écrans ouverts ; tableau de bord fermé, rien n'est relevé ni consommé. Un relevé toutes les 30 minutes jour et nuit (environ 340 par semaine) a été écarté : des chiffres toujours frais à l'ouverture ne valaient pas de consommer en permanence.

La page « Consommation » ne change pas : l'étalonnage reste fait sur deux relevés recopiés à la main, car seul le propriétaire sait s'il a utilisé Claude ailleurs entre deux relevés, ce qu'un relevé automatique ne peut pas savoir.

Précision à la construction : la petite question est posée avec Fable, et non avec le moteur le plus léger, car seules les réponses de Fable portent le pourcentage Fable ; une question refusée parce que la semaine Fable est épuisée porte quand même les deux pourcentages et ne consomme rien.
