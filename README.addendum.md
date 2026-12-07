# Deploy

Voir le dépôt d'origine pour la description complète ; ajouts de cette version :

- **CSP** stricte et dépendances embarquées dans `js/vendor/` (voir `js/vendor/README.md`).
- Backend : limitation de débit, `SESSION_SECRET` obligatoire si `NODE_ENV=production`, `TRUST_PROXY=1` derrière un proxy.
- Workflow installé dans tes projets : actions épinglées par SHA, previews uniquement pour les PR du dépôt (pas les forks). Les variables `BUILD_COMMAND` / `INSTALL_COMMAND` sont exécutées telles quelles : seules les personnes ayant accès en écriture peuvent les modifier.
- Dev : `npm ci`, `npm run lint`, `npm test`.
