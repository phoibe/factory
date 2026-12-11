# Software factory

Une usine à logiciel personnelle : une issue GitHub devient une spec validée, du code testé et relu, des
captures avant/après, des contrôles automatiques, une preview, puis une mise en ligne. Le propriétaire
n'intervient qu'en français, à trois portes : la spec, les captures, la recette.

- **Panneau** : https://phoibe.github.io/factory/ (règles de chaque projet et suivi)
- **Nouveau projet ou projet existant** : [télécharger les outils Mac](https://github.com/phoibe/factory/releases/download/outils/factory-outils.zip) (trois fichiers à double-cliquer, dont « Retirer un projet », voir `outils/`) ; le README de https://github.com/phoibe/factory-template explique la mise en route
- **Serveur de dev (projets privés)** : [guide pas à pas](docs/serveur-de-dev.md) pour y installer les runners d'un projet en une commande
- **Clé de réveil** : [guide pas à pas](docs/cle-de-reveil.md) pour créer la petite clé GitHub qui réveille la factory toutes les 5 minutes (son seul réveil régulier : il repère les cartes coincées)
- **Version stable** : les projets suivent la branche `stable`, pas `main`. Le bouton « Déclarer stable » du panneau relance les tests puis y ajoute les derniers changements, avec une version numérotée (onglet Releases).
- **Conception** : [docs/design.md](docs/design.md)

## Comment ça marche

```
Issue / commentaire / PR ──► GitHub Actions (relay.yml) ──► decide() + labels factory:*
                                    │
             ┌──────────────────────┼─────────────────────────────┐
             ▼                      ▼                             ▼
   Agent Claude (routine     Contrôles (checks.mjs)      Merge, file d'attente,
   cloud, ou Actions)        types, lint, tests,          messages au propriétaire
   grilling, spec, plan,     build, a11y, audit
   TDD, revue, impeccable,
   captures, PR
```

- Un run n'attend jamais un humain : il pose sa question, change un label et s'arrête. La réponse du
  propriétaire déclenche le run suivant.
- Un contrôle automatique rouge est relancé une fois sur le même commit avant d'envoyer l'agent. Vert à la
  relance, c'est un **contrôle instable** : la demande continue et une demande est ouverte pour le rendre fiable
  (ADR 0042).
- Les contrôles tournent sur le **mélange** de la PR avec sa branche cible, une seule fois par version du code :
  ni après la fusion, ni quand seule une mise à jour de la factory arrive sur une PR déjà verte (ADR 0063, qui
  remplace le nouveau passage de l'ADR 0043 quand le mélange a bougé).
  La **suite complète** tourne avant une mise en production sur accord, ou à la demande depuis le panneau.
- Chaque projet suivi reçoit une seule fois la demande **« Se conformer au contrat de la factory »** (ADR 0065) : la
  même partout, sans nom de projet, ouverte par le battement de cœur dès que le projet a reçu la version stable, ou
  plus tôt par « Mettre ce projet au contrat » dans « Paramètres › Ce projet ». Une demande déjà là, ouverte ou
  fermée, n'est jamais doublée.
- Les étapes intelligentes tournent dans une **routine Claude Code** (cloud Anthropic, abonnement du
  propriétaire). Les étapes déterministes (contrôles, merge, file d'attente) tournent dans **GitHub Actions**.
- Les skills (superpowers, Matt Pocock, impeccable) sont copiés dans `packs/` à un commit figé, et installés
  dans chaque projet selon ses règles par `scripts/sync.mjs`. Une PR mensuelle propose leurs mises à jour.

## Contenu

| Dossier | Rôle |
| --- | --- |
| `agent/` | Instructions de l'agent (`AGENT.md`, une fiche par étape) et script de captures |
| `packs/` | Skills figés, `catalog.json` (liste et descriptions), licences |
| `defaults/`, `schema/` | Règles par défaut d'un projet et leur schéma |
| `scripts/` | Orchestrateur (`relay.mjs`), décisions (`lib/decide.mjs`), synchro, contrôles, mise à jour des skills |
| `panel/` | Panneau web statique (GitHub Pages) |
| `server/chat/` | Serveur du chat du panneau (Modal) : répond en direct avec Claude Code, en lecture seule |
| `.github/workflows/` | Workflows réutilisables appelés par les projets, CI, Pages, mise à jour mensuelle |

## Mise en route de la factory elle-même (une seule fois)

1. **Settings** → **Pages** → *Build and deployment* → *Source* : **GitHub Actions**. Le panneau se publie à
   chaque modification de `panel/`.
2. **Settings** → **Actions** → **General** → coche **Allow GitHub Actions to create and approve pull
   requests**, pour la PR mensuelle des skills.
3. Facultatif, pour un chat qui répond en quelques secondes : secrets `MODAL_TOKEN_ID` et `MODAL_TOKEN_SECRET`
   (compte [Modal](https://modal.com), Settings → API Tokens) et `CLAUDE_CODE_OAUTH_TOKEN` (`claude setup-token`).
   Le workflow du panneau déploie alors `server/chat` et le panneau l'utilise. Sans eux, chaque message du chat
   passe par une issue `factory:question` et la routine de l'agent (une minute ou plus).
   `CLAUDE_CODE_OAUTH_TOKEN` alimente aussi les deux jauges du haut du tableau de bord (« Tous moteurs » et
   « Fable ») : sans lui, elles restent sur « indisponible ». Si Claude refuse la clé (la page « Consommation »
   le dit), renouvelez-la : `claude setup-token`, puis remplacez le secret `CLAUDE_CODE_OAUTH_TOKEN` par la
   nouvelle valeur.

## Limites connues

- Le jeton du panneau est stocké dans le navigateur, sur `phoibe.github.io`. Ce domaine est partagé par tous
  les sites GitHub Pages du compte : n'y publie pas de site tiers.
- Les projets doivent appartenir au compte personnel (pas à une organisation) : seul le propriétaire du
  dépôt peut déclencher l'agent.

## Développement

```
npm test                          # tous les tests (aucune dépendance d'exécution)
npm run typecheck && npm run lint && npm run build
npm install && npm run test:a11y  # accessibilité du panneau (Playwright + axe-core, outils de développement)
node scripts/vendor.mjs           # recopie les skills aux commits de packs/sources.json
node scripts/vendor.mjs --latest  # passe chaque pack à sa dernière version
node scripts/sync.mjs ../projet   # installe la factory dans un projet local
```
