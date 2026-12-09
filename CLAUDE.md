# Instructions for Claude

This repository is built by the software factory (https://github.com/phoibe/factory).

When you are started by the factory (a routine payload or a prompt with a JSON describing a run),
read `.factory/AGENT.md` first and follow it exactly. It is regenerated from `factory.config.json`;
do not edit `.factory/` or the skills the factory installed in `.claude/skills/` by hand.

The owner writes in French and does not read code: talk to them in plain French.

## Pièges connus

- **Une tâche à clés (elle porte une clé de la factory ou le droit de modifier le projet) ne tourne jamais sur un runner qui fait tourner le code d'un projet : son `runs-on` ne lit que la variable des runners des clés, sinon les machines GitHub.** Tenue par : test `test/job-families.test.mjs`. Cas : #734.
- **La clé d'enregistrement d'un runner n'est tenue que par root : `config.sh` est lancé par root, dans un dossier que seul root peut atteindre, puis le dossier est donné au compte du runner ; jamais la clé dans l'environnement ni sur la ligne de commande d'un autre compte.** Tenue par : test `test/dev-server.test.mjs` (« every runner is registered by root alone »). Cas : #734.
