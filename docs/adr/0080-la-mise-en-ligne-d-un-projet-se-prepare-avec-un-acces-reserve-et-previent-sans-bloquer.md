# La mise en ligne d'un projet se prépare avec un accès réservé, et prévient sans bloquer

Décidé avec le propriétaire (#962) : l'ajout d'un projet prépare aussi ses clés de mise en ligne et son serveur de production. L'accès personnel du propriétaire à ce serveur ne sert qu'une fois, depuis son ordinateur et après son « oui », à ajouter l'accès réservé au projet ; tout le reste passe par cet accès limité, et ce qui demande les droits d'administrateur lui est donné en commande à coller.

- **Tout faire avec l'accès du propriétaire** a été écarté : moins d'étapes, mais une erreur dans un projet pourrait toucher tout le serveur.
- **Bloquer le bouton « Mise en production »** tant que la préparation n'est pas finie a été écarté : un contrôle en panne pourrait retenir une correction urgente. La préparation dit « pas encore prêt » et ce qui manque ; l'essai du déploiement reste le garde-fou juste avant la mise en ligne.
- **Les clés déjà en place** ne sont pas déplacées : des neuves sont créées sous le compte de mise en ligne du projet, et les anciennes ne sont supprimées qu'après un essai réussi et le « oui » du propriétaire.
