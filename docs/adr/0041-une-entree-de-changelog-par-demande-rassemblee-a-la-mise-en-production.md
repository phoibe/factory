# Une entrée de CHANGELOG par demande, rassemblée à la mise en production

Sur Pulsar Wheel, 13 modifications fusionnées le même jour ont demandé 33 suites de tests : toutes écrivaient dans la section « Non publié » du même CHANGELOG, donc chaque fusion mettait les autres en conflit. Décidé avec le propriétaire (#701) : dans un projet au CHANGELOG versionné, chaque demande écrit son entrée dans un fichier à elle, et la factory rassemble ces fichiers dans la section de la version à la mise en production avec numéro de version, puis les retire. Contrepartie acceptée : entre deux versions, les nouveautés à venir se lisent dans ces fichiers et non plus dans le CHANGELOG.

Choix faits en connaissance de cause :

- Le passage est automatique pour tout projet au CHANGELOG versionné ; n'activer que les projets où le dossier existe déjà a été écarté (il aurait fallu le créer à la main dans chacun).
- Les entrées sont regroupées sous les mêmes sous-titres, dans l'ordre des numéros de demande ; les coller les unes après les autres aurait répété chaque sous-titre autant de fois qu'il y a de modifications.
- Les règles propres à un projet passent avant celles de la factory : Pulsar Wheel et Novae ne changent qu'une fois leurs règles alignées, par une demande de suivi dans chacun.
