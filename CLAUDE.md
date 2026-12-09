# Instructions for Claude

This repository is built by the software factory (https://github.com/phoibe/factory).

When you are started by the factory (a routine payload or a prompt with a JSON describing a run),
read `.factory/AGENT.md` first and follow it exactly. It is regenerated from `factory.config.json`;
do not edit `.factory/` or the skills the factory installed in `.claude/skills/` by hand.

The owner writes in French and does not read code: talk to them in plain French.

## Pièges connus

Erreurs que les agents ont déjà faites ici, ou failles déjà trouvées. Respecte chaque règle.

- **Dans une action asynchrone du panneau, garde le projet (ou la session) dans une variable avant le premier `await` et vérifie qu'il est toujours celui à l'écran après, au lieu de relire `chat.*` ou `app.current` : le propriétaire a pu changer de projet ou se déconnecter entre-temps.** Tenue par : le test test/panel-after-await.test.mjs. Cas : #581, #576, #596, #428, #414, #669, #536, #664.
- **Toute mémoire ajoutée au panneau (un `let`, une `Map`, un `Set` ou un objet modifié au niveau du module dans `panel/*.mjs`) est vidée dans le bloc `onReset(() => { … })` de son fichier, ou écrite dans `SURVIVES` avec la raison pour laquelle elle doit survivre à une déconnexion.** Tenue par : le test test/panel-session.test.mjs. Cas : #431, #414, #546, #496.
- **Lance les tests de la factory avec `npm test` (ou `node --test` suivi d'un motif), jamais un `node --test` nu, et un workflow qui fait entrer du contenu tiers garde son checkout sans jeton (`persist-credentials: false`), le jeton allant seulement à l'étape qui pousse.** Tenue par : le test test/workflow-test-scope.test.mjs. Cas : #732.
- **Ne compte comme carte du projet (cadrage en cours, demande livrée) qu'une issue d'un auteur de confiance (propriétaire, collaborateur, robots de la factory) : les formulaires posent leur label pour tout le monde.** Tenue par : les tests test/relay.test.mjs et test/relay-hunt.test.mjs (issue d'un inconnu). Cas : #732.
- **Un événement d'issue d'un inconnu sur sa propre demande (ouverte, fermée, rouverte) ne lance ni verrou ni passage du relais, comme ses commentaires ; ceux du propriétaire, de l'app Claude ou d'un collaborateur passent toujours.** Tenue par : le test test/relay-trust.test.mjs (aucun appel GitHub pour ces événements). Cas : #732.
- **N'écris jamais le nom d'un projet (ni un lien vers lui) dans un fichier de la branche publique de la factory ni dans un message posté sur la carte d'un autre projet : garde une clé hachée, comme le fichier d'état du serveur de dev.** Tenue par : les tests test/plan-limit-cli.test.mjs et test/plan-limit-text.test.mjs (aucun nom de projet dans pause.json ni dans les notes). Cas : #732.
- **Épingle chaque action d'un autre dépôt (actions/* compris) dans .github/workflows sur son commit complet de 40 caractères, avec la version en commentaire (« @<sha> # v4 »), jamais sur une étiquette ou une branche.** Tenue par : le test test/workflow-pins.test.mjs. Cas : #732.
- **Le verrou des fils (gate.mjs) surveille Bash, WebFetch et tous les connecteurs MCP, quel que soit leur nom : n'en réduis pas le matcher, et toute nouvelle façon de lire les messages d'une issue ou d'une PR doit y être refusée.** Tenue par : le test test/thread-lock-tools.test.mjs. Cas : #732.
- **Un repère de la factory lu dans un commentaire (`<!-- factory-… -->`) ne compte que si son auteur est de confiance (`trusted()`), y compris dans release.mjs.** Tenue par : le test test/release.test.mjs (« an outsider's comment with the questions marker does not free the lock »). Cas : #732.
- **Le texte caché (commentaires HTML, éléments `hidden`) est retiré de tout ce qu'écrit un auteur qui n'est pas de confiance, robot branché compris, et le titre d'un robot est marqué comme tel.** Tenue par : le test test/thread.test.mjs (« a robot's description and messages lose their hidden text »). Cas : #732.
- **Une mise en page téléphone se vérifie de 320 à 390 px de large, pas à 390 px seulement : aucun défilement de côté, aucun texte ni aucune liste coupés (un texte qui peut l'être porte data-may-cut).** Tenue par : le parcours e2e/phone-widths.e2e.mjs et le test test/phone-widths.test.mjs (chaque écran panel/screen-*.mjs y figure). Cas : #635, #647, #692.
- **Une demande créée par le panneau avec le jeton du propriétaire perd toutes les notes `<!-- factory-…`, même non fermées, dans son texte et dans son titre, avec la même règle que NOTE de scripts/lib/trust.mjs.** Tenue par : le test test/panel-chat.test.mjs (« issueRequest takes out unterminated notes… »). Cas : #732.
- **Le panneau n'envoie le jeton GitHub qu'à https://api.github.com/ : toute adresse d'appel passe par apiUrl de panel/lib.mjs, qui refuse les autres sites.** Tenue par : le test test/panel-lib.test.mjs (« the GitHub token only goes to https://api.github.com »). Cas : #732.
- **Un lien `#jeton=…` ne remplace jamais en silence un autre jeton déjà enregistré : le panneau garde le jeton enregistré et demande d'abord au propriétaire (même jeton : aucune question).** Tenue par : les tests test/panel-common.test.mjs (« a link with another token… ») et e2e/link-token.e2e.mjs. Cas : #732.
- **Une étape du relais doit survivre à un appel GitHub qui échoue une fois : soit elle s'arrête sur une erreur que le passage suivant rejoue (retriedLater dans scripts/relay.mjs), soit le passage suivant retrouve le travail inachevé d'après ce que montre GitHub ; une fois l'agent lancé ou la PR fusionnée, les écritures qui suivent sont retentées sur place (inPlace de scripts/relay/shared.mjs), jamais rejouées.** Tenue par : le test test/relay-chaos.test.mjs (chaque appel GitHub de six parcours échoue une fois tour à tour). Cas : #490, #576, #616, #456, #716.
