# La clé de mise en ligne passe par un garde-fou, et un compte Docker est alors accepté

Décidé par le propriétaire (#976), en précisant la décision 0080 : sur le serveur de production, la clé d'un projet n'ouvre plus une session libre. Elle passe par un garde-fou qui n'accepte que l'envoi et la lecture du code du projet et la lecture de la version en service. À cette condition, un compte de production qui a accès à Docker est accepté, et le propriétaire en est informé.

- **Refuser tout compte qui a accès à Docker** a été abandonné : un projet qui relance ses conteneurs à chaque mise en ligne en a besoin, et la préparation s'arrêtait sur son serveur.
- **L'accepter sans garde-fou** est refusé : l'accès à Docker donne en pratique tous les droits sur le serveur. Les comptes administrateurs restent refusés dans tous les cas.
