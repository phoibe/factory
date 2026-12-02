# Passe design et captures proportionnées à ce qui change : plus de balayage de tous les écrans

Le bug d'affichage YoLiveSound #200 (une étiquette qui déborde) a produit 25 captures avant, 25 après et une critique design complète. Décidé avec le propriétaire (#679), en revenant sur un point de 0038 (« la passe design et les captures avant/après ne sont pas allégées ») : une petite retouche (bug d'affichage ou changement limité d'un écran existant) suit le design validé sans critique design, et les captures ne portent plus que sur les écrans touchés par la demande, pour toutes les demandes, y compris un nouvel écran ou une refonte. Risque accepté : un écran abîmé par ricochet, que la demande ne visait pas, n'est plus repéré par les captures ; il reste couvert par les tests rejoués à chaque livraison et par la review générale, qui garde son passage sur tous les écrans.

Choix faits en connaissance de cause :

- Garder le balayage complet pour les nouveaux écrans et les refontes a été écarté : c'est lui qui coûte le plus de temps.
- Un nouveau bloc important sur un écran existant (une fenêtre, un panneau, un formulaire) garde la critique design, limitée à cet écran : c'est là que les défauts de design apparaissent le plus.
- Un élément commun à plusieurs écrans est capturé sur 3 écrans au plus, les plus représentatifs ; les autres sont cités en une ligne, pour que le propriétaire puisse les réclamer.
- Toujours deux tailles de capture, jamais trois : téléphone, plus tablette ou ordinateur selon ce que dit la fiche produit du projet, sans nouveau réglage.
- La review générale et le bouton « Amélioration UI » ne changent pas, et les modèles et l'effort par rôle restent ceux des réglages (0012, 0028).
