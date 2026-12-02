# Après correction, la relecture est toujours courte, et elle ne repart que sur un problème prouvé

Depuis le 24/11, les constructions prenaient environ trois fois plus de temps, surtout à cause du nombre d'étapes confiées chacune à un agent neuf : sur 13 constructions et corrections de bug mesurées du 28/11 au 02/12, 10 ont eu au moins une nouvelle relecture après correction et 6 en ont eu deux ou trois, chacune relisant tout le changement depuis le début puisque la case « Revues allégées » était décochée. Décidé avec le propriétaire (#678), en remplacement de ce que 0027 disait des revues allégées éteintes (« les trois tours restent complets ») et en revenant en partie sur 0019 :

- Une seule relecture complète par demande, la première. Toute relecture qui repart après une correction ne relit que les corrections et ce qu'elles touchent, que la case « Revues allégées » soit cochée ou non.
- Une nouvelle relecture ne repart que dans deux cas : un problème bloquant prouvé par une commande, ou un risque de sécurité ou de perte de données dont le scénario est expliqué précisément (le seul cas où une correction ratée coûte cher, et il est rare).
- Un écart avec la spec ou une règle écrite non respectée, constatés à la lecture, restent des problèmes bloquants, toujours corrigés puis vérifiés par les tests, mais sans nouvelle relecture : ils sont simples à corriger et leur correction se vérifie facilement.
- 3 tours au plus, comme avant (0027) : n'en garder qu'un seul puis remonter au propriétaire a été écarté, parce qu'il serait dérangé plus souvent alors qu'un tour court coûte désormais peu.
- La règle vaut pour les quatre relectures qui ont des tours (0019). Un changement qui touche à un sujet sensible ou aux ordres de bourse (0023) garde le parcours d'avant, sans rien d'allégé de plus.
- Le moteur et l'effort du rôle « Revue » ne bougent pas. La case « Revues allégées » ne garde que son effet sur l'effort (moyen au plus pour la relecture finale d'une petite demande et pour les relectures après correction).

Risque accepté, celui de 0027 étendu à tous les cas : un défaut du code de départ que la première relecture a manqué n'est plus rattrapé par les relectures suivantes ; il reste les tests, les contrôles automatiques et la review générale.
