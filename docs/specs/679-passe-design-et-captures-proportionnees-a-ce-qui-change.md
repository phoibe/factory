# 679 · Passe design et captures proportionnées à ce qui change

> Demande [#679](https://github.com/phoibe/factory/issues/679) · 2026-12-02

**En une phrase** : la critique design et les captures avant/après sont proportionnées à ce que la demande change : pas de critique pour une petite retouche, et seulement les écrans touchés en captures.

### Ce que j'ai décidé pour vous

- Sans critique design, la modification n'a ni score design ni partie « Design » dans son résumé.
- L'agent écrit dans son message de fin, en une ligne, comment il a classé la demande (« Petite retouche : pas de critique design » ou « Critique design faite sur l'écran … »), pour que vous puissiez le contester.
- Le thème sombre reste capturé seulement s'il existe et diffère du thème clair, comme aujourd'hui.
- Les retouches que vous demandez sur les captures ou en recette suivent la même règle : seuls les écrans touchés par la retouche sont recapturés.
- Quand rien n'a changé d'apparence, le message dit « J'ai comparé les écrans touchés par la demande » au lieu de « tous les écrans ».
- La review générale et le bouton « Amélioration UI » ne changent pas : ils portent toujours sur tous les écrans.
- Le modèle et l'effort de chaque rôle restent ceux de vos réglages.
- Rien ne change dans le tableau de bord : aucun nouveau réglage, aucun nouveau bouton. La règle s'applique toute seule, sur tous vos projets.

### Parcours

**1. Vous demandez un bug d'affichage ou une petite retouche** (exemple : une étiquette qui déborde)

1. L'agent classe la demande en « petite retouche » dès sa première lecture.
2. Il corrige en suivant le design validé du projet. Aucune critique design n'est lancée.
3. Il capture seulement l'écran touché, avant et après, en 2 tailles, plus le thème sombre s'il existe et diffère du clair.
4. Vous recevez les captures à valider comme aujourd'hui, mais seulement celles de cet écran. Le résumé de la modification n'a pas de partie « Design », et le message de fin n'a pas de ligne « Score design ».

**2. Vous demandez un nouvel écran, une refonte, ou un nouveau bloc important sur un écran existant**

1. L'agent classe la demande « avec critique design ».
2. La critique design complète a lieu comme aujourd'hui, avec ses corrections, son score et sa partie « Design » dans le résumé. Pour un nouveau bloc important, elle ne porte que sur l'écran qui le reçoit.
3. Les captures portent seulement sur les écrans touchés par la demande, en 2 tailles et dans le thème sombre s'il existe : il n'y a plus de balayage de tous les écrans.

**3. Vous demandez une retouche sur les captures ou en recette**

L'agent recapture seulement les écrans touchés par cette retouche, pas ceux déjà montrés qui n'ont pas bougé.

### Règles et cas limites

**Petite retouche ou non (qui a une critique design)**

- **Sans critique design** : tous les bugs d'affichage, et les retouches d'un écran existant (un texte, une couleur, un espacement, un élément déplacé, agrandi ou retiré). La correction suit simplement le design validé.
- **Avec la critique design complète** : un nouvel écran, la refonte d'un écran, et l'ajout d'un nouveau bloc important sur un écran existant (une fenêtre, un panneau, un formulaire). Dans ce dernier cas, la critique ne porte que sur cet écran.
- C'est l'agent qui classe. Si vous n'êtes pas d'accord, vous l'écrivez dans la demande (« fais quand même la critique design », « c'est une simple retouche ») et il suit votre avis.
- Le verrou qui refuse aujourd'hui une modification d'interface sans critique design ne la réclame plus pour une petite retouche. Il la réclame toujours dans les autres cas.

**Quels écrans sont capturés**

- Seulement les écrans touchés par la demande, pour toutes les demandes, y compris un nouvel écran ou une refonte.
- **Élément commun à plusieurs écrans** (l'en-tête, le menu, un bouton ou une étiquette présents partout) : au plus 3 écrans sont capturés, les plus représentatifs. Les autres sont cités en une ligne sous les captures : « Même élément aussi présent sur : … ». Vous pouvez les réclamer en répondant sur les captures.
- Comme aujourd'hui, un écran capturé qui n'a pas changé d'apparence ne vous est pas montré.
- **Ce que l'on perd, et que vous avez accepté** : un écran abîmé par ricochet, que la demande ne devait pas toucher, n'est plus repéré par les captures. Il l'est encore par les tests rejoués à chaque livraison, et par la review générale, qui garde son passage sur tous les écrans.

**Tailles des captures**

- Toujours 2 tailles, jamais 3.
- La première est toujours le téléphone.
- La deuxième dépend de la fiche produit du projet : si elle dit que l'appli sert surtout sur tablette, c'est la tablette (taille nouvelle, à créer) ; sinon c'est l'ordinateur, comme aujourd'hui.
- Si la fiche produit ne dit rien des appareils, ou si le projet n'a pas de fiche produit : téléphone et ordinateur.
- Les captures en taille tablette portent la mention « tablette » dans leur titre, comme « téléphone » et « ordinateur » aujourd'hui.

**Thème sombre**

- Capturé seulement s'il existe et diffère du thème clair, sur les mêmes écrans touchés et dans les mêmes 2 tailles.

### Hors périmètre

- La review générale et le bouton « Amélioration UI » : ils gardent leur critique et leur passage sur tous les écrans.
- Les modèles et l'effort de chaque rôle.
- Le contenu de la critique design quand elle a lieu (ce qu'elle juge, comment elle note).
- Les cadres rouges et la présentation des images avant/après.
- Tout nouveau réglage dans le tableau de bord (par exemple choisir soi-même les tailles de capture d'un projet).
- Les tests, la relecture du code et les contrôles automatiques : ils ne changent pas.

### Critères d'acceptation

Vous pourrez les vérifier sur les prochaines demandes de vos projets :

1. Sur un bug d'affichage ou une petite retouche d'un écran (comme l'étiquette de batterie de YoLiveSound) : le résumé de la modification n'a pas de partie « Design », le message de fin n'a pas de ligne « Score design » et dit « Petite retouche : pas de critique design ».
2. Sur cette même demande : les captures montrent seulement l'écran touché, en 2 tailles, plus le thème sombre s'il existe. Soit 2 à 4 images avant/après, au lieu de 25.
3. Sur une demande qui touche un élément présent partout (un en-tête, un menu) : au plus 3 écrans sont capturés, et une ligne sous les captures dit « Même élément aussi présent sur : … ».
4. Sur un nouvel écran ou une refonte : la partie « Design » et la ligne « Score design » sont là comme aujourd'hui, et les captures ne montrent que les écrans touchés.
5. Sur un projet dont la fiche produit dit qu'il sert surtout sur tablette : les captures sont en téléphone et tablette. Sur les autres projets : téléphone et ordinateur.
6. Si vous écrivez dans une demande « fais quand même la critique design » sur une petite retouche, la critique a lieu et le score apparaît.
7. Si vous demandez une retouche sur les captures, seuls les écrans touchés par cette retouche reviennent.
8. Quand rien n'a changé d'apparence, le message dit « J'ai comparé les écrans touchés par la demande ».
9. Une review générale ou une « Amélioration UI » se déroule exactement comme avant.
