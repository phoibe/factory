# Instructions for Claude

This repository is built by the software factory (https://github.com/phoibe/factory).

When you are started by the factory (a routine payload or a prompt with a JSON describing a run),
read `.factory/AGENT.md` first and follow it exactly. It is regenerated from `factory.config.json`;
do not edit `.factory/` or the skills the factory installed in `.claude/skills/` by hand.

The owner writes in French and does not read code: talk to them in plain French.

## Pièges connus

- **La lecture d'un fil ne doit jamais dépendre d'un verrou chargé selon le dossier de départ : thread.mjs vérifie lui-même que le verrou tourne dans la session et refuse de lire sinon.** Tenue par : test/lock-multi.test.mjs. Cas : #733.
