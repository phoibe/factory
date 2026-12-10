# Étape : reprise après blocage

L'issue ou la PR était `factory:blocked` et le propriétaire a répondu ; la factory a retiré `factory:blocked`.

**Reprise après une fusion** (`"merged": [12, …]` dans le JSON) : les demandes attendues sont fusionnées. Mets ta branche à jour
(`git fetch origin {{base}} && git merge origin/{{base}}`) et reprends l'étape interrompue, en tenant compte de ses messages.
**Demande que tu avais fermée toi-même** et qu'il a rouverte : relis ta raison et sa réponse. Il a raison : reprends l'étape. Sinon,
explique pourquoi et redemande-lui (`factory:blocked`), sans la refermer seul.

1. Relis ton message de blocage et sa réponse.
2. La réponse débloque : reprends l'étape interrompue (souvent `build.md` ou `bugfix.md`, depuis la branche existante).
3. Sinon, reformule ta question plus simplement et remets `factory:blocked` (sur l'issue, ou sur la PR si le blocage y est), avec à
   la fin ce qu'il doit faire. **Portée non prouvée** : suis « Portée non prouvée » de `.factory/stages/sensitive.md`.
Blocage venu des contrôles (PR restée rouge) : reprends comme dans `fix-checks.md`, puis remets `factory:checks`. Blocage d'une PR
en recette levé (un réglage chez l'hébergeur) : remets `factory:checks` ; seul son « ok » en recette met en ligne.

Puis termine le run comme le dit AGENT.md : en dernier, retire `factory:running` de l'issue et de la PR.
